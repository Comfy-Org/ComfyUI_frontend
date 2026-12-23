import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'

import { createAttemptTracker } from './messageLifecycle'
import type { LifecycleEvent } from './messageLifecycle'
import { claimPushedSlot, createTabLocalLocks } from './pushedSlot'
import type { BudgetStore, DailyBudget } from './pushedSlot'
import {
  gateUpdateToastDelivery,
  updateToastMessageId,
} from './updateToastDelivery'

const DAY = '2026-12-12'
const NOW = new Date(2026, 11, 12, 12).getTime()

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
  const delivery = gateUpdateToastDelivery(wanted, {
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

describe('gateUpdateToastDelivery', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('allows the wanted version once it holds the slot', async () => {
    const { delivery, events } = setup('1.2.3')
    expect(delivery.allowed.value).toBeNull()

    await settle()

    expect(delivery.allowed.value).toBe('1.2.3')
    expect(events[0]).toMatchObject({
      kind: 'eligible',
      messageId: updateToastMessageId('1.2.3'),
    })
    delivery.stop()
  })

  it('shows even after the daily push was used, and does not spend it', async () => {
    const used: DailyBudget = { day: DAY, pushedMessageId: 'whats_new:1.2.2' }
    const { delivery, store, kinds } = setup('1.2.3', used)
    await settle()

    expect(delivery.allowed.value).toBe('1.2.3')
    delivery.confirmShown()
    delivery.dismiss()

    expect(store.read()).toEqual(used)
    expect(kinds()).toEqual([
      ['eligible', undefined],
      ['shown', undefined],
      ['dismissed', undefined],
    ])
  })

  it('stays hidden while another tab holds the slot', async () => {
    const { wanted, delivery, otherTabClaim, kinds } = setup()
    const other = await otherTabClaim()
    expect(other.claimed).toBe(true)

    wanted.value = '1.2.3'
    await settle()

    expect(delivery.allowed.value).toBeNull()
    expect(kinds()).toEqual([
      ['eligible', undefined],
      ['collision', 'slot_held'],
    ])
    if (other.claimed) other.claim.release()
  })

  it('frees the slot when the toast is dismissed', async () => {
    const { delivery, otherTabClaim } = setup('1.2.3')
    await settle()
    delivery.confirmShown()

    delivery.dismiss()
    await settle()

    expect(delivery.allowed.value).toBeNull()
    expect((await otherTabClaim()).claimed).toBe(true)
  })
})
