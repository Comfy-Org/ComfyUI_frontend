import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  canTransferReplacementOwnership,
  transferReplacementOwnership
} from '@/core/graph/nodeShell/nodeShellState'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { app } from '@/scripts/app'

import {
  COMPATIBLE_SLIDER,
  enableCompatibleSliders,
  registerCompatibleSlider,
  registerFloatNode
} from './__fixtures__/compatibleSliders'
import { useCompatibilityOfferStore } from './compatibilityOfferStore'
import { useNodeReplacementStore } from './nodeReplacementStore'
import { packSwapRepair } from './packSwapRepair'

vi.mock(import('@/core/graph/nodeShell/nodeShellState'), { spy: true })
vi.mock<unknown>(import('@/scripts/app'), async () => {
  const { shallowReactive } = await import('vue')
  return {
    app: shallowReactive({
      rootGraph: null,
      rootGraphOrUndefined: undefined,
      canvas: null
    })
  }
})
vi.mock(import('@/i18n'))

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

function types(graph: LGraph) {
  return graph.nodes.map((node) => node.type)
}

describe('useCompatibilityOfferStore', () => {
  const beforeChange = vi.fn()
  const afterChange = vi.fn()

  beforeEach(() => {
    enableCompatibleSliders()
    vi.mocked(canTransferReplacementOwnership).mockReturnValue(true)
    vi.mocked(transferReplacementOwnership).mockReturnValue(true)
    beforeChange.mockClear()
    afterChange.mockClear()
    useWorkflowStore().activeWorkflow = fromPartial<LoadedComfyWorkflow>({
      changeTracker: { beforeChange, afterChange }
    })
  })

  it('owes one Issues panel reveal per workflow on Nodes 2.0, listing every eligible node', () => {
    const offer = useCompatibilityOfferStore()
    const { sliders } = loadedGraph()

    offer.warningsShown()

    expect(offer.nodes).toEqual(sliders)
    expect(offer.revealPending).toBe(true)
    offer.markRevealed()
    offer.warningsShown()
    expect(offer.revealPending).toBe(false)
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

    offer.warningsShown()
    graph.add(new Slider())

    expect(offer.nodes).toEqual([])
    expect(offer.revealPending).toBe(false)
    expect(checkNode).not.toHaveBeenCalled()
  })

  it.for(['Comfy.VueNodes.Enabled', 'Comfy.NodeReplacement.Enabled'] as const)(
    'withdraws the offer and its owed reveal when %s is turned off',
    (setting) => {
      const offer = useCompatibilityOfferStore()
      loadedGraph()
      offer.warningsShown()
      expect(offer.revealPending).toBe(true)

      useSettingStore().settingValues[setting] = false

      expect(offer.nodes).toEqual([])
      expect(offer.revealPending).toBe(false)
    }
  )

  it('checks only the nodes whose type has a compatible replacement', () => {
    const checkNode = vi.spyOn(
      useNodeReplacementStore(),
      'getInstalledPackSwap'
    )
    const { sliders } = loadedGraph()

    expect(useCompatibilityOfferStore().nodes).toEqual(sliders)
    expect(checkNode.mock.calls.map(([node]) => node)).toEqual(sliders)
  })

  it('lists the nodes without owing a reveal when the Issues tab is turned off', () => {
    useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] =
      false
    const offer = useCompatibilityOfferStore()
    const { sliders } = loadedGraph()

    offer.warningsShown()

    expect(offer.nodes).toEqual(sliders)
    expect(offer.revealPending).toBe(false)
  })

  it('decides the reveal at the first decision after the load, so a later one owes none', () => {
    const settings = useSettingStore().settingValues
    settings['Comfy.VueNodes.Enabled'] = false
    const offer = useCompatibilityOfferStore()
    const { sliders } = loadedGraph()
    offer.warningsShown()
    settings['Comfy.VueNodes.Enabled'] = true

    offer.warningsShown()

    expect(offer.nodes).toEqual(sliders)
    expect(offer.revealPending).toBe(false)
  })

  it.for([
    {
      case: 'the replacements are still loading',
      hold: () => {
        useNodeReplacementStore().isLoaded = false
      },
      release: () => {
        useNodeReplacementStore().isLoaded = true
      }
    },
    {
      case: 'node types may still arrive',
      hold: () => useExtensionStore().holdNewCustomNodes(),
      release: () => useExtensionStore().finishLateCustomNodes()
    }
  ])('waits to decide the reveal while $case', ({ hold, release }) => {
    const offer = useCompatibilityOfferStore()
    loadedGraph()
    hold()
    offer.warningsShown()
    expect(offer.revealPending).toBe(false)
    release()

    offer.warningsShown()

    expect(offer.revealPending).toBe(true)
  })

  it.for([
    { first: true, later: false, owed: false },
    { first: false, later: true, owed: true }
  ])(
    'lets the first warnings pass decide a reveal that waited for the replacements (first silent: $first)',
    ({ first, later, owed }) => {
      const offer = useCompatibilityOfferStore()
      loadedGraph()
      useNodeReplacementStore().isLoaded = false
      offer.warningsShown({ silent: first })
      useNodeReplacementStore().isLoaded = true

      offer.warningsShown({ silent: later })

      expect(offer.revealPending).toBe(owed)
    }
  )

  it('stops counting a removed node', () => {
    const offer = useCompatibilityOfferStore()
    const { graph, sliders } = loadedGraph()
    offer.warningsShown()

    graph.remove(sliders[0])

    expect(offer.nodes).toEqual([sliders[1]])
  })

  it('lists nothing once the root graph is cleared', () => {
    const offer = useCompatibilityOfferStore()
    const { graph } = loadedGraph()
    offer.warningsShown()

    graph.clear()

    expect(offer.nodes).toEqual([])
  })

  it('accepting swaps every listed node of the root graph in one undo step, even while the canvas shows another graph', () => {
    const offer = useCompatibilityOfferStore()
    const { graph } = loadedGraph()
    offer.warningsShown()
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
    offer.warningsShown()

    packSwapRepair([sliders[0]], 'compatibility')?.action()

    expect(types(graph)).toEqual(['mxSlider (Compat)', 'mxSlider', 'Other'])
    expect(offer.nodes).toEqual([sliders[1]])
  })

  it('counts and swaps a node added after the workflow loaded', () => {
    const offer = useCompatibilityOfferStore()
    const { graph, sliders, Slider } = loadedGraph()
    offer.warningsShown()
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
    offer.warningsShown()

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
    offer.warningsShown()

    offer.accept()

    expect(types(graph)).toEqual(['mxSlider', 'mxSlider', 'Other'])
    expect(offer.nodes).toEqual(sliders)
  })

  it('declining clears the offer for the workflow it was made for, and it stays cleared', () => {
    const offer = useCompatibilityOfferStore()
    const { graph, Slider } = loadedGraph()
    offer.warningsShown()

    offer.decline()
    expect(offer.nodes).toEqual([])
    expect(offer.revealPending).toBe(false)
    graph.add(new Slider())

    expect(offer.nodes).toEqual([])
    expect(types(graph)).toEqual(['mxSlider', 'mxSlider', 'Other', 'mxSlider'])
  })

  it('follows the workflow and root graph the app shows', () => {
    const offer = useCompatibilityOfferStore()
    const first = useWorkflowStore().activeWorkflow
    loadedGraph()
    offer.warningsShown()
    offer.decline()
    const other = fromPartial<LoadedComfyWorkflow>({})

    useWorkflowStore().activeWorkflow = other
    const second = loadedGraph()

    expect(offer.nodes).toEqual(second.sliders)
    useWorkflowStore().activeWorkflow = first
    expect(offer.nodes).toEqual([])
  })
})
