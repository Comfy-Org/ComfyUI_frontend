import { reportError } from '@comfyorg/telemetry/reportError'

import { dateKey } from '@/utils/dateTimeUtil'

import { usesBudget } from './messageArbiter'
import type { MessageEnvelope } from './messageArbiter'
import type {
  AfterShownKind,
  AttemptTracker,
  BeforeShownKind,
  LifecycleEvent,
  LifecycleResult,
} from './messageLifecycle'
import { claimPushedSlot } from './pushedSlot'
import type {
  BudgetStore,
  SlotClaim,
  SlotLocks,
  SlotRequest,
  SlotResult,
} from './pushedSlot'

type DeliveryRefusal =
  | Extract<SlotResult, { claimed: false }>['reason']
  | 'slot_error'
  | 'lifecycle_error'

export interface DeliveryRequest {
  message: MessageEnvelope
  at: number
  day: string
  budget: SlotRequest['budget']
  renderTimeoutMs?: number
}

interface DeliveryAttempt {
  attemptId: string
  released: SlotClaim['released']
  confirmShown: (at: number) => boolean
  cancel: (
    at: number,
    kind: BeforeShownKind,
    reason?: string,
  ) => LifecycleEvent | null
  finish: (
    at: number,
    kind: AfterShownKind,
    reason?: string,
  ) => LifecycleEvent | null
}

export type DeliveryResult =
  | { ready: true; attempt: DeliveryAttempt }
  | {
      ready: false
      reason: DeliveryRefusal
      event: LifecycleEvent | null
    }

function reportLifecycleResult(
  result: LifecycleResult | null,
  errorType = 'error_recording_message_delivery_outcome',
): LifecycleEvent | null {
  if (result && 'cause' in result) {
    reportError(result.cause, { surface: 'platform', errorType })
    return null
  }
  return result
}

function createDeliveryAttempt(
  tracker: AttemptTracker,
  attemptId: string,
  slot?: SlotClaim,
): DeliveryAttempt {
  let phase: 'ready' | 'shown' | 'ended' = 'ready'

  if (slot) {
    void slot.released.then((how) => {
      if (how !== 'render_timeout' || phase !== 'ready') return
      phase = 'ended'
      reportLifecycleResult(
        tracker.record(attemptId, 'deferred', Date.now(), 'render_timeout'),
        'error_recording_message_delivery_timeout_outcome',
      )
    })
  }

  function confirmShown(at: number): boolean {
    if (phase !== 'ready') return false
    if (!tracker.canRecord(attemptId, 'shown')) {
      phase = 'ended'
      slot?.release()
      return false
    }
    const confirmation = slot?.confirmRender(dateKey(at)) ?? 'confirmed'
    if (confirmation === 'budget_used') {
      cancel(at, 'deferred', confirmation)
      return false
    }
    if (confirmation === 'refused') return false
    phase = 'shown'
    const result = tracker.record(attemptId, 'shown', at)
    if (!result || 'cause' in result) {
      phase = 'ended'
      slot?.release()
    }
    return reportLifecycleResult(result) !== null
  }

  function cancel(
    at: number,
    kind: BeforeShownKind,
    reason?: string,
  ): LifecycleEvent | null {
    if (phase !== 'ready') return null
    phase = 'ended'
    try {
      return reportLifecycleResult(tracker.record(attemptId, kind, at, reason))
    } finally {
      slot?.release()
    }
  }

  function finish(
    at: number,
    kind: AfterShownKind,
    reason?: string,
  ): LifecycleEvent | null {
    if (phase !== 'shown') return null
    phase = 'ended'
    try {
      return reportLifecycleResult(tracker.record(attemptId, kind, at, reason))
    } finally {
      slot?.release()
    }
  }

  return {
    attemptId,
    released: slot?.released ?? Promise.resolve('released'),
    confirmShown,
    cancel,
    finish,
  }
}

function deliveryBudget(request: DeliveryRequest): SlotRequest['budget'] {
  if (!usesBudget(request.message)) return 'none'
  if (request.budget === 'tester' && request.message.testerFeedback) {
    return 'tester'
  }
  return 'daily'
}

function failedSlotEvent(
  tracker: AttemptTracker,
  attemptId: string,
  at: number,
  reason: DeliveryRefusal,
): LifecycleEvent | null {
  const kind = reason === 'slot_held' ? 'collision' : 'deferred'
  return reportLifecycleResult(tracker.record(attemptId, kind, at, reason))
}

export async function prepareMessageDelivery(
  tracker: AttemptTracker,
  locks: SlotLocks,
  store: BudgetStore,
  request: DeliveryRequest,
): Promise<DeliveryResult> {
  const eligible = reportLifecycleResult(
    tracker.begin(request.message, request.at),
    'error_recording_message_delivery_eligibility',
  )
  if (!eligible) return { ready: false, reason: 'lifecycle_error', event: null }
  if (request.message.source !== 'pushed') {
    return {
      ready: true,
      attempt: createDeliveryAttempt(tracker, eligible.attemptId),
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
        : { renderTimeoutMs: request.renderTimeoutMs }),
    })
  } catch (error) {
    reportError(error, {
      surface: 'platform',
      errorType: 'error_claiming_message_delivery_slot',
    })
    const reason = 'slot_error'
    return {
      ready: false,
      reason,
      event: failedSlotEvent(tracker, eligible.attemptId, request.at, reason),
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
        slot.reason,
      ),
    }
  }

  return {
    ready: true,
    attempt: createDeliveryAttempt(tracker, eligible.attemptId, slot.claim),
  }
}
