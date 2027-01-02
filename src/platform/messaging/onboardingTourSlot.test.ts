import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'

import { createAttemptTracker } from './messageLifecycle'
import type { LifecycleEvent } from './messageLifecycle'
import {
  defaultSlotLocks,
  holdPushedSlotDuringTours,
  localDay,
  tourMessageId,
} from './onboardingTourSlot'
import { claimPushedSlot, createTabLocalLocks } from './pushedSlot'
import type { BudgetStore, DailyBudget, SlotLocks } from './pushedSlot'

const DAY = '2026-12-02'

interface Ending {
  tour: string
  outcome: 'completed' | 'skipped'
  skipReason?: string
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

async function settle() {
  await vi.advanceTimersByTimeAsync(0)
  await nextTick()
}

function setup(
  initialTour: string | null = null,
  emit?: (event: LifecycleEvent) => void,
) {
  const activeTour = shallowRef<string | null>(initialTour)
  const stepSettled = shallowRef(false)
  const lastEnding = shallowRef<Ending | null>(null)
  const locks = createTabLocalLocks()
  const store = memoryStore()
  const events: LifecycleEvent[] = []
  let id = 0
  const tracker = createAttemptTracker(
    { installId: 'install-1' },
    (event) => {
      events.push(event)
      emit?.(event)
    },
    () => `id-${++id}`,
  )
  const stop = holdPushedSlotDuringTours(
    { activeTour, stepSettled, lastEnding },
    { locks, store, today: () => DAY, now: () => 1, tracker },
  )

  const otherTabClaim = () =>
    claimPushedSlot(locks, store, {
      messageId: 'whatsnew',
      day: DAY,
      budget: 'daily',
    })

  function endTour(ending: Ending) {
    activeTour.value = null
    stepSettled.value = false
    lastEnding.value = ending
  }

  return {
    activeTour,
    stepSettled,
    lastEnding,
    store,
    events,
    stop,
    otherTabClaim,
    endTour,
    kinds: () => events.map((e) => [e.kind, e.reason]),
  }
}

describe('holdPushedSlotDuringTours', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('holds the slot from tour start until the tour ends', async () => {
    const t = setup()
    t.activeTour.value = 'firstRun'
    await settle()

    expect(await t.otherTabClaim()).toEqual({
      claimed: false,
      reason: 'slot_held',
    })

    t.stepSettled.value = true
    await settle()
    t.endTour({ tour: 'firstRun', outcome: 'completed' })
    await settle()

    const later = await t.otherTabClaim()
    expect(later.claimed).toBe(true)
    if (later.claimed) later.claim.release()
  })

  it('keeps the slot until the tour ends when eligibility telemetry fails', async () => {
    const emit = vi.fn(() => {
      throw new Error('Telemetry unavailable')
    })
    const t = setup('firstRun', emit)
    await settle()

    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'eligible' }),
    )
    expect(await t.otherTabClaim()).toEqual({
      claimed: false,
      reason: 'slot_held',
    })

    t.stepSettled.value = true
    await settle()
    t.endTour({ tour: 'firstRun', outcome: 'completed' })
    await settle()

    const later = await t.otherTabClaim()
    expect(later.claimed).toBe(true)
    if (later.claimed) later.claim.release()
  })

  it('spends no daily budget when the tour renders', async () => {
    const t = setup('firstRun')
    await settle()
    t.stepSettled.value = true
    await settle()

    expect(t.store.read()).toBeNull()
  })

  it('reports eligible, shown and completed for a finished tour', async () => {
    const t = setup('firstRun')
    await settle()
    t.stepSettled.value = true
    await settle()
    t.endTour({ tour: 'firstRun', outcome: 'completed' })
    await settle()

    expect(t.kinds()).toEqual([
      ['eligible', undefined],
      ['shown', undefined],
      ['completed', undefined],
    ])
    expect(new Set(t.events.map((e) => e.attemptId)).size).toBe(1)
    expect(t.events[0].messageId).toBe(tourMessageId('firstRun'))
  })

  it.for([
    {
      ending: { outcome: 'skipped', skipReason: 'user' },
      final: ['dismissed', undefined],
    },
    {
      ending: { outcome: 'skipped', skipReason: 'target_timeout' },
      final: ['expired', 'target_timeout'],
    },
    {
      ending: { outcome: 'skipped', skipReason: 'trigger_lost' },
      final: ['expired', 'trigger_lost'],
    },
  ] as const)(
    'maps a shown tour skipped as $ending.skipReason to $final.0',
    async ({ ending, final }) => {
      const t = setup('appMode')
      await settle()
      t.stepSettled.value = true
      await settle()
      t.endTour({ tour: 'appMode', ...ending })
      await settle()

      expect(t.kinds().at(-1)).toEqual(final)
    },
  )

  it('reports suppressed when the tour ends before its first step shows', async () => {
    const t = setup('firstRun')
    await settle()
    t.activeTour.value = null
    await settle()

    expect(t.kinds()).toEqual([
      ['eligible', undefined],
      ['suppressed', 'not_started'],
    ])
    const later = await t.otherTabClaim()
    expect(later.claimed).toBe(true)
  })

  it('still runs and reports a tour when another tab holds the slot', async () => {
    const t = setup()
    const other = await t.otherTabClaim()
    expect(other.claimed).toBe(true)

    t.activeTour.value = 'firstRun'
    await settle()
    t.stepSettled.value = true
    await settle()
    t.endTour({ tour: 'firstRun', outcome: 'completed' })
    await settle()

    expect(t.kinds().map(([kind]) => kind)).toEqual([
      'eligible',
      'shown',
      'completed',
    ])
    if (other.claimed) other.claim.release()
  })

  it('keeps the outgoing ending when the next tour starts in the same tick', async () => {
    const t = setup('firstRun')
    await settle()
    t.stepSettled.value = true
    await settle()

    t.activeTour.value = null
    t.lastEnding.value = { tour: 'firstRun', outcome: 'completed' }
    t.activeTour.value = 'appMode'
    t.lastEnding.value = null
    await settle()

    expect(t.kinds().slice(0, 3)).toEqual([
      ['eligible', undefined],
      ['shown', undefined],
      ['completed', undefined],
    ])
    expect(t.kinds()[3]).toEqual(['eligible', undefined])
  })

  it('confirms a tour already showing when tracking starts', async () => {
    const activeTour = shallowRef<string | null>('firstRun')
    const stepSettled = shallowRef(true)
    const events: LifecycleEvent[] = []
    const store = memoryStore()
    const locks = createTabLocalLocks()
    holdPushedSlotDuringTours(
      { activeTour, stepSettled, lastEnding: shallowRef(null) },
      {
        locks,
        store,
        today: () => DAY,
        now: () => 1,
        tracker: createAttemptTracker({ installId: 'i' }, (e) => {
          events.push(e)
        }),
      },
    )
    await settle()
    await vi.advanceTimersByTimeAsync(20_000)

    expect(events.map((e) => e.kind)).toEqual(['eligible', 'shown'])
    const other = await claimPushedSlot(locks, store, {
      messageId: 'whatsnew',
      day: DAY,
      budget: 'daily',
    })
    expect(other).toEqual({ claimed: false, reason: 'slot_held' })
  })

  it('reports a shown tour as expired, not displaced, when stopped', async () => {
    const t = setup('firstRun')
    await settle()
    t.stepSettled.value = true
    await settle()
    t.stop()

    expect(t.kinds().at(-1)).toEqual(['expired', 'stopped'])
  })

  it('takes the slot once another tab frees it mid-tour', async () => {
    const t = setup()
    const other = await t.otherTabClaim()
    t.activeTour.value = 'firstRun'
    await settle()
    t.stepSettled.value = true
    await settle()
    if (other.claimed) other.claim.release()
    await vi.advanceTimersByTimeAsync(1_000)

    expect(await t.otherTabClaim()).toEqual({
      claimed: false,
      reason: 'slot_held',
    })
  })

  it('claims the slot for a tour that directly replaces another', async () => {
    const t = setup('firstRun')
    await settle()
    t.stepSettled.value = true
    await settle()
    t.activeTour.value = 'appMode'
    await settle()
    await vi.advanceTimersByTimeAsync(1_000)

    expect(await t.otherTabClaim()).toEqual({
      claimed: false,
      reason: 'slot_held',
    })
  })

  it('releases the slot when stopped mid-tour', async () => {
    const t = setup('firstRun')
    await settle()
    t.stop()
    await settle()

    const later = await t.otherTabClaim()
    expect(later.claimed).toBe(true)
  })
})

describe('defaultSlotLocks', () => {
  async function expectOneSlotAcrossManagers() {
    const first = await claimPushedSlot(defaultSlotLocks(), memoryStore(), {
      messageId: 'a',
      day: DAY,
      budget: 'none',
    })
    if (!first.claimed) throw new Error(`expected a claim, got ${first.reason}`)

    const second = await claimPushedSlot(defaultSlotLocks(), memoryStore(), {
      messageId: 'b',
      day: DAY,
      budget: 'none',
    })
    expect(second).toEqual({ claimed: false, reason: 'slot_held' })

    first.claim.release()
    await first.claim.released
    const third = await claimPushedSlot(defaultSlotLocks(), memoryStore(), {
      messageId: 'c',
      day: DAY,
      budget: 'none',
    })
    expect(third.claimed).toBe(true)
    if (third.claimed) {
      third.claim.release()
      await third.claim.released
    }
  }

  it('keeps one slot when the browser denies every Web Locks request', async () => {
    const denied: SlotLocks = {
      request: () =>
        Promise.reject(
          new DOMException('The request was denied.', 'SecurityError'),
        ),
    }
    vi.stubGlobal('navigator', { locks: denied })

    await expectOneSlotAcrossManagers()
  })

  it('keeps one slot when the browser has no Web Locks', async () => {
    vi.stubGlobal('navigator', {})

    await expectOneSlotAcrossManagers()
  })
})

describe('localDay', () => {
  it('formats the local calendar day', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })
})
