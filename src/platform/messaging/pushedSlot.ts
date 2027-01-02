const SLOT_LOCK_NAME = 'Comfy.Messaging.PushedSlot'
const DEFAULT_RENDER_TIMEOUT_MS = 5_000
const MAX_RENDER_TIMEOUT_MS = 60_000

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
  /** Returns false, or throws, when storage cannot be written. */
  write: (budget: DailyBudget) => void | false
}

interface SlotLock {
  name: string
}

export interface SlotLocks {
  request: <T>(
    name: string,
    options: { ifAvailable: true },
    callback: (lock: SlotLock | null) => Promise<T> | T,
  ) => Promise<T>
}

export interface SlotRequest {
  messageId: string
  day: string
  budget: BudgetUse
  /** How long the claim waits for `confirmRender` before giving up. */
  renderTimeoutMs?: number
}

type RenderConfirmation = 'confirmed' | 'budget_used' | 'refused'

export interface SlotClaim {
  /**
   * Spends the budget on the render day. `budget_used` frees the slot;
   * `refused` means the claim ended, was confirmed, or could not be saved.
   */
  confirmRender: (day?: string) => RenderConfirmation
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
  messageId: string,
): DailyBudget {
  if (use === 'daily') return { ...budget, pushedMessageId: messageId }
  if (use === 'tester') return { ...budget, testerMessageId: messageId }
  return budget
}

function budgetBlock(
  store: BudgetStore,
  request: SlotRequest,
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

/** Tries to take the slot without waiting; otherwise returns why not. */
export function claimPushedSlot(
  locks: SlotLocks,
  store: BudgetStore,
  request: SlotRequest,
): Promise<SlotResult> {
  const timeoutMs = renderTimeout(request.renderTimeoutMs)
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
          resolveResult({ claimed: true, claim }),
        )
      })
      .catch(rejectResult)
  })
}

function renderTimeout(requested: number | undefined): number {
  if (requested === undefined) return DEFAULT_RENDER_TIMEOUT_MS
  if (!Number.isFinite(requested) || requested <= 0) {
    return DEFAULT_RENDER_TIMEOUT_MS
  }
  return Math.min(requested, MAX_RENDER_TIMEOUT_MS)
}

function holdSlot(
  store: BudgetStore,
  request: SlotRequest,
  timeoutMs: number,
  onClaim: (claim: SlotClaim) => void,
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
    confirmRender: (day = request.day) => {
      if (ended || rendered) return 'refused'
      const saved = saveSpend(store, request, day)
      if (saved === 'budget_used') endWith('released')
      if (saved !== 'confirmed') return saved
      rendered = true
      clearTimeout(timer)
      return saved
    },
    release: () => endWith('released'),
    released,
  })
  return released
}

function saveSpend(
  store: BudgetStore,
  request: SlotRequest,
  day: string,
): RenderConfirmation {
  if (request.budget === 'none') return 'confirmed'
  try {
    const budget = readBudget(store, day)
    if (budgetSpent(budget, request.budget)) return 'budget_used'
    if (store.write(spend(budget, request.budget, request.messageId)) === false)
      return 'refused'
    return 'confirmed'
  } catch {
    return 'refused'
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
    },
  }
}

/**
 * One tab-only lock manager per page, so every caller that falls back (or has
 * no Web Locks) contends for the same slot instead of holding its own.
 */
export const sharedTabLocalLocks: SlotLocks = createTabLocalLocks()

/**
 * Uses `locks`, but switches to a lock for this tab only once the browser
 * denies a request with `SecurityError` (some restricted contexts expose
 * `navigator.locks` and refuse every request). Errors thrown while the
 * lock is held are not treated as a denial.
 */
export function fallBackWhenLocksDenied(locks: SlotLocks): SlotLocks {
  const tabLocal = sharedTabLocalLocks
  let denied = false
  return {
    request(name, options, callback) {
      if (denied) return tabLocal.request(name, options, callback)
      let entered = false
      return Promise.resolve()
        .then(() =>
          locks.request(name, options, (lock) => {
            entered = true
            return callback(lock)
          }),
        )
        .catch((error: unknown) => {
          if (entered || !isSecurityError(error)) return Promise.reject(error)
          denied = true
          return tabLocal.request(name, options, callback)
        })
    },
  }
}

function isSecurityError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'SecurityError'
}

/** Budget record shared by all tabs through one storage key. */
export function createStorageBudgetStore(
  storage: {
    getItem: (key: string) => string | null
    /** May report a failed write by returning a result other than 'ok'. */
    setItem: (key: string, value: string) => unknown
  },
  key = 'Comfy.Messaging.DailyBudget',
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
      const result = storage.setItem(key, JSON.stringify(budget))
      if (typeof result === 'string' && result !== 'ok') return false
    },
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
