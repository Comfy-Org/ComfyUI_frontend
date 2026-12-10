import { fromPartial } from '@total-typescript/shoehorn'
import fs from 'node:fs'
import path from 'node:path'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import type { LGraphCanvas, Positionable } from '@/lib/litegraph/src/litegraph'
import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyNodeDef as ComfyNodeDefV1 } from '@comfyorg/object-info-parser'

import {
  getCanvasRepairItems,
  getNodeRepairItems,
  toLitegraphRepairSection
} from './repairMenu'
import { convertRerouteNodesOnLoad } from './rerouteNodeRepair'

function loadFixture(name: string) {
  const graph = new LGraph()
  graph.configure(
    JSON.parse(
      fs.readFileSync(
        path.resolve(
          __dirname,
          '../../utils/migration/__fixtures__/reroute/legacy',
          name
        ),
        'utf-8'
      )
    )
  )
  return graph
}

function canvasFor(
  graph: LGraph,
  { readOnly = false, selected = [] as Positionable[] } = {}
) {
  return fromPartial<LGraphCanvas>({
    graph,
    state: { readOnly },
    selectedItems: new Set(selected)
  })
}

function node(graph: LGraph, id: number) {
  const found = graph.getNodeById(toNodeId(id))
  assert(found)
  return found
}

describe('Repair menu items', () => {
  it.for([
    {
      case: 'a convertible Reroute node',
      fixture: 'single_connected.json',
      target: 13,
      selected: [],
      expected: ['Convert to Link Reroute']
    },
    {
      case: 'a selection with two convertible Reroute nodes',
      fixture: 'branching.json',
      target: 13,
      selected: [13, 27, 12],
      expected: ['Convert 2 Reroute Nodes to Link Reroutes']
    },
    {
      case: 'a node that is not a Reroute',
      fixture: 'single_connected.json',
      target: 12,
      selected: [],
      expected: []
    },
    {
      case: 'a Reroute node that cannot be converted',
      fixture: 'floating.json',
      target: 13,
      selected: [],
      expected: []
    }
  ])(
    'offers node repairs for $case',
    ({ fixture, target, selected, expected }) => {
      const graph = loadFixture(fixture)
      const canvas = canvasFor(graph, {
        selected: selected.map((id) => node(graph, id))
      })

      expect(
        getNodeRepairItems(canvas, node(graph, target)).map(
          (item) => item.label
        )
      ).toEqual(expected)
    }
  )

  it.for([
    { type: 'mxSlider', expected: ['Use Compatible Replacement'] },
    { type: 'mxSlider (Compat)', expected: ['Use Original Node'] }
  ] as const)('offers $expected for $type', ({ type, expected }) => {
    useSettingStore().settingValues['Comfy.NodeReplacement.Enabled'] = true
    useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
    function slider(name: string, module: string) {
      return class extends LGraphNode {
        static override nodeData = new ComfyNodeDefImpl({
          name,
          display_name: name,
          description: '',
          category: 'utils',
          python_module: module,
          input: { required: { value: ['FLOAT', {}] } },
          output: ['FLOAT'],
          output_is_list: [false],
          output_name: ['FLOAT'],
          output_node: false
        })
      }
    }
    const classes = {
      mxSlider: slider('mxSlider', 'custom_nodes.ComfyUI-mxToolkit'),
      'mxSlider (Compat)': slider(
        'mxSlider (Compat)',
        'custom_nodes.ComfyCompatibilityNodes'
      )
    }
    Object.assign(LiteGraph.registered_node_types, classes)
    useNodeDefStore().updateNodeDefs(
      Object.values(classes).map(({ nodeData }) => nodeData)
    )
    onTestFinished(() => {
      for (const name of Object.keys(classes))
        delete LiteGraph.registered_node_types[name]
    })
    const swap = {
      old_widget_ids: null,
      input_mapping: null,
      output_mapping: null
    }
    useNodeReplacementStore().replacements = {
      mxSlider: [
        {
          ...swap,
          old_node_id: 'mxSlider',
          new_node_id: 'mxSlider (Compat)',
          old_pack: 'comfyui-mxtoolkit',
          kind: 'compatibility'
        }
      ],
      'mxSlider (Compat)': [
        {
          ...swap,
          old_node_id: 'mxSlider (Compat)',
          new_node_id: 'mxSlider',
          old_pack: 'comfycompatibilitynodes',
          kind: 'restore'
        }
      ]
    }
    const graph = new LGraph()
    const target = new classes[type](type, type)
    graph.add(target)

    expect(
      getNodeRepairItems(canvasFor(graph), target).map((item) => item.label)
    ).toEqual(expected)
  })

  it('offers nothing for a node whose class an extension replaced with its own', () => {
    useSettingStore().settingValues['Comfy.NodeReplacement.Enabled'] = true
    const definition: ComfyNodeDefV1 = {
      name: 'Image Comparer (rgthree)',
      display_name: 'Image Comparer (rgthree)',
      description: '',
      category: 'rgthree',
      python_module: 'custom_nodes.rgthree-comfy',
      input: { optional: { image_a: ['IMAGE'] } },
      output: [],
      output_node: true
    }
    useNodeDefStore().updateNodeDefs([definition])
    const Override = Object.assign(class extends LGraphNode {}, {
      nodeData: definition
    })
    const graph = new LGraph()
    const target = new Override(definition.name, definition.name)
    graph.add(target)

    expect(getNodeRepairItems(canvasFor(graph), target)).toEqual([])
  })

  it.for([
    {
      fixture: 'branching.json',
      readOnly: false,
      expected: ['Convert All Reroute Nodes to Link Reroutes']
    },
    { fixture: 'branching.json', readOnly: true, expected: [] },
    { fixture: 'floating.json', readOnly: false, expected: [] }
  ])(
    'offers canvas repairs for $fixture when read-only is $readOnly',
    ({ fixture, readOnly, expected }) => {
      const canvas = canvasFor(loadFixture(fixture), { readOnly })

      expect(getCanvasRepairItems(canvas).map((item) => item.label)).toEqual(
        expected
      )
    }
  )

  it('converts the whole graph in one undo step and reports it', () => {
    const changeTracker = { beforeChange: vi.fn(), afterChange: vi.fn() }
    useWorkflowStore().activeWorkflow = fromPartial({ changeTracker })
    const graph = loadFixture('branching.json')
    const [item] = getCanvasRepairItems(canvasFor(graph))

    item.action()

    expect(graph.nodes.map((n) => n.type)).not.toContain('Reroute')
    expect(changeTracker.beforeChange).toHaveBeenCalledOnce()
    expect(changeTracker.afterChange).toHaveBeenCalledOnce()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'success',
        title: 'Converted 3 Reroute nodes to link reroutes'
      })
    ])
  })

  it('shows one expiring load report that the next workflow replaces', () => {
    convertRerouteNodesOnLoad(loadFixture('floating.json'))

    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'warning', duration: 5000 })
    ])

    convertRerouteNodesOnLoad(new LGraph())

    expect(useToast().toasts).toEqual([])
  })
})

describe('LiteGraph Repair section', () => {
  it('is omitted, divider included, when nothing is eligible', () => {
    expect(toLitegraphRepairSection([])).toEqual([])
  })

  it('adds a divider and a heading before the items', () => {
    const action = vi.fn()
    const section = toLitegraphRepairSection([
      { id: 'convert', label: 'Convert', action }
    ])

    expect(
      section.map((item) => item && [item.content, !!item.disabled])
    ).toEqual([null, ['Repair', true], ['Convert', false]])
    void section[2]?.callback?.call(fromPartial<HTMLDivElement>({}))
    expect(action).toHaveBeenCalledOnce()
  })
})
