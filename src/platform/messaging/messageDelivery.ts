import type { MessageEnvelope } from './messageArbiter'
import type { AttemptTracker, LifecycleEvent } from './messageLifecycle'
import { claimPushedSlot } from './pushedSlot'
import { reportError } from '@comfyorg/telemetry/reportError'
import type {
  BudgetStore,
  RenderConfirmation,
  SlotLocks,
  SlotRequest,
  SlotResult
} from './pushedSlot'

type BeforeShownKind = 'collision' | 'deferred' | 'suppressed'

type AfterShownKind =
  | 'dismissed'
  | 'actioned'
  | 'completed'
  | 'expired'
  | 'displaced'

export interface DeliveryRequest {
  message: MessageEnvelope
  at: number
  day: string
  budget: SlotRequest['budget']
  renderTimeoutMs?: number
}

interface DeliveryAttempt {
  attemptId: string
  released: Promise<'released' | 'render_timeout'>
  confirmShown: (at: number) => boolean
  cancel: (
    at: number,
    kind: BeforeShownKind,
    reason?: string
  ) => LifecycleEvent | null
  finish: (
    at: number,
    kind: AfterShownKind,
    reason?: string
  ) => LifecycleEvent | null
}

export type DeliveryResult =
  | { ready: true; attempt: DeliveryAttempt }
  | {
      ready: false
      reason: 'slot_held' | 'budget_used' | 'budget_unreadable' | 'slot_error'
      event: LifecycleEvent | null
    }

interface HeldSlot {
  confirmRender: (day: string) => RenderConfirmation
  release: () => void
  released: Promise<'released' | 'render_timeout'>
}

function createDeliveryAttempt(
  tracker: AttemptTracker,
  attemptId: string,
  slot?: HeldSlot
): DeliveryAttempt {
  let phase: 'ready' | 'shown' | 'ended' = 'ready'

  if (slot) {
    void slot.released.then((how) => {
      if (how !== 'render_timeout' || phase !== 'ready') return
      phase = 'ended'
      try {
        tracker.record(attemptId, 'deferred', Date.now(), 'render_timeout')
      } catch (error) {
        reportError(error, {
          surface: 'platform',
          errorType: 'message_delivery_timeout_outcome_failed'
        })
      }
    })
  }

  function confirmShown(at: number): boolean {
    if (phase !== 'ready') return false
    if (!tracker.canRecord(attemptId, 'shown')) {
      phase = 'ended'
      slot?.release()
      return false
    }
    const confirmation = slot?.confirmRender(localDay(at)) ?? 'confirmed'
    if (confirmation === 'budget_used') {
      cancel(at, 'deferred', confirmation)
      return false
    }
    if (confirmation === 'refused') return false
    let event: LifecycleEvent | null = null
    try {
      event = tracker.record(attemptId, 'shown', at)
    } finally {
      if (!event) {
        phase = 'ended'
        slot?.release()
      }
    }
    if (!event) return false
    phase = 'shown'
    return true
  }

  function cancel(
    at: number,
    kind: BeforeShownKind,
    reason?: string
  ): LifecycleEvent | null {
    if (phase !== 'ready') return null
    try {
      return tracker.record(attemptId, kind, at, reason)
    } finally {
      phase = 'ended'
      slot?.release()
    }
  }

  function finish(
    at: number,
    kind: AfterShownKind,
    reason?: string
  ): LifecycleEvent | null {
    if (phase !== 'shown') return null
    try {
      return tracker.record(attemptId, kind, at, reason)
    } finally {
      phase = 'ended'
      slot?.release()
    }
  }

  return {
    attemptId,
    released: slot?.released ?? Promise.resolve('released'),
    confirmShown,
    cancel,
    finish
  }
}

function localDay(at: number): string {
  const date = new Date(at)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function deliveryBudget(request: DeliveryRequest): SlotRequest['budget'] {
  if (
    request.message.class === 'critical' ||
    request.message.class === 'onboarding' ||
    request.message.class === 'recommended_update'
  ) {
    return 'none'
  }
  if (request.budget === 'tester' && request.message.testerFeedback) {
    return 'tester'
  }
  return 'daily'
}

function failedSlotEvent(
  tracker: AttemptTracker,
  attemptId: string,
  at: number,
  reason: Exclude<DeliveryResult, { ready: true }>['reason']
): LifecycleEvent | null {
  const kind = reason === 'slot_held' ? 'collision' : 'deferred'
  return tracker.record(attemptId, kind, at, reason)
}

export async function prepareMessageDelivery(
  tracker: AttemptTracker,
  locks: SlotLocks,
  store: BudgetStore,
  request: DeliveryRequest
): Promise<DeliveryResult> {
  const eligible = tracker.begin(request.message, request.at)
  if (request.message.source !== 'pushed') {
    return {
      ready: true,
      attempt: createDeliveryAttempt(tracker, eligible.attemptId)
    }
  }

  let slot: SlotResult
  try {
    slot = await claimPushedSlot(locks, store, {
      messageId: request.message.id,
      day: request.day,
      budget: deliveryBudget(request),
      ...(request.renderTimeoutMs === undefined
        ? {}
        : { renderTimeoutMs: request.renderTimeoutMs })
    })
  } catch (error) {
    reportError(error, {
      surface: 'platform',
      errorType: 'message_delivery_slot_claim_failed'
    })
    const reason = 'slot_error'
    return {
      ready: false,
      reason,
      event: failedSlotEvent(tracker, eligible.attemptId, request.at, reason)
    }
  }

  if (!slot.claimed) {
    return {
      ready: false,
      reason: slot.reason,
      event: failedSlotEvent(
        tracker,
        eligible.attemptId,
        request.at,
        slot.reason
      )
    }
  }

  return {
    ready: true,
    attempt: createDeliveryAttempt(tracker, eligible.attemptId, slot.claim)
  }
}
