import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick, watch } from 'vue'

import { installErrorClearingHooks } from '@/composables/graph/useErrorClearingHooks'
import {
  canTransferReplacementOwnership,
  transferReplacementOwnership
} from '@/core/graph/nodeShell/nodeShellState'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useErrorsTabRequestStore } from '@/platform/workflowErrors/panel/errorsTabRequestStore'
import { app } from '@/scripts/app'

import {
  COMPATIBLE_SLIDER,
  registerCompatibleSlider,
  registerFloatNode
} from './__fixtures__/compatibleSliders'
import { useCompatibilityOfferStore } from './compatibilityOfferStore'
import { useNodeReplacementStore } from './nodeReplacementStore'

vi.mock(import('@/core/graph/nodeShell/nodeShellState'), { spy: true })
vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: { rootGraph: null, rootGraphOrUndefined: undefined, canvas: null }
}))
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
  return { graph, sliders }
}

function types(graph: LGraph) {
  return graph.nodes.map((node) => node.type)
}

describe('useCompatibilityOfferStore', () => {
  let workflow: ComfyWorkflow
  const beforeChange = vi.fn()
  const afterChange = vi.fn()

  beforeEach(() => {
    const settings = useSettingStore().settingValues
    settings['Comfy.NodeReplacement.Enabled'] = true
    settings['Comfy.VueNodes.Enabled'] = true
    settings['Comfy.RightSidePanel.ShowErrorsTab'] = true
    useNodeReplacementStore().replacements = { mxSlider: [COMPATIBLE_SLIDER] }
    vi.mocked(canTransferReplacementOwnership).mockReturnValue(true)
    vi.mocked(transferReplacementOwnership).mockReturnValue(true)
    beforeChange.mockClear()
    afterChange.mockClear()
    useWorkflowStore().activeWorkflow = fromPartial({
      changeTracker: { beforeChange, afterChange }
    })
    workflow = useWorkflowStore().activeWorkflow!
  })

  it('asks once per workflow to reveal the Issues panel on Nodes 2.0, listing every eligible node', () => {
    const offer = useCompatibilityOfferStore()
    const { graph, sliders } = loadedGraph()

    offer.offer(workflow, graph)
    offer.offer(workflow, graph)

    expect(offer.nodes).toEqual(sliders)
    expect(useErrorsTabRequestStore().revealRequests).toBe(1)
  })

  it('never offers on the classic canvas', () => {
    useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
    const offer = useCompatibilityOfferStore()

    offer.offer(workflow, loadedGraph().graph)

    expect(offer.nodes).toEqual([])
    expect(useErrorsTabRequestStore().revealRequests).toBe(0)
  })

  it('withdraws the offer when Nodes 2.0 is turned off', async () => {
    const offer = useCompatibilityOfferStore()
    offer.offer(workflow, loadedGraph().graph)

    useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
    await nextTick()

    expect(offer.nodes).toEqual([])
  })

  it('lists the nodes without a reveal request when the Issues tab is turned off', () => {
    useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] =
      false
    const offer = useCompatibilityOfferStore()
    const { graph, sliders } = loadedGraph()

    offer.offer(workflow, graph)

    expect(offer.nodes).toEqual(sliders)
    expect(useErrorsTabRequestStore().revealRequests).toBe(0)
  })

  it('stops counting a listed node once it is removed, and ignores other removals', () => {
    const offer = useCompatibilityOfferStore()
    const { graph, sliders } = loadedGraph()
    onTestFinished(installErrorClearingHooks(graph))
    offer.offer(workflow, graph)
    const changed = vi.fn()
    watch(() => offer.nodes, changed, { flush: 'sync' })

    graph.remove(graph.nodes[2])
    graph.remove(sliders[0])

    expect(offer.nodes).toEqual([sliders[1]])
    expect(changed).toHaveBeenCalledOnce()
  })

  it('accepting swaps every listed node of the root graph in one undo step, even while a subgraph is shown', () => {
    const offer = useCompatibilityOfferStore()
    const { graph } = loadedGraph()
    offer.offer(workflow, graph)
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

  it('keeps offering the nodes an accept could not swap', () => {
    const offer = useCompatibilityOfferStore()
    const { graph, sliders } = loadedGraph({ readOnly: true })
    offer.offer(workflow, graph)

    offer.accept()

    expect(types(graph)).toEqual(['mxSlider', 'mxSlider', 'Other'])
    expect(offer.nodes).toEqual(sliders)
  })

  it('declining clears the offer for the workflow, even after a later rescan', () => {
    const offer = useCompatibilityOfferStore()
    const { graph } = loadedGraph()
    offer.offer(workflow, graph)

    offer.decline()
    offer.rescan(workflow, graph)

    expect(offer.nodes).toEqual([])
    expect(types(graph)).toEqual(['mxSlider', 'mxSlider', 'Other'])
  })
})
