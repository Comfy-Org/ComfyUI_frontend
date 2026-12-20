import { assert, describe, expect, it, vi } from 'vitest'

import type { MessageEnvelope } from './messageArbiter'
import { prepareMessageDelivery } from './messageDelivery'
import { createAttemptTracker } from './messageLifecycle'
import type { LifecycleEvent } from './messageLifecycle'
import { createTabLocalLocks } from './pushedSlot'
import type { BudgetStore, DailyBudget, SlotLocks } from './pushedSlot'
import { reportError } from '@comfyorg/telemetry/reportError'

const NOW = Date.UTC(2026, 11, 2, 12)
const DAY = '2026-12-02'

function message(
  id: string,
  overrides: Partial<MessageEnvelope> = {},
): MessageEnvelope {
  return {
    id,
    version: 1,
    class: 'announcement',
    source: 'pushed',
    form: 'card',
    owner: 'release-team',
    endsAt: NOW + 24 * 60 * 60 * 1000,
    switchedOff: false,
    forUser: true,
    ...overrides,
  }
}

function memoryStore(initial: DailyBudget | null = null): BudgetStore {
  let value = initial
  return {
    read: () => value,
    write: (next) => {
      value = next
    },
  }
}

function harness() {
  const events: LifecycleEvent[] = []
  let nextId = 0
  const tracker = createAttemptTracker(
    { installId: 'install-1' },
    (event) => {
      events.push(event)
    },
    () => `event-${++nextId}`,
  )
  return { tracker, events }
}

async function ready(
  tracker: ReturnType<typeof harness>['tracker'],
  locks: SlotLocks,
  store: BudgetStore,
  candidate = message('whats-new'),
) {
  const result = await prepareMessageDelivery(tracker, locks, store, {
    message: candidate,
    at: NOW,
    day: DAY,
    budget: 'daily',
  })
  if (!result.ready) throw new Error(`expected ready, got ${result.reason}`)
  return result.attempt
}

async function readyWithSubscriber(emit: (event: LifecycleEvent) => undefined) {
  const tracker = createAttemptTracker({ installId: 'install-1' }, emit)
  const locks = createTabLocalLocks()
  const attempt = await ready(tracker, locks, memoryStore())
  return { tracker, locks, attempt }
}

async function expectSlotFree(
  tracker: ReturnType<typeof harness>['tracker'],
  locks: SlotLocks,
) {
  const successor = await prepareMessageDelivery(
    tracker,
    locks,
    memoryStore(),
    {
      message: message('critical', { class: 'critical' }),
      at: NOW + 10,
      day: DAY,
      budget: 'none',
    },
  )
  expect(successor.ready).toBe(true)
}

describe('prepareMessageDelivery', () => {
  it('reports an eligibility failure without acquiring the pushed slot', async () => {
    const failure = new Error('eligibility telemetry failed')
    const tracker = createAttemptTracker({ installId: 'install-1' }, () => {
      throw failure
    })
    const locks = createTabLocalLocks()
    const store = memoryStore()

    await expect(
      prepareMessageDelivery(tracker, locks, store, {
        message: message('unreported'),
        at: NOW,
        day: DAY,
        budget: 'daily',
      }),
    ).resolves.toEqual({ ready: false, reason: 'lifecycle_error', event: null })
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      surface: 'platform',
      errorType: 'error_recording_message_delivery_eligibility',
    })
    expect(store.read()).toBeNull()
    await expectSlotFree(harness().tracker, locks)
  })

  it('spends the budget and records a complete pushed-message attempt', async () => {
    const { tracker, events } = harness()
    const locks = createTabLocalLocks()
    const store = memoryStore()
    const attempt = await ready(tracker, locks, store)

    expect(events.map((event) => event.kind)).toEqual(['eligible'])
    expect(attempt.confirmShown(NOW + 1)).toBe(true)
    expect(
      attempt.finish(NOW + 2, 'actioned', 'opened_release_notes'),
    ).toMatchObject({ kind: 'actioned', reason: 'opened_release_notes' })
    await expect(attempt.released).resolves.toBe('released')
    expect(events.map((event) => event.kind)).toEqual([
      'eligible',
      'shown',
      'actioned',
    ])
    expect(store.read()).toEqual({
      day: DAY,
      pushedMessageId: 'whats-new',
    })

    const next = await prepareMessageDelivery(tracker, locks, store, {
      message: message('critical', { class: 'critical' }),
      at: NOW + 3,
      day: DAY,
      budget: 'none',
    })
    expect(next.ready).toBe(true)
  })

  it('records a collision when another tab holds the pushed slot', async () => {
    const first = harness()
    const second = harness()
    const locks = createTabLocalLocks()
    const store = memoryStore()
    await ready(first.tracker, locks, store)

    const result = await prepareMessageDelivery(second.tracker, locks, store, {
      message: message('survey', { class: 'research' }),
      at: NOW,
      day: DAY,
      budget: 'daily',
    })

    expect(result).toMatchObject({
      ready: false,
      reason: 'slot_held',
      event: { kind: 'collision', reason: 'slot_held' },
    })
    expect(second.events.map((event) => event.kind)).toEqual([
      'eligible',
      'collision',
    ])
  })

  it('records a deferral when the daily budget was already spent', async () => {
    const { tracker, events } = harness()
    const result = await prepareMessageDelivery(
      tracker,
      createTabLocalLocks(),
      memoryStore({ day: DAY, pushedMessageId: 'earlier-message' }),
      {
        message: message('survey', { class: 'research' }),
        at: NOW,
        day: DAY,
        budget: 'daily',
      },
    )

    expect(result).toMatchObject({
      ready: false,
      reason: 'budget_used',
      event: { kind: 'deferred', reason: 'budget_used' },
    })
    expect(events.map((event) => event.kind)).toEqual(['eligible', 'deferred'])
  })

  it('derives budget exemptions from the message instead of the caller', async () => {
    const spent = memoryStore({
      day: DAY,
      pushedMessageId: 'earlier-message',
    })
    const regular = await prepareMessageDelivery(
      harness().tracker,
      createTabLocalLocks(),
      spent,
      {
        message: message('announcement'),
        at: NOW,
        day: DAY,
        budget: 'none',
      },
    )
    expect(regular).toMatchObject({ ready: false, reason: 'budget_used' })

    const critical = await prepareMessageDelivery(
      harness().tracker,
      createTabLocalLocks(),
      spent,
      {
        message: message('critical', { class: 'critical' }),
        at: NOW,
        day: DAY,
        budget: 'daily',
      },
    )
    expect(critical.ready).toBe(true)
  })

  it('keeps the tester and daily allowances independent', async () => {
    const feedback = message('beta-survey', {
      class: 'research',
      testerFeedback: true,
    })
    const request = (budget: 'daily' | 'tester', candidate = feedback) => ({
      message: candidate,
      at: NOW,
      day: DAY,
      budget,
    })

    const dailySpent = memoryStore({ day: DAY, pushedMessageId: 'earlier' })
    const testerFree = await prepareMessageDelivery(
      harness().tracker,
      createTabLocalLocks(),
      dailySpent,
      request('tester'),
    )
    expect(testerFree.ready).toBe(true)

    const testerSpent = memoryStore({ day: DAY, testerMessageId: 'earlier' })
    const testerBlocked = await prepareMessageDelivery(
      harness().tracker,
      createTabLocalLocks(),
      testerSpent,
      request('tester'),
    )
    expect(testerBlocked).toMatchObject({
      ready: false,
      reason: 'budget_used',
    })

    const dailyFree = await prepareMessageDelivery(
      harness().tracker,
      createTabLocalLocks(),
      testerSpent,
      request('daily'),
    )
    expect(dailyFree.ready).toBe(true)

    const withoutFeedback = await prepareMessageDelivery(
      harness().tracker,
      createTabLocalLocks(),
      dailySpent,
      request('tester', message('plain-survey', { class: 'research' })),
    )
    expect(withoutFeedback).toMatchObject({
      ready: false,
      reason: 'budget_used',
    })
  })

  it.for(['onboarding', 'recommended_update'] as const)(
    'never charges a %s message to a spent budget',
    async (kind) => {
      const result = await prepareMessageDelivery(
        harness().tracker,
        createTabLocalLocks(),
        memoryStore({ day: DAY, pushedMessageId: 'a', testerMessageId: 'b' }),
        {
          message: message(kind, { class: kind }),
          at: NOW,
          day: DAY,
          budget: 'daily',
        },
      )
      expect(result.ready).toBe(true)
    },
  )

  it('does not take the pushed slot for a user-started message', async () => {
    const pushed = harness()
    const started = harness()
    const locks = createTabLocalLocks()
    const store = memoryStore()
    await ready(pushed.tracker, locks, store)

    const attempt = await ready(
      started.tracker,
      locks,
      store,
      message('agent-tour', {
        class: 'onboarding',
        source: 'user_started',
        form: 'tour',
        owner: undefined,
        endsAt: undefined,
      }),
    )
    expect(attempt.confirmShown(NOW)).toBe(true)
    expect(attempt.finish(NOW + 1, 'completed')).toMatchObject({
      kind: 'completed',
    })
  })

  it('keeps the attempt eligible when a budget write can be retried', async () => {
    const { tracker, events } = harness()
    let failWrite = true
    const stored = memoryStore()
    const store: BudgetStore = {
      read: stored.read,
      write: (budget) => {
        if (failWrite) throw new Error('quota')
        stored.write(budget)
      },
    }
    const attempt = await ready(tracker, createTabLocalLocks(), store)

    expect(attempt.confirmShown(NOW + 1)).toBe(false)
    expect(events.map((event) => event.kind)).toEqual(['eligible'])
    failWrite = false
    expect(attempt.confirmShown(NOW + 2)).toBe(true)
    expect(events.map((event) => event.kind)).toEqual(['eligible', 'shown'])
  })

  it('frees the slot and defers when the render day is already spent', async () => {
    const beforeMidnight = new Date(2026, 11, 2, 23, 59, 59).getTime()
    const afterMidnight = new Date(2026, 11, 3, 0, 0, 1).getTime()
    const { tracker, events } = harness()
    const store = memoryStore()
    const result = await prepareMessageDelivery(
      tracker,
      createTabLocalLocks(),
      store,
      {
        message: message('announcement'),
        at: beforeMidnight,
        day: DAY,
        budget: 'daily',
      },
    )
    assert(result.ready)
    store.write({ day: '2026-12-03', pushedMessageId: 'earlier-message' })

    expect(result.attempt.confirmShown(afterMidnight)).toBe(false)

    await expect(result.attempt.released).resolves.toBe('released')
    expect(events.at(-1)).toMatchObject({
      kind: 'deferred',
      reason: 'budget_used',
    })
    expect(store.read()).toEqual({
      day: '2026-12-03',
      pushedMessageId: 'earlier-message',
    })
  })

  it('lets a shown subscriber finish the delivery', async () => {
    let finished: LifecycleEvent | null = null
    const { tracker, attempt, locks } = await readyWithSubscriber((event) => {
      if (event.kind === 'shown') {
        finished = attempt.finish(NOW + 1, 'completed')
      }
    })

    expect(attempt.confirmShown(NOW + 1)).toBe(true)

    expect(finished).toMatchObject({ kind: 'completed' })
    await expect(attempt.released).resolves.toBe('released')
    await expectSlotFree(tracker, locks)
  })

  it('keeps the slot when a shown subscriber tries to cancel', async () => {
    let canceled: LifecycleEvent | null | undefined
    const { tracker, attempt, locks } = await readyWithSubscriber((event) => {
      if (event.kind === 'shown') {
        canceled = attempt.cancel(NOW + 1, 'deferred')
      }
    })

    expect(attempt.confirmShown(NOW + 1)).toBe(true)

    expect(canceled).toBeNull()
    await vi.advanceTimersByTimeAsync(0)
    const contender = await prepareMessageDelivery(
      tracker,
      locks,
      memoryStore(),
      {
        message: message('critical', { class: 'critical' }),
        at: NOW + 2,
        day: DAY,
        budget: 'none',
      },
    )
    expect(contender).toMatchObject({ ready: false, reason: 'slot_held' })
    expect(attempt.finish(NOW + 3, 'completed')).toMatchObject({
      kind: 'completed',
    })
  })

  it('releases the slot when the cancellation emitter throws', async () => {
    const { tracker, attempt, locks } = await readyWithSubscriber((event) => {
      if (event.kind === 'deferred') throw new Error('telemetry unavailable')
    })

    expect(attempt.cancel(NOW + 1, 'deferred')).toBeNull()
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error('telemetry unavailable'),
      {
        surface: 'platform',
        errorType: 'error_recording_message_delivery_outcome',
      },
    )

    await expect(attempt.released).resolves.toBe('released')
    await expectSlotFree(tracker, locks)
  })

  it('releases the slot when the completion emitter throws', async () => {
    const { tracker, attempt, locks } = await readyWithSubscriber((event) => {
      if (event.kind === 'completed') throw new Error('telemetry unavailable')
    })
    expect(attempt.confirmShown(NOW + 1)).toBe(true)

    expect(attempt.finish(NOW + 2, 'completed')).toBeNull()
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error('telemetry unavailable'),
      {
        surface: 'platform',
        errorType: 'error_recording_message_delivery_outcome',
      },
    )

    await expect(attempt.released).resolves.toBe('released')
    await expectSlotFree(tracker, locks)
  })

  it('does not spend when another tracker path already ended the attempt', async () => {
    const { tracker } = harness()
    const locks = createTabLocalLocks()
    const store = memoryStore()
    const attempt = await ready(tracker, locks, store)

    tracker.record(attempt.attemptId, 'deferred', NOW + 1, 'producer_stopped')

    expect(attempt.confirmShown(NOW + 2)).toBe(false)
    await expect(attempt.released).resolves.toBe('released')
    expect(store.read()).toBeNull()
  })

  it('releases the slot when shown-event emission fails', async () => {
    const events: LifecycleEvent[] = []
    const tracker = createAttemptTracker(
      { installId: 'install-1' },
      (event) => {
        events.push(event)
        if (event.kind === 'shown') throw new Error('telemetry unavailable')
      },
      (() => {
        let nextId = 0
        return () => `throwing-event-${++nextId}`
      })(),
    )
    const locks = createTabLocalLocks()
    const store = memoryStore()
    const attempt = await ready(tracker, locks, store)

    expect(attempt.confirmShown(NOW + 1)).toBe(false)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error('telemetry unavailable'),
      {
        surface: 'platform',
        errorType: 'error_recording_message_delivery_outcome',
      },
    )
    await expect(attempt.released).resolves.toBe('released')

    const next = await prepareMessageDelivery(harness().tracker, locks, store, {
      message: message('critical', { class: 'critical' }),
      at: NOW + 2,
      day: DAY,
      budget: 'none',
    })
    expect(next.ready).toBe(true)
  })

  it('releases an unrendered claim when the producer cancels it', async () => {
    const { tracker } = harness()
    const locks = createTabLocalLocks()
    const store = memoryStore()
    const attempt = await ready(tracker, locks, store)
    expect(store.read()).toBeNull()
    expect(attempt.cancel(NOW + 1, 'deferred', 'surface_closed')).toMatchObject(
      {
        kind: 'deferred',
        reason: 'surface_closed',
      },
    )
    await expect(attempt.released).resolves.toBe('released')
    expect(store.read()).toBeNull()

    const next = await prepareMessageDelivery(tracker, locks, store, {
      message: message('next-announcement'),
      at: NOW + 2,
      day: DAY,
      budget: 'daily',
    })
    expect(next.ready).toBe(true)
  })

  it('releases a shown claim even when another path ended the attempt', async () => {
    const { tracker } = harness()
    const locks = createTabLocalLocks()
    const attempt = await ready(tracker, locks, memoryStore())
    expect(attempt.confirmShown(NOW + 1)).toBe(true)

    tracker.record(attempt.attemptId, 'dismissed', NOW + 2)

    expect(attempt.finish(NOW + 3, 'completed')).toBeNull()
    await expect(attempt.released).resolves.toBe('released')
  })

  it('turns a lock-manager failure into a lifecycle outcome', async () => {
    const { tracker, events } = harness()
    const locks: SlotLocks = {
      request: () => Promise.reject(new TypeError('locks unavailable')),
    }
    const result = await prepareMessageDelivery(tracker, locks, memoryStore(), {
      message: message('whats-new'),
      at: NOW,
      day: DAY,
      budget: 'daily',
    })

    expect(result).toMatchObject({
      ready: false,
      reason: 'slot_error',
      event: { kind: 'deferred', reason: 'slot_error' },
    })
    expect(events.map((event) => event.kind)).toEqual(['eligible', 'deferred'])
    expect(reportError).toHaveBeenCalledWith(expect.any(TypeError), {
      surface: 'platform',
      errorType: 'error_claiming_message_delivery_slot',
    })
  })

  it('closes an attempt when its render claim times out', async () => {
    const { tracker, events } = harness()
    const result = await prepareMessageDelivery(
      tracker,
      createTabLocalLocks(),
      memoryStore(),
      {
        message: message('slow-producer'),
        at: NOW,
        day: DAY,
        budget: 'daily',
        renderTimeoutMs: 100,
      },
    )
    if (!result.ready) throw new Error(`expected ready, got ${result.reason}`)

    await vi.advanceTimersByTimeAsync(101)

    await expect(result.attempt.released).resolves.toBe('render_timeout')
    expect(result.attempt.confirmShown(NOW + 102)).toBe(false)
    expect(events.map(({ kind, reason }) => ({ kind, reason }))).toEqual([
      { kind: 'eligible', reason: undefined },
      { kind: 'deferred', reason: 'render_timeout' },
    ])
  })

  it('reports a throwing timeout emitter without reopening the attempt', async () => {
    const failure = new Error('timeout telemetry failed')
    const { attempt } = await readyWithSubscriber((event) => {
      if (event.kind === 'deferred') throw failure
    })

    await vi.runAllTimersAsync()

    await expect(attempt.released).resolves.toBe('render_timeout')
    expect(attempt.confirmShown(NOW + 10_000)).toBe(false)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      surface: 'platform',
      errorType: 'error_recording_message_delivery_timeout_outcome',
    })
  })
})
