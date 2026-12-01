/**
 * One pushed-message slot across every tab of this origin.
 *
 * A tab that wants to render a pushed message claims the slot first. The
 * claim is a Web Lock, so the browser releases it when the tab closes or
 * crashes. The day's push is spent only when the caller confirms the message
 * actually rendered, and the budget is re-read under the lock so two tabs
 * that both decided from a stale "nothing pushed today" cannot both spend it.
 */

const SLOT_LOCK_NAME = 'Comfy.Messaging.PushedSlot'
const DEFAULT_RENDER_TIMEOUT_MS = 5_000

type BudgetUse = 'none' | 'daily' | 'tester'

export interface DailyBudget {
  /** The caller's local day, for example `2026-12-01`. */
  day: string
  pushedMessageId?: string
  testerMessageId?: string
}

export interface BudgetStore {
  /** Null when no valid record exists; throws when storage cannot be read. */
  read: () => DailyBudget | null
  /** Throws when storage cannot be written. */
  write: (budget: DailyBudget) => void
}

interface SlotLock {
  name: string
}

export interface SlotLocks {
  request: <T>(
    name: string,
    options: { ifAvailable: true },
    callback: (lock: SlotLock | null) => Promise<T> | T
  ) => Promise<T>
}

export interface SlotRequest {
  messageId: string
  day: string
  budget: BudgetUse
  /** How long the claim waits for `confirmRender` before giving up. */
  renderTimeoutMs?: number
}

interface SlotClaim {
  /**
   * Spends the budget. Returns false if the claim already ended, was already
   * confirmed, or the budget could not be saved (then nothing changes and
   * the caller may retry or release).
   */
  confirmRender: () => boolean
  /** Frees the slot. Safe to call more than once. */
  release: () => void
  /** Resolves when the slot is freed, by `release` or the render timeout. */
  released: Promise<'released' | 'render_timeout'>
}

export type SlotResult =
  | { claimed: true; claim: SlotClaim }
  | {
      claimed: false
      reason: 'slot_held' | 'budget_used' | 'budget_unreadable'
    }

/** Reads today's budget; a record from another day counts as unspent. */
export function readBudget(store: BudgetStore, day: string): DailyBudget {
  const stored = store.read()
  return stored?.day === day ? stored : { day }
}

function budgetSpent(budget: DailyBudget, use: BudgetUse): boolean {
  if (use === 'daily') return budget.pushedMessageId !== undefined
  if (use === 'tester') return budget.testerMessageId !== undefined
  return false
}

function spend(
  budget: DailyBudget,
  use: BudgetUse,
  messageId: string
): DailyBudget {
  if (use === 'daily') return { ...budget, pushedMessageId: messageId }
  if (use === 'tester') return { ...budget, testerMessageId: messageId }
  return budget
}

function budgetBlock(
  store: BudgetStore,
  request: SlotRequest
): 'budget_used' | 'budget_unreadable' | null {
  if (request.budget === 'none') return null
  try {
    return budgetSpent(readBudget(store, request.day), request.budget)
      ? 'budget_used'
      : null
  } catch {
    return 'budget_unreadable'
  }
}

/**
 * Tries to take the slot without waiting. A held slot or a budget already
 * spent today returns the reason; the caller defers the message. A budget
 * that cannot be read refuses budget-using claims rather than risk a second
 * push.
 */
export function claimPushedSlot(
  locks: SlotLocks,
  store: BudgetStore,
  request: SlotRequest
): Promise<SlotResult> {
  const timeoutMs = request.renderTimeoutMs ?? DEFAULT_RENDER_TIMEOUT_MS
  return new Promise<SlotResult>((resolveResult, rejectResult) => {
    locks
      .request(SLOT_LOCK_NAME, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolveResult({ claimed: false, reason: 'slot_held' })
          return
        }
        const blocked = budgetBlock(store, request)
        if (blocked) {
          resolveResult({ claimed: false, reason: blocked })
          return
        }
        return holdSlot(store, request, timeoutMs, (claim) =>
          resolveResult({ claimed: true, claim })
        )
      })
      .catch(rejectResult)
  })
}

function holdSlot(
  store: BudgetStore,
  request: SlotRequest,
  timeoutMs: number,
  onClaim: (claim: SlotClaim) => void
): Promise<'released' | 'render_timeout'> {
  let rendered = false
  let ended = false
  let endWith: (how: 'released' | 'render_timeout') => void = () => {}
  const released = new Promise<'released' | 'render_timeout'>((resolve) => {
    endWith = (how) => {
      if (ended) return
      ended = true
      clearTimeout(timer)
      resolve(how)
    }
  })
  const timer = setTimeout(() => {
    if (!rendered) endWith('render_timeout')
  }, timeoutMs)

  onClaim({
    confirmRender: () => {
      if (ended || rendered) return false
      if (!saveSpend(store, request)) return false
      rendered = true
      clearTimeout(timer)
      return true
    },
    release: () => endWith('released'),
    released
  })
  return released
}

function saveSpend(store: BudgetStore, request: SlotRequest): boolean {
  if (request.budget === 'none') return true
  try {
    const budget = readBudget(store, request.day)
    store.write(spend(budget, request.budget, request.messageId))
    return true
  } catch {
    return false
  }
}

/** Holds the slot for one tab only, where Web Locks are unavailable. */
export function createTabLocalLocks(): SlotLocks {
  const held = new Set<string>()
  return {
    async request(name, _options, callback) {
      if (held.has(name)) return callback(null)
      held.add(name)
      try {
        return await callback({ name })
      } finally {
        held.delete(name)
      }
    }
  }
}

/** Budget record shared by all tabs through one storage key. */
export function createStorageBudgetStore(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  key = 'Comfy.Messaging.DailyBudget'
): BudgetStore {
  return {
    read() {
      const raw = storage.getItem(key)
      if (!raw) return null
      try {
        const parsed: unknown = JSON.parse(raw)
        return isDailyBudget(parsed) ? parsed : null
      } catch {
        return null
      }
    },
    write(budget) {
      storage.setItem(key, JSON.stringify(budget))
    }
  }
}

function isDailyBudget(value: unknown): value is DailyBudget {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  const optionalString = (v: unknown) =>
    v === undefined || typeof v === 'string'
  return (
    typeof record.day === 'string' &&
    optionalString(record.pushedMessageId) &&
    optionalString(record.testerMessageId)
  )
}
