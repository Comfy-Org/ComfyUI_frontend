import type { MessageEnvelope, MessageExposure } from './messageArbiter'

const BEFORE_SHOWN_KINDS = ['collision', 'deferred', 'suppressed'] as const

const AFTER_SHOWN_KINDS = [
  'dismissed',
  'actioned',
  'completed',
  'expired',
  'displaced'
] as const

export type BeforeShownKind = (typeof BEFORE_SHOWN_KINDS)[number]

export type AfterShownKind = (typeof AFTER_SHOWN_KINDS)[number]

type LifecycleKind = 'eligible' | 'shown' | BeforeShownKind | AfterShownKind

const AFTER_SHOWN: ReadonlySet<LifecycleKind> = new Set(AFTER_SHOWN_KINDS)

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
  /** Records one step; null for an unknown attempt or a step out of order. */
  record: (
    attemptId: string,
    kind: Exclude<LifecycleKind, 'eligible'>,
    at: number,
    reason?: string
  ) => LifecycleEvent | null
  canRecord: (
    attemptId: string,
    kind: Exclude<LifecycleKind, 'eligible'>
  ) => boolean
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
      try {
        return event(attemptId, attempt, 'eligible', at)
      } catch (error) {
        attempts.delete(attemptId)
        throw error
      }
    },
    record(attemptId, kind, at, reason) {
      const attempt = attempts.get(attemptId)
      if (!attempt || !stepAllowed(attempt.shown, kind)) return null
      if (kind !== 'shown') {
        attempts.delete(attemptId)
        return event(attemptId, attempt, kind, at, reason)
      }
      attempt.shown = true
      try {
        return event(attemptId, attempt, kind, at, reason)
      } catch (error) {
        attempts.delete(attemptId)
        throw error
      }
    },
    canRecord(attemptId, kind) {
      const attempt = attempts.get(attemptId)
      return attempt !== undefined && stepAllowed(attempt.shown, kind)
    },
    setIdentity(next) {
      who = next
    }
  }
}

/**
 * Applies one event to exposure. Only dismissed, actioned and completed count
 * toward done; a dismissed critical message closes for this session only.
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
