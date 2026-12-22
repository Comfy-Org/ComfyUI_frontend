import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'

import { createAttemptTracker } from './messageLifecycle'
import type { LifecycleEvent } from './messageLifecycle'
import { claimPushedSlot, createTabLocalLocks } from './pushedSlot'
import type { BudgetStore, DailyBudget } from './pushedSlot'
import {
  gateWhatsNewDelivery,
  whatsNewDeliveryKey,
  whatsNewMessageId,
} from './whatsNewDelivery'

const DAY = '2026-12-08'
const NOW = new Date(2026, 11, 8, 12).getTime()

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
  const delivery = gateWhatsNewDelivery(wanted, {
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

describe('whatsNewDeliveryKey', () => {
  it.for([
    [
      'with a document ID',
      { version: '1.2.3', document_id: 'doc-1' },
      '1.2.3:doc-1',
    ],
    ['without a document ID', { version: '1.2.3' }, '1.2.3'],
    [
      'with a blank document ID',
      { version: '1.2.3', document_id: ' ' },
      '1.2.3',
    ],
  ] as const)('keys a note %s', ([, note, key]) => {
    expect(whatsNewDeliveryKey(note)).toBe(key)
  })
})

describe('gateWhatsNewDelivery', () => {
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
      messageId: whatsNewMessageId('1.2.3'),
    })
    delivery.stop()
  })

  it('spends the daily budget on render and finishes as dismissed', async () => {
    const { delivery, store, kinds } = setup('1.2.3')
    await settle()

    delivery.confirmShown()
    delivery.dismiss()

    expect(store.read()).toEqual({
      day: DAY,
      pushedMessageId: whatsNewMessageId('1.2.3'),
    })
    expect(delivery.allowed.value).toBeNull()
    expect(kinds()).toEqual([
      ['eligible', undefined],
      ['shown', undefined],
      ['dismissed', undefined],
    ])
  })

  it('stays hidden when another pushed message already used today', async () => {
    const { delivery, kinds } = setup('1.2.3', {
      day: DAY,
      pushedMessageId: 'cms:news',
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

    wanted.value = '1.2.3'
    await settle()

    expect(delivery.allowed.value).toBeNull()
    expect(kinds()).toEqual([
      ['eligible', undefined],
      ['collision', 'slot_held'],
    ])
    if (other.claimed) other.claim.release()
  })

  it('frees the slot when the popup stops being wanted before it shows', async () => {
    const { wanted, delivery, otherTabClaim, kinds } = setup('1.2.3')
    await settle()

    wanted.value = null
    await settle()

    expect(delivery.allowed.value).toBeNull()
    expect(kinds().at(-1)).toEqual(['suppressed', 'not_wanted'])
    expect((await otherTabClaim()).claimed).toBe(true)
  })

  it('records expired when a shown popup stops being wanted', async () => {
    const { wanted, delivery, kinds } = setup('1.2.3')
    await settle()
    delivery.confirmShown()

    wanted.value = null
    await settle()

    expect(kinds().at(-1)).toEqual(['expired', 'not_wanted'])
  })

  it('hides again when the popup never renders before the timeout', async () => {
    const { delivery, kinds } = setup('1.2.3')
    await settle()
    expect(delivery.allowed.value).toBe('1.2.3')

    await vi.advanceTimersByTimeAsync(5_000)
    await nextTick()

    expect(delivery.allowed.value).toBeNull()
    expect(kinds().at(-1)).toEqual(['deferred', 'render_timeout'])
    delivery.confirmShown()
    expect(kinds().at(-1)).toEqual(['deferred', 'render_timeout'])
  })

  it('cancels a late grant when the version stopped being wanted', async () => {
    const { wanted, delivery, kinds } = setup('1.2.3')
    wanted.value = null
    await settle()

    expect(delivery.allowed.value).toBeNull()
    expect(kinds().at(-1)).toEqual(['suppressed', 'not_wanted'])
  })

  it('releases the slot on stop', async () => {
    const { delivery, otherTabClaim, kinds } = setup('1.2.3')
    await settle()

    delivery.stop()
    await settle()

    expect(kinds().at(-1)).toEqual(['suppressed', 'stopped'])
    expect((await otherTabClaim()).claimed).toBe(true)
  })
})
