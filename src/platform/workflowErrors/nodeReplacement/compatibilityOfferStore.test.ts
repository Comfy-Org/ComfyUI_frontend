import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { installErrorClearingHooks } from '@/composables/graph/useErrorClearingHooks'
import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useErrorsTabRequestStore } from '@/platform/workflowErrors/panel/errorsTabRequestStore'
import { app } from '@/scripts/app'

import { useCompatibilityOfferStore } from './compatibilityOfferStore'
import { useNodeReplacementStore } from './nodeReplacementStore'
import type { useNodeReplacement } from './useNodeReplacement'

const { replaceInstalledNodes } = vi.hoisted(() => ({
  replaceInstalledNodes:
    vi.fn<ReturnType<typeof useNodeReplacement>['replaceInstalledNodes']>()
}))

vi.mock(import('./useNodeReplacement'), () => ({
  useNodeReplacement: () => fromPartial({ replaceInstalledNodes })
}))
vi.mock(import('@/scripts/app'))

function register(name: string, python_module: string) {
  class Node extends LGraphNode {
    static override nodeData = new ComfyNodeDefImpl({
      name,
      display_name: name,
      description: '',
      category: 'utils',
      python_module,
      input: { required: { value: ['FLOAT', {}] } },
      output: ['FLOAT'],
      output_is_list: [false],
      output_name: ['FLOAT'],
      output_node: false
    })
  }
  LiteGraph.registered_node_types[name] = Node
  onTestFinished(() => {
    delete LiteGraph.registered_node_types[name]
  })
  return Node
}

function loadedGraph() {
  const Slider = register('mxSlider', 'custom_nodes.ComfyUI-mxToolkit')
  register('mxSlider (Compat)', 'custom_nodes.ComfyCompatibilityNodes')
  const Other = register('Other', 'custom_nodes.another-pack')
  const graph = new LGraph()
  const sliders = [
    new Slider('mxSlider', 'mxSlider'),
    new Slider('mxSlider', 'mxSlider')
  ]
  for (const node of [...sliders, new Other('Other', 'Other')]) graph.add(node)
  return { graph, sliders }
}

describe('useCompatibilityOfferStore', () => {
  beforeEach(() => {
    useSettingStore().settingValues['Comfy.NodeReplacement.Enabled'] = true
    useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
    useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] = true
    useNodeReplacementStore().replacements = {
      mxSlider: [
        {
          new_node_id: 'mxSlider (Compat)',
          old_node_id: 'mxSlider',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
          old_pack: 'comfyui-mxtoolkit',
          kind: 'compatibility'
        }
      ]
    }
  })

  it('asks once per workflow to reveal the Issues panel on Nodes 2.0, listing every eligible node', () => {
    const offer = useCompatibilityOfferStore()
    const workflow = fromPartial<ComfyWorkflow>({})
    const { graph, sliders } = loadedGraph()

    offer.offer(workflow, graph)
    offer.offer(workflow, graph)

    expect(offer.nodes).toEqual(sliders)
    expect(useErrorsTabRequestStore().revealRequests).toBe(1)
  })

  it('never offers on the classic canvas', () => {
    useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
    const offer = useCompatibilityOfferStore()

    offer.offer(fromPartial<ComfyWorkflow>({}), loadedGraph().graph)

    expect(offer.nodes).toEqual([])
    expect(useErrorsTabRequestStore().revealRequests).toBe(0)
  })

  it('lists the nodes without a reveal request when the Issues tab is turned off', () => {
    useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] =
      false
    const offer = useCompatibilityOfferStore()
    const { graph, sliders } = loadedGraph()

    offer.offer(fromPartial<ComfyWorkflow>({}), graph)

    expect(offer.nodes).toEqual(sliders)
    expect(useErrorsTabRequestStore().revealRequests).toBe(0)
  })

  it('stops counting a listed node once it is removed from the graph', () => {
    const offer = useCompatibilityOfferStore()
    const { graph, sliders } = loadedGraph()
    onTestFinished(installErrorClearingHooks(graph))
    offer.offer(fromPartial<ComfyWorkflow>({}), graph)

    graph.remove(sliders[0])

    expect(offer.nodes).toEqual([sliders[1]])
  })

  it('accepting swaps exactly the listed nodes, in the root graph', () => {
    const offer = useCompatibilityOfferStore()
    const { graph, sliders } = loadedGraph()
    vi.spyOn(app, 'rootGraph', 'get').mockReturnValue(graph)
    offer.offer(fromPartial<ComfyWorkflow>({}), graph)

    offer.accept()

    expect(replaceInstalledNodes).toHaveBeenCalledExactlyOnceWith(
      sliders,
      expect.any(Function),
      graph
    )
    expect(offer.nodes).toEqual([])
  })

  it('declining clears the offer and leaves the graph unchanged', () => {
    const offer = useCompatibilityOfferStore()
    const { graph } = loadedGraph()
    offer.offer(fromPartial<ComfyWorkflow>({}), graph)

    offer.decline()

    expect(offer.nodes).toEqual([])
    expect(graph.nodes.map((node) => node.type)).toEqual([
      'mxSlider',
      'mxSlider',
      'Other'
    ])
  })
})
