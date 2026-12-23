const SLOT_LOCK_NAME = 'Comfy.Messaging.PushedSlot'
const DEFAULT_RENDER_TIMEOUT_MS = 5_000
const MAX_RENDER_TIMEOUT_MS = 60_000

type BudgetUse = 'none' | 'daily' | 'tester'

export interface DailyBudget {
  day: string
  pushedMessageId?: string
  testerMessageId?: string
}

export interface BudgetStore {
  read: () => DailyBudget | null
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
  renderTimeoutMs?: number
}

type RenderConfirmation = 'confirmed' | 'budget_used' | 'refused'

export interface SlotClaim {
  confirmRender: (day?: string) => RenderConfirmation
  release: () => void
  released: Promise<'released' | 'render_timeout'>
}

export type SlotResult =
  | { claimed: true; claim: SlotClaim }
  | {
      claimed: false
      reason: 'slot_held' | 'budget_used' | 'budget_unreadable'
    }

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

export function createStorageBudgetStore(
  storage: {
    getItem: (key: string) => string | null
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
