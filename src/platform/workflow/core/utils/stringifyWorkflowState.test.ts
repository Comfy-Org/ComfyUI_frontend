import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { ErrorReporterDependencies } from '@comfyorg/telemetry/reportError'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { reportedError } from '@/testing/reportedError'

vi.unmock(import('@comfyorg/telemetry/reportError'))

const captureException = vi.fn<ErrorReporterDependencies['captureException']>()

function cyclicWorkflow() {
  const node: Record<string, unknown> = { id: 1, type: 'KSampler' }
  const graph = { nodes: [node] }
  node.mode = { 0: { graph } }
  return graph
}

describe('stringifyWorkflowState', () => {
  beforeEach(async () => {
    vi.resetModules()
    const { configureErrorReporter } =
      await import('@comfyorg/telemetry/reportError')
    configureErrorReporter({
      captureException,
      isSentryEnabled: () => true,
      isCloud: () => false,
      isHostTelemetryEnabled: () => false,
      getDesktopTelemetry: () => undefined,
    })
  })

  it('encodes ordinary state', async () => {
    const { stringifyWorkflowState } = await import('./stringifyWorkflowState')
    expect(stringifyWorkflowState({ nodes: [{ id: 1, mode: 0 }] }, 'a')).toBe(
      '{"nodes":[{"id":1,"mode":0}]}',
    )
  })

  it('returns undefined for a cyclic graph instead of throwing', async () => {
    const { stringifyWorkflowState } = await import('./stringifyWorkflowState')
    expect(() =>
      stringifyWorkflowState(cyclicWorkflow(), 'persist'),
    ).not.toThrow()
    expect(stringifyWorkflowState(cyclicWorkflow(), 'persist')).toBeUndefined()
  })

  it('reports the first failure per site as a handled error', async () => {
    const { stringifyWorkflowState } = await import('./stringifyWorkflowState')
    stringifyWorkflowState(cyclicWorkflow(), 'persist')
    stringifyWorkflowState(cyclicWorkflow(), 'persist')
    stringifyWorkflowState(cyclicWorkflow(), 'squash')

    expect(captureException).toHaveBeenCalledTimes(2)
    expect(captureException).toHaveBeenCalledWith(
      ...reportedError(expect.any(TypeError), {
        surface: 'graph',
        errorType: 'failure_serializing_workflow_state',
        tags: { site: 'persist', outcome: 'skipped' },
      }),
    )
    expect(captureException).toHaveBeenCalledWith(
      ...reportedError(expect.any(TypeError), {
        tags: { site: 'squash' },
      }),
    )
  })

  it('returns undefined when a toJSON throws a non-Error value', async () => {
    const { stringifyWorkflowState } = await import('./stringifyWorkflowState')
    const state = {
      toJSON() {
        throw Object.create(null)
      },
    }
    expect(stringifyWorkflowState(state, 'odd')).toBeUndefined()
  })

  it('returns undefined when the thrown Error has a throwing message', async () => {
    const { stringifyWorkflowState } = await import('./stringifyWorkflowState')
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
    expect(captureException).toHaveBeenCalledOnce()
    expect(captureException.mock.calls[0]?.[0]).toBe(hostile)
    expect(captureException.mock.calls[0]?.[1]).toEqual(
      reportedError(hostile, {
        errorType: 'failure_serializing_workflow_state',
        surface: 'graph',
        tags: { site: 'hostile', outcome: 'skipped' },
      })[1],
    )
  })

  it('clones through JSON and returns undefined on a cycle', async () => {
    const { cloneWorkflowState } = await import('./stringifyWorkflowState')
    const state = fromPartial<ComfyWorkflowJSON>({ nodes: [] })
    const copy = cloneWorkflowState(state, 'clone')
    expect(copy).toEqual(state)
    expect(copy).not.toBe(state)
    expect(
      cloneWorkflowState(fromAny(cyclicWorkflow()), 'clone'),
    ).toBeUndefined()
  })
})
