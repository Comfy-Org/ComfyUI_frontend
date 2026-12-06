import { describe, expect, it } from 'vitest'

import { applyLifecycleEvent, createAttemptTracker } from './messageLifecycle'
import type { LifecycleEvent } from './messageLifecycle'

const NOW = Date.UTC(2026, 11, 1, 14)
const MESSAGE = { id: 'whatsnew-v1.62', version: 2 }

function tracker() {
  const events: LifecycleEvent[] = []
  let n = 0
  const t = createAttemptTracker(
    { installId: 'install-1' },
    (e) => events.push(e),
    () => `id-${++n}`
  )
  return { t, events }
}

describe('createAttemptTracker', () => {
  it('gives every event its own ID and the attempt ID', () => {
    const { t, events } = tracker()
    const eligible = t.begin(MESSAGE, NOW)
    t.record(eligible.attemptId, 'shown', NOW + 1)
    t.record(eligible.attemptId, 'dismissed', NOW + 2)

    expect(events.map((e) => [e.kind, e.attemptId])).toEqual([
      ['eligible', eligible.attemptId],
      ['shown', eligible.attemptId],
      ['dismissed', eligible.attemptId]
    ])
    expect(new Set(events.map((e) => e.eventId)).size).toBe(3)
    expect(events[0]).toMatchObject({
      messageId: MESSAGE.id,
      version: 2,
      installId: 'install-1'
    })
  })

  it('keeps one final outcome per attempt', () => {
    const { t, events } = tracker()
    const { attemptId } = t.begin(MESSAGE, NOW)
    t.record(attemptId, 'shown', NOW)
    expect(t.record(attemptId, 'actioned', NOW)).not.toBeNull()
    expect(t.record(attemptId, 'dismissed', NOW)).toBeNull()
    expect(t.record(attemptId, 'shown', NOW)).toBeNull()
    expect(events.map((e) => e.kind)).toEqual(['eligible', 'shown', 'actioned'])
  })

  it('drops the attempt when the shown event cannot be emitted', () => {
    let failing = true
    const t = createAttemptTracker(
      { installId: 'install-1' },
      () => {
        if (failing) throw new Error('emit failed')
      },
      () => 'id'
    )
    failing = false
    const eligible = t.begin(MESSAGE, NOW)
    failing = true

    expect(() => t.record(eligible.attemptId, 'shown', NOW + 1)).toThrow(
      'emit failed'
    )
    expect(t.canRecord(eligible.attemptId, 'shown')).toBe(false)
    expect(t.canRecord(eligible.attemptId, 'deferred')).toBe(false)
    expect(t.canRecord(eligible.attemptId, 'completed')).toBe(false)
  })

  it('drops the attempt when the eligible event cannot be emitted', () => {
    let attemptId = ''
    const t = createAttemptTracker({ installId: 'install-1' }, (event) => {
      attemptId = event.attemptId
      if (event.kind === 'eligible') throw new Error('emit failed')
    })

    expect(() => t.begin(MESSAGE, NOW)).toThrow('emit failed')
    expect(t.record(attemptId, 'shown', NOW + 1)).toBeNull()
  })

  it('never emits a render outcome without a shown event', () => {
    const { t } = tracker()
    const { attemptId } = t.begin(MESSAGE, NOW)
    expect(t.record(attemptId, 'dismissed', NOW)).toBeNull()
    expect(t.record(attemptId, 'displaced', NOW)).toBeNull()
  })

  it('ends an unrendered attempt with collision, deferred or suppressed', () => {
    const { t, events } = tracker()
    const a = t.begin(MESSAGE, NOW).attemptId
    expect(t.record(a, 'collision', NOW, 'slot_held')).toMatchObject({
      kind: 'collision',
      reason: 'slot_held'
    })
    const b = t.begin(MESSAGE, NOW).attemptId
    t.record(b, 'shown', NOW)
    expect(t.record(b, 'collision', NOW)).toBeNull()
    expect(events.at(-1)?.kind).toBe('shown')
  })

  it('keeps the version the attempt began with', () => {
    const { t } = tracker()
    const message = { id: 'whatsnew', version: 1 }
    const { attemptId } = t.begin(message, NOW)
    message.version = 2
    expect(t.record(attemptId, 'shown', NOW)).toMatchObject({
      messageId: 'whatsnew',
      version: 1
    })
  })

  it('ignores an unknown attempt', () => {
    const { t, events } = tracker()
    expect(t.record('nope', 'shown', NOW)).toBeNull()
    expect(events).toEqual([])
  })

  it('carries both install and account IDs after sign-in', () => {
    const { t } = tracker()
    const { attemptId } = t.begin(MESSAGE, NOW)
    t.setIdentity({ installId: 'install-1', accountId: 'account-9' })
    expect(t.record(attemptId, 'shown', NOW)).toMatchObject({
      installId: 'install-1',
      accountId: 'account-9'
    })
  })
})

describe('applyLifecycleEvent', () => {
  it('counts a showing only on shown', () => {
    expect(
      applyLifecycleEvent(undefined, { kind: 'eligible' }, 'announcement')
    ).toEqual({ done: false, showings: 0 })
    expect(
      applyLifecycleEvent(undefined, { kind: 'shown' }, 'announcement')
    ).toEqual({ done: false, showings: 1 })
  })

  it.for(['dismissed', 'actioned', 'completed'] as const)(
    '%s makes a message done',
    (kind) => {
      expect(
        applyLifecycleEvent({ done: false, showings: 1 }, { kind }, 'research')
      ).toEqual({ done: true, showings: 1 })
    }
  )

  it.for([
    'displaced',
    'expired',
    'collision',
    'deferred',
    'suppressed'
  ] as const)('%s never counts toward done', (kind) => {
    expect(
      applyLifecycleEvent({ done: false, showings: 1 }, { kind }, 'research')
    ).toEqual({ done: false, showings: 1 })
  })

  it('closes a dismissed critical message for this session only', () => {
    expect(
      applyLifecycleEvent(
        { done: false, showings: 4 },
        { kind: 'dismissed' },
        'critical'
      )
    ).toEqual({ done: false, showings: 4, closedThisSession: true })
    expect(
      applyLifecycleEvent(
        { done: false, showings: 4 },
        { kind: 'actioned' },
        'critical'
      )
    ).toEqual({ done: true, showings: 4 })
  })
})
