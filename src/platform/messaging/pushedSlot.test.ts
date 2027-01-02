import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  claimPushedSlot,
  createStorageBudgetStore,
  createTabLocalLocks,
  fallBackWhenLocksDenied,
  readBudget,
} from './pushedSlot'
import type { BudgetStore, DailyBudget, SlotLocks } from './pushedSlot'

const DAY = '2026-12-01'

/** One origin-wide lock manager shared by every "tab" in a test. */
function sharedLocks(): SlotLocks {
  return createTabLocalLocks()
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

async function claimed(promise: ReturnType<typeof claimPushedSlot>) {
  const result = await promise
  if (!result.claimed) throw new Error(`expected a claim, got ${result.reason}`)
  return result.claim
}

describe('claimPushedSlot', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('lets only one tab hold the slot', async () => {
    const locks = sharedLocks()
    const store = memoryStore()
    const tabA = await claimed(
      claimPushedSlot(locks, store, {
        messageId: 'whatsnew',
        day: DAY,
        budget: 'daily',
      }),
    )

    const tabB = await claimPushedSlot(locks, store, {
      messageId: 'nps',
      day: DAY,
      budget: 'daily',
    })
    expect(tabB).toEqual({ claimed: false, reason: 'slot_held' })

    tabA.release()
    await tabA.released
    const later = await claimPushedSlot(locks, store, {
      messageId: 'critical',
      day: DAY,
      budget: 'none',
    })
    expect(later.claimed).toBe(true)
  })

  it('spends the daily push only when the render is confirmed', async () => {
    const locks = sharedLocks()
    const store = memoryStore()
    const claim = await claimed(
      claimPushedSlot(locks, store, {
        messageId: 'whatsnew',
        day: DAY,
        budget: 'daily',
      }),
    )
    expect(readBudget(store, DAY).pushedMessageId).toBeUndefined()

    expect(claim.confirmRender()).toBe('confirmed')
    expect(readBudget(store, DAY)).toEqual({
      day: DAY,
      pushedMessageId: 'whatsnew',
    })
    expect(claim.confirmRender()).toBe('refused')
  })

  it('charges a render to its confirmation day', async () => {
    const store = memoryStore()
    const claim = await claimed(
      claimPushedSlot(sharedLocks(), store, {
        messageId: 'midnight-announcement',
        day: DAY,
        budget: 'daily',
      }),
    )

    expect(claim.confirmRender('2026-12-02')).toBe('confirmed')
    expect(store.read()).toEqual({
      day: '2026-12-02',
      pushedMessageId: 'midnight-announcement',
    })
  })

  it('refuses a confirmation day whose budget is already spent', async () => {
    const store = memoryStore({
      day: '2026-12-02',
      pushedMessageId: 'earlier-announcement',
    })
    const claim = await claimed(
      claimPushedSlot(sharedLocks(), store, {
        messageId: 'late-announcement',
        day: DAY,
        budget: 'daily',
      }),
    )

    expect(claim.confirmRender('2026-12-02')).toBe('budget_used')
    await expect(claim.released).resolves.toBe('released')
    expect(store.read()).toEqual({
      day: '2026-12-02',
      pushedMessageId: 'earlier-announcement',
    })
  })

  it('stops a second tab that decided from a stale budget', async () => {
    const locks = sharedLocks()
    const store = memoryStore()
    const first = await claimed(
      claimPushedSlot(locks, store, {
        messageId: 'whatsnew',
        day: DAY,
        budget: 'daily',
      }),
    )
    first.confirmRender()
    first.release()
    await first.released

    const second = await claimPushedSlot(locks, store, {
      messageId: 'nps',
      day: DAY,
      budget: 'daily',
    })
    expect(second).toEqual({ claimed: false, reason: 'budget_used' })
  })

  it('keeps the tester allowance separate from the daily push', async () => {
    const locks = sharedLocks()
    const store = memoryStore({ day: DAY, pushedMessageId: 'whatsnew' })
    const claim = await claimed(
      claimPushedSlot(locks, store, {
        messageId: 'nightly-survey',
        day: DAY,
        budget: 'tester',
      }),
    )
    claim.confirmRender()
    expect(readBudget(store, DAY)).toEqual({
      day: DAY,
      pushedMessageId: 'whatsnew',
      testerMessageId: 'nightly-survey',
    })
  })

  it('lets budget-exempt messages claim after the push is spent', async () => {
    const store = memoryStore({ day: DAY, pushedMessageId: 'whatsnew' })
    const result = await claimPushedSlot(sharedLocks(), store, {
      messageId: 'critical',
      day: DAY,
      budget: 'none',
    })
    expect(result.claimed).toBe(true)
  })

  it('treats a budget from another day as unspent', async () => {
    const store = memoryStore({ day: '2026-11-30', pushedMessageId: 'old' })
    const result = await claimPushedSlot(sharedLocks(), store, {
      messageId: 'whatsnew',
      day: DAY,
      budget: 'daily',
    })
    expect(result.claimed).toBe(true)
  })

  it('frees the slot without spending when the render never happens', async () => {
    const locks = sharedLocks()
    const store = memoryStore()
    const claim = await claimed(
      claimPushedSlot(locks, store, {
        messageId: 'whatsnew',
        day: DAY,
        budget: 'daily',
        renderTimeoutMs: 1_000,
      }),
    )

    await vi.advanceTimersByTimeAsync(1_000)
    await expect(claim.released).resolves.toBe('render_timeout')
    expect(claim.confirmRender()).toBe('refused')
    expect(readBudget(store, DAY).pushedMessageId).toBeUndefined()

    const next = await claimPushedSlot(locks, store, {
      messageId: 'nps',
      day: DAY,
      budget: 'daily',
    })
    expect(next.claimed).toBe(true)
  })

  it('bounds invalid and excessive render timeouts', async () => {
    const locks = sharedLocks()
    const invalid = await claimed(
      claimPushedSlot(locks, memoryStore(), {
        messageId: 'invalid-timeout',
        day: DAY,
        budget: 'daily',
        renderTimeoutMs: Number.NaN,
      }),
    )

    await vi.advanceTimersByTimeAsync(4_999)
    expect(
      await claimPushedSlot(locks, memoryStore(), {
        messageId: 'still-held',
        day: DAY,
        budget: 'daily',
      }),
    ).toEqual({ claimed: false, reason: 'slot_held' })
    await vi.advanceTimersByTimeAsync(1)
    await expect(invalid.released).resolves.toBe('render_timeout')

    const bounded = await claimed(
      claimPushedSlot(locks, memoryStore(), {
        messageId: 'bounded-timeout',
        day: DAY,
        budget: 'daily',
        renderTimeoutMs: Number.MAX_SAFE_INTEGER,
      }),
    )
    await vi.advanceTimersByTimeAsync(59_999)
    expect(
      await claimPushedSlot(locks, memoryStore(), {
        messageId: 'bounded-still-held',
        day: DAY,
        budget: 'daily',
      }),
    ).toEqual({ claimed: false, reason: 'slot_held' })
    await vi.advanceTimersByTimeAsync(1)
    await expect(bounded.released).resolves.toBe('render_timeout')
  })

  it('holds the slot while a rendered message stays open', async () => {
    const locks = sharedLocks()
    const store = memoryStore()
    const claim = await claimed(
      claimPushedSlot(locks, store, {
        messageId: 'whatsnew',
        day: DAY,
        budget: 'daily',
        renderTimeoutMs: 1_000,
      }),
    )
    claim.confirmRender()
    await vi.advanceTimersByTimeAsync(60_000)

    const other = await claimPushedSlot(locks, store, {
      messageId: 'critical',
      day: DAY,
      budget: 'none',
    })
    expect(other).toEqual({ claimed: false, reason: 'slot_held' })
  })
})

describe('claimPushedSlot with failing storage', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  const unreadable: BudgetStore = {
    read: () => {
      throw new Error('storage blocked')
    },
    write: () => {},
  }

  it('refuses a budget-using claim when the budget cannot be read', async () => {
    const result = await claimPushedSlot(sharedLocks(), unreadable, {
      messageId: 'whatsnew',
      day: DAY,
      budget: 'daily',
    })
    expect(result).toEqual({ claimed: false, reason: 'budget_unreadable' })
  })

  it('still lets a budget-exempt message claim and confirm', async () => {
    const claim = await claimed(
      claimPushedSlot(sharedLocks(), unreadable, {
        messageId: 'critical',
        day: DAY,
        budget: 'none',
      }),
    )
    expect(claim.confirmRender()).toBe('confirmed')
  })

  it('leaves the claim unconfirmed when the spend cannot be saved', async () => {
    let failWrite = true
    const store = memoryStore()
    const flaky: BudgetStore = {
      read: store.read,
      write: (budget) => {
        if (failWrite) throw new Error('quota')
        store.write(budget)
      },
    }
    const claim = await claimed(
      claimPushedSlot(sharedLocks(), flaky, {
        messageId: 'whatsnew',
        day: DAY,
        budget: 'daily',
      }),
    )
    expect(claim.confirmRender()).toBe('refused')
    expect(readBudget(store, DAY).pushedMessageId).toBeUndefined()

    failWrite = false
    expect(claim.confirmRender()).toBe('confirmed')
    expect(readBudget(store, DAY).pushedMessageId).toBe('whatsnew')
  })
})

describe('createStorageBudgetStore', () => {
  function fakeStorage(seed: Record<string, string> = {}) {
    const data = new Map(Object.entries(seed))
    return {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value)
      },
    }
  }

  it('round-trips the budget', () => {
    const store = createStorageBudgetStore(fakeStorage())
    store.write({ day: DAY, pushedMessageId: 'whatsnew' })
    expect(store.read()).toEqual({ day: DAY, pushedMessageId: 'whatsnew' })
  })

  it('throws when storage cannot be read', () => {
    const store = createStorageBudgetStore({
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {},
    })
    expect(() => store.read()).toThrow('blocked')
  })

  it('reports a failed write so the render is refused', async () => {
    const store = createStorageBudgetStore({
      getItem: () => null,
      setItem: () => 'quota-exceeded',
    })
    expect(store.write({ day: DAY, pushedMessageId: 'whatsnew' })).toBe(false)

    const result = await claimPushedSlot(createTabLocalLocks(), store, {
      messageId: 'whatsnew',
      day: DAY,
      budget: 'daily',
    })
    expect(result.claimed).toBe(true)
    if (result.claimed) {
      expect(result.claim.confirmRender()).toBe('refused')
      result.claim.release()
    }
  })

  it.for([
    ['not json', '{'],
    ['wrong shape', JSON.stringify({ day: 3 })],
    ['null', 'null'],
  ])('reads %s as no record', ([, raw]) => {
    const store = createStorageBudgetStore(
      fakeStorage({ 'Comfy.Messaging.DailyBudget': raw }),
    )
    expect(store.read()).toBeNull()
  })
})

describe('fallBackWhenLocksDenied', () => {
  function deniedLocks() {
    const request = vi.fn(() =>
      Promise.reject(
        new DOMException('The request was denied.', 'SecurityError'),
      ),
    )
    const locks: SlotLocks = { request: () => request() }
    return { locks, request }
  }

  it('claims the slot with a tab-only lock when the browser denies Web Locks', async () => {
    const { locks, request } = deniedLocks()
    const fallback = fallBackWhenLocksDenied(locks)

    const first = await claimed(
      claimPushedSlot(fallback, memoryStore(), {
        messageId: 'a',
        day: DAY,
        budget: 'none',
      }),
    )
    const second = await claimPushedSlot(fallback, memoryStore(), {
      messageId: 'b',
      day: DAY,
      budget: 'none',
    })

    expect(second).toEqual({ claimed: false, reason: 'slot_held' })
    first.release()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('keeps rejecting errors that are not a denial', async () => {
    const error = new Error('boom')
    const locks: SlotLocks = {
      request: () => Promise.reject(error),
    }

    await expect(
      claimPushedSlot(fallBackWhenLocksDenied(locks), memoryStore(), {
        messageId: 'a',
        day: DAY,
        budget: 'none',
      }),
    ).rejects.toBe(error)
  })

  it('does not re-run the callback when it throws a SecurityError under the lock', async () => {
    const inner = createTabLocalLocks()
    const fallback = fallBackWhenLocksDenied(inner)
    const denied = new DOMException('storage denied', 'SecurityError')
    const callback = vi.fn(() => {
      throw denied
    })

    await expect(
      fallback.request('x', { ifAvailable: true }, callback),
    ).rejects.toBe(denied)
    expect(callback).toHaveBeenCalledTimes(1)
  })

  it('shares one tab-only slot across independently wrapped lock managers', async () => {
    const first = fallBackWhenLocksDenied(deniedLocks().locks)
    const second = fallBackWhenLocksDenied(deniedLocks().locks)

    const held = await claimed(
      claimPushedSlot(first, memoryStore(), {
        messageId: 'a',
        day: DAY,
        budget: 'none',
      }),
    )
    const other = await claimPushedSlot(second, memoryStore(), {
      messageId: 'b',
      day: DAY,
      budget: 'none',
    })

    expect(other).toEqual({ claimed: false, reason: 'slot_held' })
    held.release()
  })
})
