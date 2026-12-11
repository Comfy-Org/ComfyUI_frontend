import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { fromPartial } from '@total-typescript/shoehorn'

import { createTestRootGraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

const trackFeatureUsed = vi.hoisted(() => vi.fn())

vi.mock<unknown>(import('./useSurveyFeatureTracking'), () => ({
  useSurveyFeatureTracking: () => ({
    trackFeatureUsed,
    useCount: ref(0)
  })
}))

import { useErrorSurveyTracking } from './useErrorSurveyTracking'

const promptFailure = {
  type: 'prompt_outputs_failed_validation',
  message: 'Prompt outputs failed validation',
  details: ''
}

describe('useErrorSurveyTracking', () => {
  let scope: ReturnType<typeof effectScope>
  let store: ReturnType<typeof useExecutionErrorStore>

  function setup() {
    scope = effectScope()
    scope.run(() => useErrorSurveyTracking())
  }

  function view(graph: LGraph) {
    useWorkflowStore().activeWorkflow = fromPartial({ graph })
  }

  function fail(graph: LGraph) {
    store.recordPromptError(toRootGraphId(graph.id), promptFailure)
  }

  function clear(graph: LGraph) {
    store.clearRunErrors(toRootGraphId(graph.id))
  }

  beforeEach(() => {
    store = useExecutionErrorStore()
    useWorkflowStore().activeWorkflow = null
  })

  afterEach(() => {
    scope.stop()
  })

  it('counts false → true transition once', async () => {
    const graph = createTestRootGraph()
    view(graph)
    setup()
    fail(graph)
    await nextTick()

    expect(trackFeatureUsed).toHaveBeenCalledTimes(1)
  })

  it('counts initial true state on mount', async () => {
    const graph = createTestRootGraph()
    view(graph)
    fail(graph)
    setup()
    await nextTick()

    expect(trackFeatureUsed).toHaveBeenCalledTimes(1)
  })

  it('does not count initial false state on mount', async () => {
    view(createTestRootGraph())
    setup()
    await nextTick()

    expect(trackFeatureUsed).not.toHaveBeenCalled()
  })

  it('does not count true → false transition', async () => {
    const graph = createTestRootGraph()
    view(graph)
    setup()
    fail(graph)
    await nextTick()
    clear(graph)
    await nextTick()

    expect(trackFeatureUsed).toHaveBeenCalledTimes(1)
  })

  it('counts a fresh error after clear as a second use', async () => {
    const graph = createTestRootGraph()
    view(graph)
    setup()
    fail(graph)
    await nextTick()
    clear(graph)
    await nextTick()
    fail(graph)
    await nextTick()

    expect(trackFeatureUsed).toHaveBeenCalledTimes(2)
  })

  it('does not double-count when state stays true', async () => {
    const graph = createTestRootGraph()
    view(graph)
    setup()
    fail(graph)
    await nextTick()
    fail(graph)
    await nextTick()

    expect(trackFeatureUsed).toHaveBeenCalledTimes(1)
  })

  it('ignores errors on a graph that is not on screen', async () => {
    const shown = createTestRootGraph()
    const background = createTestRootGraph()
    view(shown)
    setup()
    fail(background)
    await nextTick()

    expect(trackFeatureUsed).not.toHaveBeenCalled()
  })

  it('counts switching to a graph that already has errors', async () => {
    const shown = createTestRootGraph()
    const failing = createTestRootGraph()
    fail(failing)
    view(shown)
    setup()
    view(failing)
    await nextTick()

    expect(trackFeatureUsed).toHaveBeenCalledTimes(1)
  })

  it('counts switching between two graphs that both have errors', async () => {
    const first = createTestRootGraph()
    const second = createTestRootGraph()
    fail(first)
    fail(second)
    view(first)
    setup()
    view(second)
    await nextTick()

    expect(trackFeatureUsed).toHaveBeenCalledTimes(2)
  })
})
