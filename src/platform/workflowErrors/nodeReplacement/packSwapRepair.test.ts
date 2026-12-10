import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'

import { useNodeReplacementStore } from './nodeReplacementStore'
import { packSwapRepair } from './packSwapRepair'
import type { NodeReplacement } from './types'
import type { useNodeReplacement } from './useNodeReplacement'

const { replaceInstalledNodes } = vi.hoisted(() => ({
  replaceInstalledNodes:
    vi.fn<ReturnType<typeof useNodeReplacement>['replaceInstalledNodes']>()
}))

vi.mock(import('./useNodeReplacement'), () => ({
  useNodeReplacement: () => fromPartial({ replaceInstalledNodes })
}))

vi.mock(import('@/scripts/app'))

function register(name: string, pythonModule: string) {
  class Node extends LGraphNode {
    static override nodeData = new ComfyNodeDefImpl({
      name,
      display_name: name,
      description: '',
      category: 'utils',
      python_module: pythonModule,
      input: { required: { value: ['FLOAT', {}] } },
      output: ['FLOAT'],
      output_is_list: [false],
      output_name: ['FLOAT'],
      output_node: false
    })
  }
  LiteGraph.registered_node_types[name] = Node
  useNodeDefStore().addNodeDef(Node.nodeData)
  onTestFinished(() => {
    delete LiteGraph.registered_node_types[name]
  })
  return Node
}

const compatibility: NodeReplacement = {
  new_node_id: 'mxSlider (Compat)',
  old_node_id: 'mxSlider',
  old_widget_ids: null,
  input_mapping: null,
  output_mapping: null,
  old_pack: 'comfyui-mxtoolkit',
  kind: 'compatibility'
}

describe('packSwapRepair', () => {
  beforeEach(() => {
    useSettingStore().settingValues['Comfy.NodeReplacement.Enabled'] = true
    useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
    useNodeReplacementStore().replacements = { mxSlider: [compatibility] }
  })

  it('swaps only the selected nodes that have its swap', () => {
    const Slider = register('mxSlider', 'custom_nodes.ComfyUI-mxToolkit')
    register('mxSlider (Compat)', 'custom_nodes.ComfyCompatibilityNodes')
    const Other = register('Other', 'custom_nodes.another-pack')
    const graph = new LGraph()
    const slider = new Slider('mxSlider', 'mxSlider')
    const other = new Other('Other', 'Other')
    graph.add(slider)
    graph.add(other)

    expect(packSwapRepair([slider, other], 'useOriginalNode')).toBeUndefined()
    const repair = packSwapRepair([slider, other], 'useCompatibleReplacement')
    expect(repair?.label).toBe('Use Compatible Replacement')
    repair?.action()

    expect(replaceInstalledNodes).toHaveBeenCalledOnce()
    const [nodes, resolve] = replaceInstalledNodes.mock.calls[0]
    expect(nodes).toEqual([slider])
    expect(resolve?.(slider)).toEqual(compatibility)
  })

  it('swaps a stand-in back to its original', () => {
    register('mxSlider', 'custom_nodes.ComfyUI-mxToolkit')
    const StandIn = register(
      'mxSlider (Compat)',
      'custom_nodes.ComfyCompatibilityNodes'
    )
    const standIn = new StandIn('mxSlider (Compat)', 'mxSlider (Compat)')
    new LGraph().add(standIn)

    packSwapRepair([standIn], 'useOriginalNode')?.action()

    expect(replaceInstalledNodes).toHaveBeenCalledOnce()
    const [nodes, resolve] = replaceInstalledNodes.mock.calls[0]
    expect(nodes).toEqual([standIn])
    expect(resolve?.(standIn)).toEqual({
      ...compatibility,
      new_node_id: 'mxSlider',
      old_node_id: 'mxSlider (Compat)',
      old_pack: 'comfycompatibilitynodes'
    })
  })

  it('counts the eligible nodes in the label', () => {
    const Slider = register('mxSlider', 'custom_nodes.ComfyUI-mxToolkit')
    register('mxSlider (Compat)', 'custom_nodes.ComfyCompatibilityNodes')
    const graph = new LGraph()
    const first = new Slider('mxSlider', 'mxSlider')
    const second = new Slider('mxSlider', 'mxSlider')
    graph.add(first)
    graph.add(second)

    expect(
      packSwapRepair([first, second], 'useCompatibleReplacement')?.label
    ).toBe('Use Compatible Replacements for 2 Nodes')
  })
})
