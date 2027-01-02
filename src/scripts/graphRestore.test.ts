import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import {
  emitGraphRestored,
  emitGraphStateCaptured,
  onGraphRestored,
  onGraphStateCaptured,
} from './graphRestore'
import type { GraphRestore, GraphStateCapture } from './graphRestore'

vi.mock(import('@comfyorg/telemetry/reportError'))

describe('emitGraphRestored', () => {
  it('delivers to every listener when an earlier one throws, and reports the failure', () => {
    const failure = new Error('restore listener broke')
    const restore: GraphRestore = {
      workflow: fromPartial({}),
      graph: fromPartial({}),
      previous: fromPartial({ nodes: [] }),
      next: fromPartial({ nodes: [] }),
    }
    const received: GraphRestore[] = []
    onTestFinished(
      onGraphRestored(() => {
        throw failure
      }),
    )
    onTestFinished(onGraphRestored((event) => received.push(event)))

    expect(() => emitGraphRestored(restore)).not.toThrow()

    expect(received).toEqual([restore])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      surface: 'graph',
      errorType: 'error_notifying_graph_restore_listener',
    })
  })
})

describe('emitGraphStateCaptured', () => {
  it('delivers to every listener when an earlier one throws, and reports the failure', () => {
    const failure = new Error('capture listener broke')
    const capture: GraphStateCapture = {
      workflow: fromPartial({}),
      graph: fromPartial({}),
      state: fromPartial({ nodes: [] }),
      previous: fromPartial({ nodes: [] }),
    }
    const received: GraphStateCapture[] = []
    onTestFinished(
      onGraphStateCaptured(() => {
        throw failure
      }),
    )
    onTestFinished(onGraphStateCaptured((event) => received.push(event)))

    expect(() => emitGraphStateCaptured(capture)).not.toThrow()

    expect(received).toEqual([capture])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      surface: 'graph',
      errorType: 'error_notifying_graph_capture_listener',
    })
  })
})
