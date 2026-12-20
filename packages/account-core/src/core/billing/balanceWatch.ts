import type { CreditsReader } from './credits'

export const BALANCE_WATCH_RETRY_GAPS_MS = [
  0, 2_000, 5_000, 10_000, 20_000,
] as const

export const BALANCE_WATCH_LIFETIME_MS = 15 * 60_000

export const BALANCE_WATCH_MAX_SCHEDULED_RUNS = 5

export type BalanceWatchOutcome = 'reconciled' | 'expired' | 'stopped'

export interface BalanceWatchOptions {
  readonly credits: Pick<CreditsReader, 'read'>
  readonly baselineMicros?: number
}

export interface BalanceWatch {
  wake: () => void
  stop: () => void
  readonly outcome: Promise<BalanceWatchOutcome>
}

export function createBalanceWatch(options: BalanceWatchOptions): BalanceWatch {
  const { credits } = options
  let baselineMicros = options.baselineMicros
  let runs = 0
  let running = false
  let finished: BalanceWatchOutcome | undefined
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let resolveOutcome: (outcome: BalanceWatchOutcome) => void = () => {}
  const outcome = new Promise<BalanceWatchOutcome>((resolve) => {
    resolveOutcome = resolve
  })

  function finish(result: BalanceWatchOutcome) {
    if (finished !== undefined) return
    finished = result
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    resolveOutcome(result)
  }

  function wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        timers.delete(timer)
        resolve()
      }, ms)
      timers.add(timer)
    })
  }

  async function balanceRose(): Promise<boolean> {
    const read = await credits.read()
    if (read.status === 'error') return false
    const amountMicros = read.value.balance.amount_micros
    if (baselineMicros === undefined) {
      baselineMicros = amountMicros
      return false
    }
    return amountMicros > baselineMicros
  }

  const isFinished = () => finished !== undefined

  async function run() {
    running = true
    runs += 1
    const gaps =
      runs > BALANCE_WATCH_MAX_SCHEDULED_RUNS
        ? [0]
        : BALANCE_WATCH_RETRY_GAPS_MS
    for (const gap of gaps) {
      await wait(gap)
      if (isFinished()) return
      if (await balanceRose()) {
        finish('reconciled')
        return
      }
      if (isFinished()) return
    }
    running = false
  }

  timers.add(setTimeout(() => finish('expired'), BALANCE_WATCH_LIFETIME_MS))

  return {
    wake: () => {
      if (running || finished !== undefined) return
      void run()
    },
    stop: () => finish('stopped'),
    outcome,
  }
}
