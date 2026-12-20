import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import {
  cloneWorkflowState,
  resetWorkflowStateSerializationReports,
  stringifyWorkflowState,
} from './stringifyWorkflowState'

const reportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({ reportError }))

function cyclicWorkflow() {
  const node: Record<string, unknown> = { id: 1, type: 'KSampler' }
  const graph = { nodes: [node] }
  node.mode = { 0: { graph } }
  return graph
}

describe('stringifyWorkflowState', () => {
  beforeEach(() => {
    resetWorkflowStateSerializationReports()
  })

  it('encodes ordinary state', () => {
    expect(stringifyWorkflowState({ nodes: [{ id: 1, mode: 0 }] }, 'a')).toBe(
      '{"nodes":[{"id":1,"mode":0}]}',
    )
  })

  it('returns undefined for a cyclic graph instead of throwing', () => {
    expect(() =>
      stringifyWorkflowState(cyclicWorkflow(), 'persist'),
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
        errorType: 'failure_serializing_workflow_state',
        tags: { site: 'persist', outcome: 'skipped' },
      }),
    )
    for (const [, options] of reportError.mock.calls) {
      expect(options.sentryMode ?? 'always').toBe('always')
    }
  })

  it('returns undefined when a toJSON throws a non-Error value', () => {
    const state = {
      toJSON() {
        throw Object.create(null)
      },
    }
    expect(stringifyWorkflowState(state, 'odd')).toBeUndefined()
  })

  it('returns undefined when the thrown Error has a throwing message', () => {
    const hostile = new Error('x')
    Object.defineProperty(hostile, 'message', {
      get() {
        throw new Error('no')
      },
    })
    const state = {
      toJSON() {
        throw hostile
      },
    }
    expect(stringifyWorkflowState(state, 'hostile')).toBeUndefined()
    expect(reportError).toHaveBeenCalledWith(
      hostile,
      expect.objectContaining({
        tags: { site: 'hostile', outcome: 'skipped' },
      }),
    )
  })

  it('clones through JSON and returns undefined on a cycle', () => {
    const state = fromPartial<ComfyWorkflowJSON>({ nodes: [] })
    const copy = cloneWorkflowState(state, 'clone')
    expect(copy).toEqual(state)
    expect(copy).not.toBe(state)
    expect(
      cloneWorkflowState(fromAny(cyclicWorkflow()), 'clone'),
    ).toBeUndefined()
  })
})
