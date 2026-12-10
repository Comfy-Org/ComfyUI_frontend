import type { ComfyNodeDef as ComfyNodeDefV1 } from '@comfyorg/object-info-parser'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'

import { LGraph, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { isComboWidget } from '@/lib/litegraph/src/widgets/widgetMap'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { ComfyApp } from '@/scripts/app'
import { app } from '@/scripts/app'
import { useLitegraphService } from '@/services/litegraphService'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { addToComboValues } from '@/utils/litegraphUtil'

import {
  COMPATIBLE_SLIDER,
  enableCompatibleSliders,
  registerCompatibleSlider,
  registerFloatNode
} from './__fixtures__/compatibleSliders'
import { useCompatibilityOfferStore } from './compatibilityOfferStore'
import { useNodeReplacementStore } from './nodeReplacementStore'
import { packSwapRepair } from './packSwapRepair'

vi.mock(import('@/scripts/app'), async () => {
  const { shallowReactive } = await import('vue')
  return {
    app: fromPartial<ComfyApp>(
      shallowReactive({ rootGraphOrUndefined: undefined })
    )
  }
})

function loadedGraph({ readOnly = false } = {}) {
  const Slider = registerCompatibleSlider()
  const Other = registerFloatNode('Other', 'custom_nodes.another-pack')
  const graph = new LGraph()
  const sliders = [new Slider(), new Slider()]
  for (const node of [...sliders, new Other()]) graph.add(node)
  Object.assign(app, {
    rootGraph: graph,
    rootGraphOrUndefined: graph,
    canvas: { graph, state: { readOnly }, selectedItems: new Set() }
  })
  return { graph, sliders, Slider }
}

function imageLoaderDef(name: string, python_module: string): ComfyNodeDefV1 {
  return {
    name,
    display_name: name,
    category: 'image',
    python_module,
    description: '',
    input: { required: { image: [['a.png'], {}] } },
    output: ['IMAGE'],
    output_is_list: [false],
    output_name: ['IMAGE'],
    output_node: false
  }
}

async function loadedImageLoader() {
  const original = imageLoaderDef('PackLoader', 'custom_nodes.comfyui-somepack')
  const standIn = imageLoaderDef(
    'PackLoader (Compat)',
    'custom_nodes.ComfyCompatibilityNodes'
  )
  for (const def of [original, standIn]) {
    await useLitegraphService().registerNodeDef(def.name, def)
    onTestFinished(() => {
      delete LiteGraph.registered_node_types[def.name]
    })
  }
  useNodeDefStore().updateNodeDefs([original, standIn])
  useNodeReplacementStore().replacements = {
    PackLoader: [
      {
        ...COMPATIBLE_SLIDER,
        old_node_id: 'PackLoader',
        new_node_id: 'PackLoader (Compat)',
        old_pack: 'comfyui-somepack'
      }
    ]
  }
  const graph = new LGraph()
  const node = LiteGraph.createNode('PackLoader')
  assert(node, 'PackLoader was not created')
  graph.add(node)
  Object.assign(app, { rootGraph: graph, rootGraphOrUndefined: graph })
  const image = node.widgets?.find((widget) => widget.name === 'image')
  assert(image && isComboWidget(image), 'PackLoader has no image combo')
  return { graph, node, image }
}

function types(graph: LGraph) {
  return graph.nodes.map((node) => node.type)
}

describe('useCompatibilityOfferStore', () => {
  const beforeChange = vi.fn()
  const afterChange = vi.fn()

  beforeEach(() => {
    enableCompatibleSliders()
    useWorkflowStore().activeWorkflow = fromPartial<LoadedComfyWorkflow>({
      changeTracker: { beforeChange, afterChange }
    })
  })

  it('lists every eligible root graph node on Nodes 2.0', () => {
    const offer = useCompatibilityOfferStore()
    const { sliders } = loadedGraph()

    expect(offer.nodes).toEqual(sliders)
  })

  it.for([
    {
      when: 'on the classic canvas',
      arrange: () => {
        useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      }
    },
    {
      when: 'with node replacement suggestions off',
      arrange: () => {
        useSettingStore().settingValues['Comfy.NodeReplacement.Enabled'] = false
      }
    },
    {
      when: 'when no replacement is a compatible one',
      arrange: () => {
        useNodeReplacementStore().replacements = {
          mxSlider: [{ ...COMPATIBLE_SLIDER, kind: 'restore' }]
        }
      }
    }
  ])('never offers, and never checks a node, $when', ({ arrange }) => {
    arrange()
    const checkNode = vi.spyOn(
      useNodeReplacementStore(),
      'getInstalledPackSwap'
    )
    const offer = useCompatibilityOfferStore()
    const { graph, Slider } = loadedGraph()

    graph.add(new Slider())

    expect(offer.nodes).toEqual([])
    expect(checkNode).not.toHaveBeenCalled()
  })

  it.for(['Comfy.VueNodes.Enabled', 'Comfy.NodeReplacement.Enabled'] as const)(
    'withdraws the offer when %s is turned off',
    (setting) => {
      const offer = useCompatibilityOfferStore()
      loadedGraph()
      expect(offer.nodes).not.toEqual([])

      useSettingStore().settingValues[setting] = false

      expect(offer.nodes).toEqual([])
    }
  )

  it('lists the nodes once the replacements arrive after the workflow loaded', () => {
    useNodeReplacementStore().replacements = {}
    const offer = useCompatibilityOfferStore()
    const { sliders } = loadedGraph()
    expect(offer.nodes).toEqual([])

    useNodeReplacementStore().replacements = { mxSlider: [COMPATIBLE_SLIDER] }

    expect(offer.nodes).toEqual(sliders)
  })

  it('checks only the nodes whose type has a compatible replacement', () => {
    const checkNode = vi.spyOn(
      useNodeReplacementStore(),
      'getInstalledPackSwap'
    )
    const { sliders } = loadedGraph()

    expect(useCompatibilityOfferStore().nodes).toEqual(sliders)
    expect(checkNode.mock.calls.map(([node]) => node)).toEqual(sliders)
  })

  it('stops counting a removed node', () => {
    const offer = useCompatibilityOfferStore()
    const { graph, sliders } = loadedGraph()

    graph.remove(sliders[0])

    expect(offer.nodes).toEqual([sliders[1]])
  })

  it('lists nothing once the root graph is cleared', () => {
    const offer = useCompatibilityOfferStore()
    const { graph } = loadedGraph()

    graph.clear()

    expect(offer.nodes).toEqual([])
  })

  it('accepting swaps every listed node of the root graph in one undo step, even while the canvas shows another graph', () => {
    const offer = useCompatibilityOfferStore()
    const { graph } = loadedGraph()
    app.canvas.graph = new LGraph()

    offer.accept()

    expect(types(graph)).toEqual([
      'mxSlider (Compat)',
      'mxSlider (Compat)',
      'Other'
    ])
    expect(beforeChange).toHaveBeenCalledOnce()
    expect(afterChange).toHaveBeenCalledOnce()
    expect(offer.nodes).toEqual([])
  })

  it('stops counting a node swapped from the Repair menu', () => {
    const offer = useCompatibilityOfferStore()
    const { graph, sliders } = loadedGraph()

    packSwapRepair([sliders[0]], 'compatibility')?.action()

    expect(types(graph)).toEqual(['mxSlider (Compat)', 'mxSlider', 'Other'])
    expect(offer.nodes).toEqual([sliders[1]])
  })

  it('counts and swaps a node added after the workflow loaded', () => {
    const offer = useCompatibilityOfferStore()
    const { graph, sliders, Slider } = loadedGraph()
    const added = new Slider()
    graph.add(added)
    expect(offer.nodes).toEqual([...sliders, added])

    offer.accept()

    expect(types(graph)).toEqual([
      'mxSlider (Compat)',
      'mxSlider (Compat)',
      'Other',
      'mxSlider (Compat)'
    ])
    expect(offer.nodes).toEqual([])
  })

  it('swaps every counted node after the node definitions are registered again', () => {
    const offer = useCompatibilityOfferStore()
    const { graph, sliders } = loadedGraph()

    registerCompatibleSlider()

    expect(offer.nodes).toEqual(sliders)
    offer.accept()
    expect(types(graph)).toEqual([
      'mxSlider (Compat)',
      'mxSlider (Compat)',
      'Other'
    ])
  })

  it('keeps offering the nodes an accept could not swap', () => {
    const offer = useCompatibilityOfferStore()
    const { graph, sliders } = loadedGraph({ readOnly: true })

    offer.accept()

    expect(types(graph)).toEqual(['mxSlider', 'mxSlider', 'Other'])
    expect(offer.nodes).toEqual(sliders)
  })

  it('declining clears the offer for the workflow it was made for, and it stays cleared', () => {
    const offer = useCompatibilityOfferStore()
    const { graph, Slider } = loadedGraph()

    offer.decline()
    expect(offer.nodes).toEqual([])
    graph.add(new Slider())

    expect(offer.nodes).toEqual([])
    expect(types(graph)).toEqual(['mxSlider', 'mxSlider', 'Other', 'mxSlider'])
  })

  it('stops listing a node whose combo gains an uploaded file, though it was listed before', async () => {
    const offer = useCompatibilityOfferStore()
    const { graph, node, image } = await loadedImageLoader()
    expect(offer.nodes).toEqual([node])

    addToComboValues(image, 'uploaded.png')
    graph.incrementVersion()

    expect(offer.nodes).toEqual([])
  })

  it('follows the workflow and root graph the app shows', () => {
    const offer = useCompatibilityOfferStore()
    const first = useWorkflowStore().activeWorkflow
    loadedGraph()
    offer.decline()
    const other = fromPartial<LoadedComfyWorkflow>({})

    useWorkflowStore().activeWorkflow = other
    const second = loadedGraph()

    expect(offer.nodes).toEqual(second.sliders)
    useWorkflowStore().activeWorkflow = first
    expect(offer.nodes).toEqual([])
  })
})
