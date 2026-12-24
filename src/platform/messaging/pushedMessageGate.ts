import { createUuidv4 } from '@comfyorg/graph-model/uuid'
import { safeLocalStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import { useTelemetry } from '@comfyorg/telemetry'
import { readonly, shallowRef, watch } from 'vue'
import type { Ref, WatchSource } from 'vue'

import { lifecycleTelemetrySink } from './lifecycleTelemetry'
import type { MessageEnvelope } from './messageArbiter'
import { prepareMessageDelivery } from './messageDelivery'
import type { DeliveryRequest, DeliveryResult } from './messageDelivery'
import { createAttemptTracker } from './messageLifecycle'
import type { AttemptTracker } from './messageLifecycle'
import { defaultSlotLocks, localDay } from './onboardingTourSlot'
import { createStorageBudgetStore } from './pushedSlot'
import type { BudgetStore, SlotLocks } from './pushedSlot'

type ReadyAttempt = Extract<DeliveryResult, { ready: true }>['attempt']

export interface PushedMessageDeps {
  locks: SlotLocks
  store: BudgetStore
  tracker: AttemptTracker
  today: () => string
  now: () => number
}

interface PushedRun {
  key: string
  attempt?: ReadyAttempt
  shown: boolean
  ended: boolean
}

export interface PushedMessageGate {
  /** The wanted key allowed to show, or null. */
  allowed: Readonly<Ref<string | null>>
  /** Call once the message is on screen; hides it if the slot refuses. */
  confirmShown: () => void
  /** Call when the user closes the message. */
  dismiss: () => void
  stop: () => void
}

interface PushedMessageOptions {
  message: (key: string) => MessageEnvelope
  budget: DeliveryRequest['budget']
}

/** Allows the wanted key only while its pushed message holds the slot. */
export function gatePushedMessage(
  wanted: WatchSource<string | null>,
  options: PushedMessageOptions,
  deps: PushedMessageDeps,
): PushedMessageGate {
  const allowed = shallowRef<string | null>(null)
  let run: PushedRun | null = null

  function hide(current: PushedRun) {
    if (run === current) allowed.value = null
  }

  function end(current: PushedRun, reason: string) {
    if (current.ended) return
    current.ended = true
    hide(current)
    if (current.shown) current.attempt?.finish(deps.now(), 'expired', reason)
    else current.attempt?.cancel(deps.now(), 'suppressed', reason)
  }

  function start(key: string) {
    const current: PushedRun = { key, shown: false, ended: false }
    run = current
    const at = deps.now()
    void prepareMessageDelivery(deps.tracker, deps.locks, deps.store, {
      message: options.message(key),
      at,
      day: deps.today(),
      budget: options.budget,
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
      allowed.value = key
    })
  }

  const stopWanted = watch(
    wanted,
    (key) => {
      if (run && run.key !== key) {
        end(run, 'not_wanted')
        run = null
      }
      if (key && !run) start(key)
    },
    { immediate: true },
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
    },
  }
}

/** Production wiring: real locks, shared budget, lifecycle steps to telemetry. */
export function defaultPushedMessageDeps(): PushedMessageDeps {
  return {
    locks: defaultSlotLocks(),
    store: createStorageBudgetStore(safeLocalStorage),
    tracker: createAttemptTracker(
      { installId: 'local' },
      lifecycleTelemetrySink(() => {
        const telemetry = useTelemetry()
        return telemetry
          ? (metadata) => telemetry.trackMessageLifecycleRecorded(metadata)
          : undefined
      }),
      createUuidv4,
    ),
    today: () => localDay(),
    now: () => Date.now(),
  }
}
