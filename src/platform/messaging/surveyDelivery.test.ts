import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'

import { createAttemptTracker } from './messageLifecycle'
import type { LifecycleEvent } from './messageLifecycle'
import { claimPushedSlot, createTabLocalLocks } from './pushedSlot'
import type { BudgetStore, DailyBudget } from './pushedSlot'
import { gateSurveyDelivery, surveyMessageId } from './surveyDelivery'

const DAY = '2026-12-10'
const NOW = new Date(2026, 11, 10, 12).getTime()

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
  initial: string | null = null,
  budget: DailyBudget | null = null,
) {
  const wanted = shallowRef<string | null>(initial)
  const locks = createTabLocalLocks()
  const store = memoryStore(budget)
  const events: LifecycleEvent[] = []
  let id = 0
  const tracker = createAttemptTracker(
    { installId: 'install-1' },
    (event) => {
      events.push(event)
    },
    () => `id-${++id}`,
  )
  const delivery = gateSurveyDelivery(wanted, {
    locks,
    store,
    tracker,
    today: () => DAY,
    now: () => NOW,
  })
  const otherTabClaim = () =>
    claimPushedSlot(locks, store, {
      messageId: 'other',
      day: DAY,
      budget: 'none',
    })
  const kinds = () => events.map((event) => [event.kind, event.reason])
  return { wanted, store, delivery, otherTabClaim, kinds, events }
}

describe('gateSurveyDelivery', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('allows the wanted survey once it holds the slot', async () => {
    const { delivery, events } = setup('node-search')
    expect(delivery.allowed.value).toBeNull()

    await settle()

    expect(delivery.allowed.value).toBe('node-search')
    expect(events[0]).toMatchObject({
      kind: 'eligible',
      messageId: surveyMessageId('node-search'),
    })
    delivery.stop()
  })

  it('spends the tester allowance, not the daily push, on render', async () => {
    const { delivery, store, kinds } = setup('node-search', {
      day: DAY,
      pushedMessageId: 'whats_new:1.2.3',
    })
    await settle()

    delivery.confirmShown()
    delivery.dismiss()

    expect(store.read()).toEqual({
      day: DAY,
      pushedMessageId: 'whats_new:1.2.3',
      testerMessageId: surveyMessageId('node-search'),
    })
    expect(kinds()).toEqual([
      ['eligible', undefined],
      ['shown', undefined],
      ['dismissed', undefined],
    ])
  })

  it('stays hidden when another survey already used the tester allowance today', async () => {
    const { delivery, kinds } = setup('node-search', {
      day: DAY,
      testerMessageId: surveyMessageId('other-feature'),
    })
    await settle()

    expect(delivery.allowed.value).toBeNull()
    expect(kinds()).toEqual([
      ['eligible', undefined],
      ['deferred', 'budget_used'],
    ])
  })

  it('stays hidden while another tab holds the slot', async () => {
    const { wanted, delivery, otherTabClaim, kinds } = setup()
    const other = await otherTabClaim()
    expect(other.claimed).toBe(true)

    wanted.value = 'node-search'
    await settle()

    expect(delivery.allowed.value).toBeNull()
    expect(kinds()).toEqual([
      ['eligible', undefined],
      ['collision', 'slot_held'],
    ])
    if (other.claimed) other.claim.release()
  })

  it('frees the slot when the user dismisses the survey', async () => {
    const { delivery, otherTabClaim } = setup('node-search')
    await settle()
    delivery.confirmShown()

    delivery.dismiss()
    await settle()

    expect(delivery.allowed.value).toBeNull()
    expect((await otherTabClaim()).claimed).toBe(true)
  })
})
