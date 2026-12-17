import { beforeEach, describe, expect, it, vi } from 'vitest'

import { reportError } from '@comfyorg/telemetry/reportError'

import { AgentCrdtDocLifecycle } from './agentCrdtDocLifecycle'
import {
  STALE_AFTER_MS,
  SUBSCRIBE_ACK_TIMEOUT_MS,
  SUBSCRIBE_CATCHUP_GRACE_MS
} from './lifecycleTiming'
import { recordDevEvent } from './crdtLog'

vi.mock(import('./crdtLog'), () => ({ recordDevEvent: vi.fn() }))

const WORKFLOW_ID = 'wf-1'
const GAVE_UP_REPORT = {
  surface: 'agent',
  errorType: 'failure_confirming_agent_doc_subscribe',
  level: 'warning',
  tags: { feature_area: 'agent', operation: 'sync', outcome: 'gave_up' }
}

/**
 * The `resubscribe` double models the bridge: a successful send re-dispatches
 * `doc_subscribe_sent`, which the composable routes back into the lifecycle.
 */
function wire(reconnectTransport?: () => void) {
  let workflowId: string | null = WORKFLOW_ID
  const onGaveUp = vi.fn()
  const resubscribe = vi.fn(() => {
    if (workflowId !== null) lifecycle.onSubscribeSent(workflowId)
    return true
  })
  const lifecycle = new AgentCrdtDocLifecycle(
    () => workflowId,
    resubscribe,
    onGaveUp,
    reconnectTransport
  )
  return {
    lifecycle,
    resubscribe,
    onGaveUp,
    retarget(next: string | null) {
      workflowId = next
    }
  }
}

function devEvents(): { kind: string; detail: unknown }[] {
  return vi
    .mocked(recordDevEvent)
    .mock.calls.map(([kind, detail]) => ({ kind, detail }))
}

function refuseWithDelays(
  lifecycle: AgentCrdtDocLifecycle,
  delays: readonly number[],
  code?: string
): void {
  for (const delay of delays) {
    lifecycle.onSubscribeRefused(code)
    vi.advanceTimersByTime(delay)
  }
}

describe('AgentCrdtDocLifecycle ack timeout', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('retries an unanswered subscribe exactly at the ack timeout', () => {
    const { lifecycle, resubscribe } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS - 1)
    expect(resubscribe).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(1)
    expect(devEvents()).toEqual([
      {
        kind: 'subscribe_ack_timeout',
        detail: { attempt: 1, workflowId: WORKFLOW_ID }
      }
    ])
  })

  it('keeps retrying when an ack-timeout resubscribe cannot leave the transport', () => {
    const resubscribe = vi.fn(() => false)
    const lifecycle = new AgentCrdtDocLifecycle(
      () => WORKFLOW_ID,
      resubscribe,
      vi.fn()
    )
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
    expect(resubscribe).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(999)
    expect(resubscribe).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(2)
  })

  it('a confirm disarms the ack timer and hands the channel to the recency probe', () => {
    // A bare resubscribe double (not `wire()`'s auto-chaining one) isolates
    // the catch-up-grace-probe/recency-probe handoff from the ack-timeout
    // retry cascade, which has its own dedicated tests above.
    const resubscribe = vi.fn()
    const lifecycle = new AgentCrdtDocLifecycle(
      () => WORKFLOW_ID,
      resubscribe,
      vi.fn()
    )
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(1000)
    lifecycle.onSubscribeConfirmed()

    // A confirm arms the catch-up grace probe, not the ack timer it just
    // disarmed (which would otherwise fire at t=15000).
    vi.advanceTimersByTime(SUBSCRIBE_CATCHUP_GRACE_MS - 1)
    expect(resubscribe).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(1)
    expect(devEvents()).toEqual([
      { kind: 'catchup_probe', detail: { workflowId: WORKFLOW_ID } }
    ])

    // The grace probe hands off to the full-budget recency probe: the next
    // resubscribe is STALE_AFTER_MS later (confirming the disarmed ack timer
    // never fired at t=15000 either), not another grace interval away.
    vi.advanceTimersByTime(STALE_AFTER_MS - 1)
    expect(resubscribe).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(2)
    expect(devEvents().at(-1)).toEqual({
      kind: 'stale_probe',
      detail: { workflowId: WORKFLOW_ID }
    })
  })

  it('keeps retrying when a stale probe cannot leave the transport', () => {
    const resubscribe = vi.fn(() => false)
    const lifecycle = new AgentCrdtDocLifecycle(
      () => WORKFLOW_ID,
      resubscribe,
      vi.fn()
    )
    lifecycle.onSubscribeConfirmed()

    vi.advanceTimersByTime(SUBSCRIBE_CATCHUP_GRACE_MS)
    expect(resubscribe).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(499)
    expect(resubscribe).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(2)
  })

  it('PM-1405: an acked-but-contentless resubscribe gets one fast probe per gap, then the full budget', () => {
    // Unlike `wire()`'s bare resubscribe double (which never answers), this
    // mock models Christian's reported backend state: the resubscribe is
    // acknowledged every time but never delivers a doc_update.
    const onGaveUp = vi.fn()
    const resubscribe = vi.fn(() => {
      lifecycle.onSubscribeSent(WORKFLOW_ID)
      lifecycle.onSubscribeConfirmed()
    })
    const lifecycle = new AgentCrdtDocLifecycle(
      () => WORKFLOW_ID,
      resubscribe,
      onGaveUp
    )

    // The initial subscribe also confirms with no catch-up content, arming
    // this gap episode's one fast probe.
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeConfirmed()

    vi.advanceTimersByTime(SUBSCRIBE_CATCHUP_GRACE_MS - 1)
    expect(resubscribe).not.toHaveBeenCalled()

    // The fast probe fires and resubscribes; the ack-without-content comes
    // straight back through the mock.
    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(1)

    // Bug: that ack re-armed another SUBSCRIBE_CATCHUP_GRACE_MS probe here,
    // so a second resubscribe would already have fired by this point. Fix:
    // the episode already spent its one fast shot, so this probe waits the
    // full STALE_AFTER_MS instead.
    vi.advanceTimersByTime(STALE_AFTER_MS - 1)
    expect(resubscribe).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(2)
    expect(devEvents().map(({ kind }) => kind)).toEqual([
      'catchup_probe',
      'stale_probe'
    ])
  })

  it('a refusal disarms the ack timer and hands off to the refusal backoff', () => {
    const { lifecycle, resubscribe } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused()

    vi.advanceTimersByTime(499)
    expect(resubscribe).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS - 1)
    expect(resubscribe).toHaveBeenCalledTimes(1)
    expect(devEvents()).toEqual([
      {
        kind: 'subscribe_retry',
        detail: { attempt: 1, workflowId: WORKFLOW_ID }
      }
    ])
  })

  it('gives up on the third unanswered attempt and reports it once', () => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    vi.advanceTimersByTime(3 * SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).toHaveBeenCalledTimes(2)
    expect(onGaveUp).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      GAVE_UP_REPORT
    )
    expect(devEvents()).toEqual([
      {
        kind: 'subscribe_ack_timeout',
        detail: { attempt: 1, workflowId: WORKFLOW_ID }
      },
      {
        kind: 'subscribe_ack_timeout',
        detail: { attempt: 2, workflowId: WORKFLOW_ID }
      },
      {
        kind: 'subscribe_ack_timeout',
        detail: { attempt: 2, workflowId: WORKFLOW_ID, terminal: true }
      }
    ])

    vi.advanceTimersByTime(3 * SUBSCRIBE_ACK_TIMEOUT_MS)
    expect(resubscribe).toHaveBeenCalledTimes(2)
    expect(onGaveUp).toHaveBeenCalledTimes(1)
  })

  it('after giving up, neither the recency probe nor a status-frame send resubscribes', () => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    lifecycle.onSubscribeConfirmed()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(3 * SUBSCRIBE_ACK_TIMEOUT_MS)
    expect(resubscribe).toHaveBeenCalledTimes(2)

    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(3 * STALE_AFTER_MS)

    expect(resubscribe).toHaveBeenCalledTimes(2)
    expect(onGaveUp).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(devEvents().map(({ kind }) => kind)).not.toContain('stale_probe')
  })

  it('a reconnect resets the silent-attempt budget', () => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(2 * SUBSCRIBE_ACK_TIMEOUT_MS)
    expect(resubscribe).toHaveBeenCalledTimes(2)

    lifecycle.onReconnected()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(2 * SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).toHaveBeenCalledTimes(4)
    expect(onGaveUp).not.toHaveBeenCalled()

    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
    expect(resubscribe).toHaveBeenCalledTimes(4)
    expect(onGaveUp).toHaveBeenCalledTimes(1)
  })

  it('a reconnect cancels a pending refusal backoff', () => {
    const { lifecycle, resubscribe } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused()

    lifecycle.onReconnected()
    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).not.toHaveBeenCalled()
  })

  it('a reconnect releases the give-up latch', () => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(3 * SUBSCRIBE_ACK_TIMEOUT_MS)
    expect(onGaveUp).toHaveBeenCalledTimes(1)

    lifecycle.onReconnected()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).toHaveBeenCalledTimes(3)
  })

  it('a second send before expiry re-arms the timer without spending an attempt', () => {
    const { lifecycle, resubscribe } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS - 1)

    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(1)
    expect(resubscribe).not.toHaveBeenCalled()

    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS - 1)
    expect(resubscribe).toHaveBeenCalledTimes(1)
    expect(devEvents()).toEqual([
      {
        kind: 'subscribe_ack_timeout',
        detail: { attempt: 1, workflowId: WORKFLOW_ID }
      }
    ])
  })

  it('an expiry for a workflow that is no longer targeted resubscribes nothing', () => {
    const { lifecycle, resubscribe, retarget } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    retarget('wf-2')

    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).not.toHaveBeenCalled()
    expect(devEvents()).toEqual([])
  })

  it.for([
    {
      label: 'clearForRetarget',
      cancel: (lifecycle: AgentCrdtDocLifecycle) => lifecycle.clearForRetarget()
    },
    {
      label: 'destroy',
      cancel: (lifecycle: AgentCrdtDocLifecycle) => lifecycle.destroy()
    }
  ])('$label while an ack is pending cancels the timer', ({ cancel }) => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    cancel(lifecycle)
    vi.advanceTimersByTime(3 * SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).not.toHaveBeenCalled()
    expect(onGaveUp).not.toHaveBeenCalled()
  })

  it('silence and refusals spend one shared budget', () => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
    expect(resubscribe).toHaveBeenCalledTimes(1)

    lifecycle.onSubscribeRefused()
    vi.advanceTimersByTime(1000)
    expect(resubscribe).toHaveBeenCalledTimes(2)

    vi.advanceTimersByTime(2 * SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).toHaveBeenCalledTimes(3)
    expect(onGaveUp).toHaveBeenCalledTimes(1)
    expect(devEvents().at(-1)).toEqual({
      kind: 'subscribe_ack_timeout',
      detail: { attempt: 3, workflowId: WORKFLOW_ID, terminal: true }
    })

    vi.advanceTimersByTime(3 * SUBSCRIBE_ACK_TIMEOUT_MS)
    expect(resubscribe).toHaveBeenCalledTimes(3)
  })
})

describe('AgentCrdtDocLifecycle socket loss', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('a closed socket parks a confirmed channel instead of spending the retry budget', () => {
    const resubscribe = vi.fn(() => false)
    const onGaveUp = vi.fn()
    const lifecycle = new AgentCrdtDocLifecycle(
      () => WORKFLOW_ID,
      resubscribe,
      onGaveUp
    )
    lifecycle.onSubscribeConfirmed()

    lifecycle.onSocketClosed()
    vi.advanceTimersByTime(5 * 60_000)

    expect(resubscribe).not.toHaveBeenCalled()
    expect(onGaveUp).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('a closed socket cancels an unanswered subscribe and a pending backoff', () => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused()

    lifecycle.onSocketClosed()
    lifecycle.refresh()
    vi.advanceTimersByTime(5 * 60_000)

    expect(resubscribe).not.toHaveBeenCalled()
    expect(onGaveUp).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('a closed socket cancels a subscribe that is still awaiting its ack', () => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    lifecycle.onSocketClosed()
    vi.advanceTimersByTime(5 * 60_000)

    expect(resubscribe).not.toHaveBeenCalled()
    expect(onGaveUp).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('the reconnect after a closed socket starts a fresh budget', () => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(2 * SUBSCRIBE_ACK_TIMEOUT_MS)
    lifecycle.onSocketClosed()

    lifecycle.onReconnected()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(2 * SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).toHaveBeenCalledTimes(4)
    expect(onGaveUp).not.toHaveBeenCalled()
  })

  it('reopens the socket once, instead of giving up, when an open socket never answers', () => {
    const reconnectTransport = vi.fn()
    const { lifecycle, resubscribe, onGaveUp } = wire(reconnectTransport)
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    vi.advanceTimersByTime(3 * SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).toHaveBeenCalledTimes(2)
    expect(reconnectTransport).toHaveBeenCalledOnce()
    expect(onGaveUp).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()

    vi.advanceTimersByTime(5 * 60_000)
    expect(resubscribe).toHaveBeenCalledTimes(2)
    expect(reconnectTransport).toHaveBeenCalledOnce()
  })

  it('gives up and reports when the reopened socket is silent too', () => {
    const reconnectTransport = vi.fn()
    const { lifecycle, resubscribe, onGaveUp } = wire(reconnectTransport)
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(3 * SUBSCRIBE_ACK_TIMEOUT_MS)

    lifecycle.onSocketClosed()
    lifecycle.onReconnected()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(3 * SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).toHaveBeenCalledTimes(4)
    expect(reconnectTransport).toHaveBeenCalledOnce()
    expect(onGaveUp).toHaveBeenCalledExactlyOnceWith('timeout', {})
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      GAVE_UP_REPORT
    )
  })

  it('a confirm on the reopened socket allows one more reopen later', () => {
    const reconnectTransport = vi.fn()
    const { lifecycle, onGaveUp } = wire(reconnectTransport)
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(3 * SUBSCRIBE_ACK_TIMEOUT_MS)
    lifecycle.onSocketClosed()
    lifecycle.onReconnected()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeConfirmed()

    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(3 * SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(reconnectTransport).toHaveBeenCalledTimes(2)
    expect(onGaveUp).not.toHaveBeenCalled()
  })
})

describe('AgentCrdtDocLifecycle refusal exhaustion', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('a confirm between refusals restarts the backoff from the base delay', () => {
    const { lifecycle, resubscribe } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused()
    vi.advanceTimersByTime(500)
    expect(resubscribe).toHaveBeenCalledTimes(1)

    lifecycle.onSubscribeConfirmed()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused()

    vi.advanceTimersByTime(499)
    expect(resubscribe).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(2)
    expect(devEvents().at(-1)).toEqual({
      kind: 'subscribe_retry',
      detail: { attempt: 1, workflowId: WORKFLOW_ID }
    })
  })

  it('reports exhaustion after six retryable refusals and restarts on retry', () => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    lifecycle.onSubscribeRefused()
    vi.advanceTimersByTime(499)
    expect(resubscribe).toHaveBeenCalledTimes(0)
    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(1)

    lifecycle.onSubscribeRefused()
    vi.advanceTimersByTime(999)
    expect(resubscribe).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(2)

    lifecycle.onSubscribeRefused()
    vi.advanceTimersByTime(1_999)
    expect(resubscribe).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(3)

    lifecycle.onSubscribeRefused()
    vi.advanceTimersByTime(3_999)
    expect(resubscribe).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(4)

    lifecycle.onSubscribeRefused()
    vi.advanceTimersByTime(7_999)
    expect(resubscribe).toHaveBeenCalledTimes(4)
    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(5)

    lifecycle.onSubscribeRefused()
    vi.advanceTimersByTime(15_999)
    expect(resubscribe).toHaveBeenCalledTimes(5)
    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(6)

    lifecycle.onSubscribeRefused()
    vi.advanceTimersByTime(10 * SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).toHaveBeenCalledTimes(6)
    expect(lifecycle.refusalIsFinal()).toBe(true)
    expect(onGaveUp).toHaveBeenCalledExactlyOnceWith('retry_exhausted', {
      refusalCode: 'none'
    })
    expect(reportError).toHaveBeenCalledOnce()
    expect(devEvents()).toEqual([
      {
        kind: 'subscribe_retry',
        detail: { attempt: 1, workflowId: WORKFLOW_ID }
      },
      {
        kind: 'subscribe_retry',
        detail: { attempt: 2, workflowId: WORKFLOW_ID }
      },
      {
        kind: 'subscribe_retry',
        detail: { attempt: 3, workflowId: WORKFLOW_ID }
      },
      {
        kind: 'subscribe_retry',
        detail: { attempt: 4, workflowId: WORKFLOW_ID }
      },
      {
        kind: 'subscribe_retry',
        detail: { attempt: 5, workflowId: WORKFLOW_ID }
      },
      {
        kind: 'subscribe_retry',
        detail: { attempt: 6, workflowId: WORKFLOW_ID }
      },
      {
        kind: 'subscribe_retry',
        detail: {
          attempt: 6,
          workflowId: WORKFLOW_ID,
          terminal: true
        }
      }
    ])

    lifecycle.retry()
    expect(resubscribe).toHaveBeenCalledTimes(7)

    lifecycle.onSubscribeRefused()
    vi.advanceTimersByTime(500)
    expect(resubscribe).toHaveBeenCalledTimes(8)
    expect(onGaveUp).toHaveBeenCalledTimes(1)
    expect(
      devEvents()
        .slice(-2)
        .map(({ kind }) => kind)
    ).toEqual(['subscribe_retry', 'subscribe_retry'])

    refuseWithDelays(lifecycle, [1_000, 2_000, 4_000, 8_000, 16_000])
    lifecycle.onSubscribeRefused()

    expect(onGaveUp.mock.calls).toEqual([
      ['retry_exhausted', { refusalCode: 'none' }],
      ['retry_exhausted', undefined]
    ])
    expect(reportError).toHaveBeenCalledOnce()
  })

  it('keeps the exhausted-retry reason when the final attempt times out', () => {
    const { lifecycle, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    refuseWithDelays(lifecycle, [500, 1_000, 2_000, 4_000, 8_000, 16_000])
    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(onGaveUp).toHaveBeenCalledExactlyOnceWith('retry_exhausted', {
      refusalCode: 'none'
    })
  })
})

describe('AgentCrdtDocLifecycle schema_version_mismatch refusal', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('gives up immediately with no retry and reports it once', () => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    lifecycle.onSubscribeRefused('schema_version_mismatch')
    vi.advanceTimersByTime(10 * SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).not.toHaveBeenCalled()
    expect(onGaveUp).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      GAVE_UP_REPORT
    )
    expect(devEvents()).toEqual([
      {
        kind: 'subscribe_refused_permanent',
        detail: { code: 'schema_version_mismatch', terminal: true }
      }
    ])

    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused('doc_not_found')
    vi.advanceTimersByTime(10 * SUBSCRIBE_ACK_TIMEOUT_MS)
    expect(resubscribe).not.toHaveBeenCalled()
  })

  it('reports the refusal code and keeps elapsed seconds in context', () => {
    const { lifecycle, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeConfirmed()
    vi.setSystemTime(Date.now() + 3_600_000)

    lifecycle.onSubscribeSent(WORKFLOW_ID)
    for (let i = 0; i < 10 && onGaveUp.mock.calls.length === 0; i++) {
      lifecycle.onSubscribeRefused('unauthorized')
      vi.runOnlyPendingTimers()
    }

    expect(onGaveUp).toHaveBeenCalledExactlyOnceWith('retry_exhausted', {
      refusalCode: 'unauthorized'
    })
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      ...GAVE_UP_REPORT,
      tags: {
        ...GAVE_UP_REPORT.tags,
        refusal_code: 'unauthorized'
      },
      context: { since_confirm_s: expect.any(Number) }
    })
    const context = vi.mocked(reportError).mock.calls[0][1].context
    expect(context?.since_confirm_s).toBeGreaterThanOrEqual(3600)
  })

  it.for(['clearForRetarget', 'clearForNewDocument'] as const)(
    'drops the previous document diagnostics on %s',
    (reset) => {
      const { lifecycle, onGaveUp } = wire()
      lifecycle.onSubscribeSent(WORKFLOW_ID)
      lifecycle.onSubscribeConfirmed()
      lifecycle.onSubscribeSent(WORKFLOW_ID)
      lifecycle.onSubscribeRefused('unauthorized')
      vi.setSystemTime(Date.now() + 3_600_000)

      lifecycle[reset]()
      lifecycle.onSubscribeSent(WORKFLOW_ID)
      for (let i = 0; i < 10 && onGaveUp.mock.calls.length === 0; i++) {
        lifecycle.onSubscribeRefused()
        vi.runOnlyPendingTimers()
      }

      expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
        ...GAVE_UP_REPORT,
        tags: { ...GAVE_UP_REPORT.tags, refusal_code: 'none' }
      })
    }
  )

  it('keeps the previous document diagnostics across an activity reset', () => {
    const { lifecycle, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeConfirmed()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused('unauthorized')
    vi.setSystemTime(Date.now() + 3_600_000)

    lifecycle.resetForActivityChange()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(3 * SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(onGaveUp).toHaveBeenCalledExactlyOnceWith('timeout', {
      refusalCode: 'unauthorized'
    })
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      ...GAVE_UP_REPORT,
      tags: {
        ...GAVE_UP_REPORT.tags,
        refusal_code: 'unauthorized'
      },
      context: { since_confirm_s: expect.any(Number) }
    })
  })

  it('maps an unrecognized refusal code to a bounded telemetry value', () => {
    const { lifecycle } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    refuseWithDelays(
      lifecycle,
      [500, 1_000, 2_000, 4_000, 8_000, 16_000],
      'workspace-secret-123'
    )
    lifecycle.onSubscribeRefused('workspace-secret-123')

    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      ...GAVE_UP_REPORT,
      tags: { ...GAVE_UP_REPORT.tags, refusal_code: 'other' }
    })
  })

  it.for([
    'too_large',
    'engine_mismatch',
    'conflict',
    'forbidden',
    'too_many',
    'invalid_frame'
  ] as const)(
    'names the doc-host refusal code %s in the give-up report',
    (code) => {
      const { lifecycle, onGaveUp } = wire()
      lifecycle.onSubscribeSent(WORKFLOW_ID)

      refuseWithDelays(
        lifecycle,
        [500, 1_000, 2_000, 4_000, 8_000, 16_000],
        code
      )
      lifecycle.onSubscribeRefused(code)

      expect(onGaveUp).toHaveBeenCalledExactlyOnceWith('retry_exhausted', {
        refusalCode: code
      })
      expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
        ...GAVE_UP_REPORT,
        tags: { ...GAVE_UP_REPORT.tags, refusal_code: code }
      })
    }
  )

  it('a different refusal code still retries with backoff', () => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    lifecycle.onSubscribeRefused('doc_not_found')
    vi.advanceTimersByTime(500)

    expect(resubscribe).toHaveBeenCalledTimes(1)
    expect(onGaveUp).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('keeps retrying when a backoff resubscribe cannot leave the transport', () => {
    const resubscribe = vi.fn(() => false)
    const lifecycle = new AgentCrdtDocLifecycle(
      () => WORKFLOW_ID,
      resubscribe,
      vi.fn()
    )
    lifecycle.onSubscribeRefused('doc_not_found')

    vi.advanceTimersByTime(500)
    expect(resubscribe).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(999)
    expect(resubscribe).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1)
    expect(resubscribe).toHaveBeenCalledTimes(2)
  })

  it('notifies once when a permanent refusal supersedes exhaustion', () => {
    const { lifecycle, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    refuseWithDelays(lifecycle, [500, 1_000, 2_000, 4_000, 8_000, 16_000])
    lifecycle.onSubscribeRefused()
    lifecycle.onSubscribeRefused('schema_version_mismatch')
    lifecycle.onSubscribeRefused('schema_version_mismatch')

    expect(onGaveUp.mock.calls).toEqual([
      ['retry_exhausted', { refusalCode: 'none' }],
      ['refused']
    ])
    expect(reportError).toHaveBeenCalledTimes(2)
  })

  it('a reconnect releases the permanent give-up latch', () => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused('schema_version_mismatch')
    expect(onGaveUp).toHaveBeenCalledTimes(1)

    lifecycle.onReconnected()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).toHaveBeenCalledTimes(1)
  })

  it('a redelivered refusal after already giving up does not re-run the latch', () => {
    const { lifecycle, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused('schema_version_mismatch')
    expect(onGaveUp).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledTimes(1)
    vi.mocked(recordDevEvent).mockClear()

    // A duplicate/redelivered doc_subscribed refusal frame for the same,
    // already-latched attempt must not double the toast/telemetry.
    lifecycle.onSubscribeRefused('schema_version_mismatch')

    expect(onGaveUp).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(devEvents()).toEqual([])
  })

  it('giving up permanently cancels an already-armed retryable backoff', () => {
    const { lifecycle, resubscribe } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    // Schedules a 500 ms retryable backoff.
    lifecycle.onSubscribeRefused('doc_not_found')
    // A later permanent refusal must cancel that still-armed timer, not let
    // it fire a resubscribe after the channel has been given up on.
    lifecycle.onSubscribeRefused('schema_version_mismatch')

    vi.advanceTimersByTime(10 * SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).not.toHaveBeenCalled()
  })

  it.for(['schema_version_mismatch', 'catalog_mismatch'] as const)(
    '%s gives up immediately with no retry and reports it once',
    (code) => {
      const { lifecycle, resubscribe, onGaveUp } = wire()
      lifecycle.onSubscribeSent(WORKFLOW_ID)

      lifecycle.onSubscribeRefused(code)
      vi.advanceTimersByTime(10 * SUBSCRIBE_ACK_TIMEOUT_MS)

      expect(resubscribe).not.toHaveBeenCalled()
      expect(onGaveUp).toHaveBeenCalledTimes(1)
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        expect.any(Error),
        GAVE_UP_REPORT
      )
      expect(devEvents()).toEqual([
        {
          kind: 'subscribe_refused_permanent',
          detail: { code, terminal: true }
        }
      ])

      lifecycle.onSubscribeSent(WORKFLOW_ID)
      lifecycle.onSubscribeRefused('doc_not_found')
      vi.advanceTimersByTime(10 * SUBSCRIBE_ACK_TIMEOUT_MS)
      expect(resubscribe).not.toHaveBeenCalled()
    }
  )

  it('a catalog_mismatch give-up reports the refused classes and total', () => {
    const { lifecycle } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    const long = 'L'.repeat(175)

    lifecycle.onSubscribeRefused('catalog_mismatch', {
      refusedClasses: ['FishAudioTextToSpeech', long, 'Zeta'],
      refusedTotal: 11
    })

    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      ...GAVE_UP_REPORT,
      tags: {
        ...GAVE_UP_REPORT.tags,
        // Whole names only, within Sentry's 200-character tag limit.
        refused_classes: `FishAudioTextToSpeech,${long}`,
        refused_total: 11
      },
      context: {
        refused_classes: ['FishAudioTextToSpeech', long, 'Zeta'],
        refused_total: 11
      }
    })
  })

  it('ignores class details on a permanent refusal that is not catalog_mismatch', () => {
    const { lifecycle } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    lifecycle.onSubscribeRefused('schema_version_mismatch', {
      refusedClasses: ['KSampler'],
      refusedTotal: 1
    })

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      GAVE_UP_REPORT
    )
  })

  it('unsupported gives up immediately with no retry but never notifies', () => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    lifecycle.onSubscribeRefused('unsupported')
    vi.advanceTimersByTime(10 * SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(resubscribe).not.toHaveBeenCalled()
    expect(onGaveUp).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
    expect(devEvents()).toEqual([])

    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused('doc_not_found')
    vi.advanceTimersByTime(10 * SUBSCRIBE_ACK_TIMEOUT_MS)
    expect(resubscribe).not.toHaveBeenCalled()
  })

  it('a reconnect does not re-notify a permanent refusal for the same workflow', () => {
    const { lifecycle, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused('schema_version_mismatch')
    expect(onGaveUp).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledTimes(1)

    lifecycle.onReconnected()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused('schema_version_mismatch')

    expect(onGaveUp).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledTimes(1)

    lifecycle.onReconnected()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused('schema_version_mismatch')

    expect(onGaveUp).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('a successful confirm after a permanent refusal re-arms notification for a later independent refusal', () => {
    const { lifecycle, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused('schema_version_mismatch')
    expect(onGaveUp).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledTimes(1)

    // The reconnect recovers this time: the doc-host confirms the subscribe.
    lifecycle.onReconnected()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeConfirmed()

    // A later, independent permanent refusal for the SAME workflow is a new
    // failure episode, not a duplicate of the one already reported - it
    // must notify again rather than being suppressed by the stale marker.
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused('schema_version_mismatch')

    expect(onGaveUp).toHaveBeenCalledTimes(2)
    expect(reportError).toHaveBeenCalledTimes(2)
  })

  it('a stale permanent refusal answering a superseded attempt does not undo a confirm that already won', () => {
    const { lifecycle, resubscribe, onGaveUp } = wire()
    // Attempt 1 leaves the transport and gets no answer within the ack
    // budget, so the timeout fires a second attempt while attempt 1 is
    // still outstanding at the doc-host.
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
    expect(resubscribe).toHaveBeenCalledTimes(1)

    // Attempt 2 confirms first - the channel is healthy again.
    lifecycle.onSubscribeConfirmed()

    // Attempt 1's answer finally lands, refusing permanently. It cannot be
    // answering attempt 2 (which already confirmed), so it must be
    // attempt 1's stale answer - it must not undo the confirmed channel.
    const notified = lifecycle.onSubscribeRefused('schema_version_mismatch')

    expect(notified).toBe(false)
    expect(onGaveUp).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
    expect(devEvents()).toEqual([
      {
        kind: 'subscribe_ack_timeout',
        detail: { attempt: 1, workflowId: WORKFLOW_ID }
      }
    ])

    // A genuinely new failure after a fresh send still latches normally.
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    const notifiedAgain = lifecycle.onSubscribeRefused(
      'schema_version_mismatch'
    )
    expect(notifiedAgain).toBe(true)
    expect(onGaveUp).toHaveBeenCalledTimes(1)
  })

  it('clearForRetarget re-arms notification for the same workflow id', () => {
    const { lifecycle, onGaveUp } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused('schema_version_mismatch')
    expect(onGaveUp).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledTimes(1)

    lifecycle.clearForRetarget()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeRefused('schema_version_mismatch')

    expect(onGaveUp).toHaveBeenCalledTimes(2)
    expect(reportError).toHaveBeenCalledTimes(2)
  })
})

describe('AgentCrdtDocLifecycle refusalIsFinal', () => {
  it('is not final while a retry is scheduled', () => {
    const { lifecycle } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    lifecycle.onSubscribeRefused()

    expect(lifecycle.refusalIsFinal()).toBe(false)
  })

  it('is final after a permanent refusal', () => {
    const { lifecycle } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)

    lifecycle.onSubscribeRefused('schema_version_mismatch')

    expect(lifecycle.refusalIsFinal()).toBe(true)
  })

  it('is final when nothing is bound to retry', () => {
    const { lifecycle, retarget } = wire()
    retarget(null)

    lifecycle.onSubscribeRefused()

    expect(lifecycle.refusalIsFinal()).toBe(true)
  })

  it('is not final for a stale permanent refusal behind a confirm', () => {
    const { lifecycle } = wire()
    lifecycle.onSubscribeSent(WORKFLOW_ID)
    lifecycle.onSubscribeConfirmed()

    lifecycle.onSubscribeRefused('schema_version_mismatch')

    expect(lifecycle.refusalIsFinal()).toBe(false)
  })
})

describe('AgentCrdtDocLifecycle page session nonce', () => {
  it('mints the nonce on first persist and keeps it for the page session', async () => {
    sessionStorage.clear()
    vi.resetModules()
    const uuid = await import('@/utils/uuid')
    const createUuidv4 = vi.spyOn(uuid, 'createUuidv4')
    const { AgentCrdtDocLifecycle: FreshLifecycle } =
      await import('./agentCrdtDocLifecycle')
    expect(createUuidv4).not.toHaveBeenCalled()

    const lifecycle = new FreshLifecycle(() => WORKFLOW_ID, vi.fn(), vi.fn())
    lifecycle.onSubscribeConfirmed()
    const firstRecord = sessionStorage.getItem('Comfy.Agent.CrdtDocId')
    lifecycle.onSubscribeConfirmed()

    expect(createUuidv4).toHaveBeenCalledOnce()
    expect(
      JSON.parse(sessionStorage.getItem('Comfy.Agent.CrdtDocId')!).nonce
    ).toBe(JSON.parse(firstRecord!).nonce)
    expect(lifecycle.readPersistedDocId()).toBe(WORKFLOW_ID)
    lifecycle.destroy()
  })
})
