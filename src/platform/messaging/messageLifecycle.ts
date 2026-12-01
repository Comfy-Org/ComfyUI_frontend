import type { MessageEnvelope, MessageExposure } from './messageArbiter'

/**
 * Lifecycle events come from the arbiter path, never from a vendor's
 * eligibility callback. One attempt is one try to show one message version:
 * it starts when the decision is made and ends with exactly one final
 * outcome.
 */
type LifecycleKind =
  | 'eligible'
  | 'shown'
  | 'deferred'
  | 'suppressed'
  | 'collision'
  | 'dismissed'
  | 'actioned'
  | 'completed'
  | 'expired'
  | 'displaced'

/** Final outcomes that need the message to have rendered first. */
const AFTER_SHOWN: ReadonlySet<LifecycleKind> = new Set([
  'dismissed',
  'actioned',
  'completed',
  'expired',
  'displaced'
])

/**
 * Whether a step may follow the attempt's state. `shown` comes once; every
 * other step is final, and render outcomes need `shown` while `deferred`,
 * `suppressed` and `collision` need its absence.
 */
function stepAllowed(shown: boolean, kind: LifecycleKind): boolean {
  if (kind === 'shown') return !shown
  return AFTER_SHOWN.has(kind) === shown
}

export interface MessageIdentity {
  installId: string
  /** Set after sign-in; events then carry both IDs. */
  accountId?: string
}

export interface LifecycleEvent {
  eventId: string
  attemptId: string
  messageId: string
  version: number
  kind: LifecycleKind
  at: number
  /** Machine reason from the arbiter or the slot, when there is one. */
  reason?: string
  installId: string
  accountId?: string
}

interface Attempt {
  message: Pick<MessageEnvelope, 'id' | 'version'>
  shown: boolean
}

export interface AttemptTracker {
  /** Starts an attempt and emits `eligible`. */
  begin: (
    message: Pick<MessageEnvelope, 'id' | 'version'>,
    at: number
  ) => LifecycleEvent
  /**
   * Records one step. Returns null, and emits nothing, for an unknown
   * attempt, a second final outcome, a second `shown`, or a step out of
   * order.
   */
  record: (
    attemptId: string,
    kind: Exclude<LifecycleKind, 'eligible'>,
    at: number,
    reason?: string
  ) => LifecycleEvent | null
  setIdentity: (identity: MessageIdentity) => void
}

export function createAttemptTracker(
  identity: MessageIdentity,
  emit: (event: LifecycleEvent) => void,
  newId: () => string = () => crypto.randomUUID()
): AttemptTracker {
  let who = identity
  const attempts = new Map<string, Attempt>()

  function event(
    attemptId: string,
    attempt: Attempt,
    kind: LifecycleKind,
    at: number,
    reason?: string
  ): LifecycleEvent {
    const out: LifecycleEvent = {
      eventId: newId(),
      attemptId,
      messageId: attempt.message.id,
      version: attempt.message.version,
      kind,
      at,
      installId: who.installId,
      ...(who.accountId ? { accountId: who.accountId } : {}),
      ...(reason ? { reason } : {})
    }
    emit(out)
    return out
  }

  return {
    begin(message, at) {
      const attemptId = newId()
      const attempt: Attempt = {
        message: { id: message.id, version: message.version },
        shown: false
      }
      attempts.set(attemptId, attempt)
      return event(attemptId, attempt, 'eligible', at)
    },
    record(attemptId, kind, at, reason) {
      const attempt = attempts.get(attemptId)
      if (!attempt || !stepAllowed(attempt.shown, kind)) return null
      if (kind === 'shown') attempt.shown = true
      else attempts.delete(attemptId)
      return event(attemptId, attempt, kind, at, reason)
    },
    setIdentity(next) {
      who = next
    }
  }
}

/**
 * Applies one event to the message's exposure. `shown` counts a showing;
 * dismissed, actioned and completed make it done, except that a dismissed
 * critical message only closes for this session. `displaced`, `expired`,
 * `collision`, `deferred` and `suppressed` never count toward done.
 */
export function applyLifecycleEvent(
  exposure: MessageExposure | undefined,
  event: Pick<LifecycleEvent, 'kind'>,
  messageClass: MessageEnvelope['class']
): MessageExposure {
  const current = exposure ?? { done: false, showings: 0 }
  switch (event.kind) {
    case 'shown':
      return { ...current, showings: current.showings + 1 }
    case 'dismissed':
      return messageClass === 'critical'
        ? { ...current, closedThisSession: true }
        : { ...current, done: true }
    case 'actioned':
    case 'completed':
      return { ...current, done: true }
    default:
      return current
  }
}
