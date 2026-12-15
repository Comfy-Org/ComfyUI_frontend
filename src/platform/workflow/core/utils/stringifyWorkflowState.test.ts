import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  cloneWorkflowState,
  resetWorkflowStateSerializationReports,
  stringifyWorkflowState
} from './stringifyWorkflowState'

const reportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({ reportError }))

function cyclicWorkflow() {
  const node: Record<string, unknown> = { id: 1, type: 'KSampler' }
  const graph = { nodes: [node] }
  // An object written into a node field that points back at the graph.
  node.mode = { 0: { graph } }
  return graph
}

describe('stringifyWorkflowState', () => {
  beforeEach(() => {
    resetWorkflowStateSerializationReports()
  })

  it('encodes ordinary state', () => {
    expect(stringifyWorkflowState({ nodes: [{ id: 1, mode: 0 }] }, 'a')).toBe(
      '{"nodes":[{"id":1,"mode":0}]}'
    )
  })

  it('returns undefined for a cyclic graph instead of throwing', () => {
    expect(() =>
      stringifyWorkflowState(cyclicWorkflow(), 'persist')
    ).not.toThrow()
    expect(stringifyWorkflowState(cyclicWorkflow(), 'persist')).toBeUndefined()
  })

  it('reports the first failure per site as a handled error', () => {
    stringifyWorkflowState(cyclicWorkflow(), 'persist')
    stringifyWorkflowState(cyclicWorkflow(), 'persist')
    stringifyWorkflowState(cyclicWorkflow(), 'squash')

    expect(reportError).toHaveBeenCalledTimes(2)
    expect(reportError).toHaveBeenCalledWith(
      expect.any(TypeError),
      expect.objectContaining({
        surface: 'graph',
        errorType: 'workflow_state_serialization_failed',
        tags: { site: 'persist', outcome: 'skipped' }
      })
    )
  })

  it('clones through JSON and returns undefined on a cycle', () => {
    const state = { nodes: [{ id: 1 }] }
    const copy = cloneWorkflowState(state, 'clone')
    expect(copy).toEqual(state)
    expect(copy).not.toBe(state)
    expect(cloneWorkflowState(cyclicWorkflow(), 'clone')).toBeUndefined()
  })
})
