import { watch } from 'vue'
import type { WatchSource } from 'vue'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import { reportError } from '@comfyorg/telemetry/reportError'

import type { AttemptTracker } from './messageLifecycle'
import {
  claimPushedSlot,
  createStorageBudgetStore,
  createTabLocalLocks
} from './pushedSlot'
import type { BudgetStore, SlotLocks, SlotResult } from './pushedSlot'

/** A tour can wait up to 8 s for its first target, so allow more than that. */
const TOUR_RENDER_TIMEOUT_MS = 10_000

interface TourEndingLike {
  tour: string
  outcome: 'completed' | 'skipped'
  skipReason?: string
}

export interface TourSlotSource {
  activeTour: WatchSource<string | null>
  stepSettled: WatchSource<boolean>
  lastEnding: WatchSource<TourEndingLike | null>
}

export interface TourSlotDeps {
  locks: SlotLocks
  store: BudgetStore
  /** The caller's local day, for example `2026-12-01`. */
  today: () => string
  now: () => number
  tracker?: AttemptTracker
}

interface TourRun {
  tour: string
  attemptId?: string
  shown: boolean
  ended: boolean
  /** This run's own ending, kept even if a next run clears `lastEnding`. */
  ending?: TourEndingLike
  claim?: Extract<SlotResult, { claimed: true }>['claim']
}

/** Message ID a tour uses in the slot and in lifecycle events. */
export function tourMessageId(tour: string): string {
  return `onboarding:${tour}`
}

/**
 * Makes a running tour hold the pushed slot so no other tab shows a pushed
 * message over it. A tour never waits for the slot and spends no budget.
 * Returns a stop function.
 */
export function holdPushedSlotDuringTours(
  source: TourSlotSource,
  deps: TourSlotDeps
): () => void {
  let run: TourRun | null = null

  function start(tour: string) {
    const current: TourRun = { tour, shown: false, ended: false }
    run = current
    const messageId = tourMessageId(tour)
    current.attemptId = deps.tracker?.begin(
      { id: messageId, version: 1 },
      deps.now()
    ).attemptId
    void claimPushedSlot(deps.locks, deps.store, {
      messageId,
      day: deps.today(),
      budget: 'none',
      renderTimeoutMs: TOUR_RENDER_TIMEOUT_MS
    })
      .then((result) => {
        if (!result.claimed) return
        if (current.ended) {
          result.claim.release()
          return
        }
        current.claim = result.claim
        if (current.shown) result.claim.confirmRender()
      })
      .catch((error: unknown) => {
        reportError(error, {
          surface: 'platform',
          errorType: 'onboarding_tour_slot_claim_failed',
          level: 'warning'
        })
      })
  }

  function record(
    current: TourRun,
    kind: Parameters<AttemptTracker['record']>[1],
    reason?: string
  ) {
    if (current.attemptId)
      deps.tracker?.record(current.attemptId, kind, deps.now(), reason)
  }

  function end(current: TourRun, cause: 'tour_changed' | 'stopped') {
    current.ended = true
    current.claim?.release()
    const own = current.ending
    if (!current.shown) {
      record(
        current,
        'suppressed',
        own?.skipReason ?? (cause === 'stopped' ? 'stopped' : 'not_started')
      )
    } else if (!own) {
      if (cause === 'stopped') record(current, 'expired', 'stopped')
      else record(current, 'displaced', 'next_tour')
    } else if (own.outcome === 'completed') {
      record(current, 'completed')
    } else if (own.skipReason === undefined || own.skipReason === 'user') {
      record(current, 'dismissed')
    } else {
      record(current, 'expired', own.skipReason)
    }
  }

  const stopEnding = watch(
    source.lastEnding,
    (next) => {
      if (next && run && !run.ended && next.tour === run.tour) run.ending = next
    },
    { flush: 'sync' }
  )

  const stopTour = watch(
    source.activeTour,
    (tour) => {
      if (run && run.tour !== tour) {
        end(run, 'tour_changed')
        run = null
      }
      if (tour && !run) start(tour)
    },
    { immediate: true }
  )

  const stopShown = watch(
    source.stepSettled,
    (settled) => {
      if (!settled || !run || run.shown) return
      run.shown = true
      run.claim?.confirmRender()
      record(run, 'shown')
    },
    { immediate: true }
  )

  return () => {
    stopEnding()
    stopTour()
    stopShown()
    if (run) end(run, 'stopped')
    run = null
  }
}

/** Web Locks where the browser has them, else a lock for this tab only. */
function defaultSlotLocks(): SlotLocks {
  if (!('locks' in navigator)) return createTabLocalLocks()
  return navigator.locks
}

/** Local calendar day as `YYYY-MM-DD`. */
export function localDay(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Production wiring: real locks, shared storage budget, no event sink yet. */
export function defaultTourSlotDeps(): TourSlotDeps {
  return {
    locks: defaultSlotLocks(),
    store: createStorageBudgetStore(safeLocalStorage),
    today: () => localDay(),
    now: () => Date.now()
  }
}
