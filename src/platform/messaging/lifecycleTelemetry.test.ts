import { assert, describe, expect, it, vi } from 'vitest'

import { lifecycleTelemetrySink } from './lifecycleTelemetry'
import { createAttemptTracker } from './messageLifecycle'

const MESSAGE = { id: 'whats_new:0.50.0', version: 1 }

function setup(send = vi.fn()) {
  let n = 0
  const tracker = createAttemptTracker(
    { installId: 'install-1', accountId: 'account-1' },
    lifecycleTelemetrySink(() => send),
    () => `id-${++n}`,
  )
  return { tracker, send }
}

describe('lifecycleTelemetrySink', () => {
  it('sends shown and the ending, not eligible', () => {
    const { tracker, send } = setup()
    const eligible = tracker.begin(MESSAGE, 1)
    assert(!('cause' in eligible))
    tracker.record(eligible.attemptId, 'shown', 2)
    tracker.record(eligible.attemptId, 'expired', 3, 'stopped')

    expect(send.mock.calls).toEqual([
      [
        {
          message_id: 'whats_new:0.50.0',
          message_version: 1,
          kind: 'shown',
          attempt_id: eligible.attemptId,
        },
      ],
      [
        {
          message_id: 'whats_new:0.50.0',
          message_version: 1,
          kind: 'expired',
          attempt_id: eligible.attemptId,
          reason: 'stopped',
        },
      ],
    ])
  })

  it('never sends install or account IDs', () => {
    const { tracker, send } = setup()
    const eligible = tracker.begin(MESSAGE, 1)
    assert(!('cause' in eligible))
    tracker.record(eligible.attemptId, 'suppressed', 2, 'slot_held')

    expect(send).toHaveBeenCalledExactlyOnceWith({
      message_id: 'whats_new:0.50.0',
      message_version: 1,
      kind: 'suppressed',
      attempt_id: eligible.attemptId,
      reason: 'slot_held',
    })
  })

  it('records the step when no telemetry is registered', () => {
    let n = 0
    const tracker = createAttemptTracker(
      { installId: 'install-1' },
      lifecycleTelemetrySink(() => undefined),
      () => `id-${++n}`,
    )
    const eligible = tracker.begin(MESSAGE, 1)
    assert(!('cause' in eligible))

    expect(tracker.record(eligible.attemptId, 'shown', 2)).toMatchObject({
      kind: 'shown',
    })
  })
})
