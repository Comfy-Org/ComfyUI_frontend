import { readonly, shallowRef, watch } from 'vue'
import type { Ref, WatchSource } from 'vue'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import { createUuidv4 } from '@/utils/uuid'

import type { MessageEnvelope } from './messageArbiter'
import { prepareMessageDelivery } from './messageDelivery'
import type { DeliveryResult } from './messageDelivery'
import { createAttemptTracker } from './messageLifecycle'
import type { AttemptTracker } from './messageLifecycle'
import { defaultSlotLocks, localDay } from './onboardingTourSlot'
import { createStorageBudgetStore } from './pushedSlot'
import type { BudgetStore, SlotLocks } from './pushedSlot'

type ReadyAttempt = Extract<DeliveryResult, { ready: true }>['attempt']

export interface WhatsNewDeliveryDeps {
  locks: SlotLocks
  store: BudgetStore
  tracker: AttemptTracker
  today: () => string
  now: () => number
}

interface WhatsNewRun {
  version: string
  attempt?: ReadyAttempt
  shown: boolean
  ended: boolean
}

export interface WhatsNewDelivery {
  /** The release version allowed to show, or null. */
  allowed: Readonly<Ref<string | null>>
  /** Call once the popup is on screen; hides it if the slot refuses. */
  confirmShown: () => void
  /** Call when the user closes the popup. */
  dismiss: () => void
  stop: () => void
}

/** Message ID the What's New popup uses in the slot and in lifecycle events. */
export function whatsNewMessageId(version: string): string {
  return `whats_new:${version}`
}

function whatsNewMessage(version: string): MessageEnvelope {
  return {
    id: whatsNewMessageId(version),
    version: 1,
    class: 'announcement',
    source: 'pushed',
    form: 'card',
    switchedOff: false,
    forUser: true
  }
}

/**
 * Lets the What's New popup show only while it holds the pushed slot.
 * A refused attempt (slot held in another tab, or today's budget spent)
 * keeps the popup hidden until the wanted version changes or the page reloads.
 */
export function gateWhatsNewDelivery(
  wanted: WatchSource<string | null>,
  deps: WhatsNewDeliveryDeps
): WhatsNewDelivery {
  const allowed = shallowRef<string | null>(null)
  let run: WhatsNewRun | null = null

  function hide(current: WhatsNewRun) {
    if (run === current) allowed.value = null
  }

  function end(current: WhatsNewRun, reason: string) {
    if (current.ended) return
    current.ended = true
    hide(current)
    if (current.shown) current.attempt?.finish(deps.now(), 'expired', reason)
    else current.attempt?.cancel(deps.now(), 'suppressed', reason)
  }

  function start(version: string) {
    const current: WhatsNewRun = { version, shown: false, ended: false }
    run = current
    const at = deps.now()
    void prepareMessageDelivery(deps.tracker, deps.locks, deps.store, {
      message: whatsNewMessage(version),
      at,
      day: deps.today(),
      budget: 'daily'
    }).then((result) => {
      if (!result.ready) return
      if (current.ended) {
        result.attempt.cancel(deps.now(), 'suppressed', 'not_wanted')
        return
      }
      current.attempt = result.attempt
      void result.attempt.released.then(() => {
        if (!current.shown) hide(current)
      })
      allowed.value = version
    })
  }

  const stopWanted = watch(
    wanted,
    (version) => {
      if (run && run.version !== version) {
        end(run, 'not_wanted')
        run = null
      }
      if (version && !run) start(version)
    },
    { immediate: true }
  )

  return {
    allowed: readonly(allowed),
    confirmShown() {
      const current = run
      if (!current?.attempt || current.shown || current.ended) return
      if (current.attempt.confirmShown(deps.now())) current.shown = true
      else {
        current.ended = true
        hide(current)
      }
    },
    dismiss() {
      const current = run
      if (!current?.attempt || current.ended) return
      current.ended = true
      hide(current)
      current.attempt.finish(deps.now(), 'dismissed')
    },
    stop() {
      stopWanted()
      if (run) end(run, 'stopped')
      run = null
    }
  }
}

/** Production wiring: real locks and shared budget; events are not sent yet. */
export function defaultWhatsNewDeliveryDeps(): WhatsNewDeliveryDeps {
  return {
    locks: defaultSlotLocks(),
    store: createStorageBudgetStore(safeLocalStorage),
    tracker: createAttemptTracker(
      { installId: 'local' },
      () => undefined,
      createUuidv4
    ),
    today: () => localDay(),
    now: () => Date.now()
  }
}
