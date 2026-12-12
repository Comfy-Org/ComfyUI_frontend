import type { InjectionKey } from 'vue'

export type FollowIntent =
  | { kind: 'latest' }
  | { kind: 'reading' }
  | { kind: 'paused'; traceIds: ReadonlySet<string> }

export type FollowEvent =
  | { type: 'trace_toggled'; traceId: string; open: boolean }
  | { type: 'trace_settled'; traceId: string; atBottom: boolean }
  | { type: 'user_input'; atBottom: boolean }
  | { type: 'scrolled'; atBottom: boolean }
  | { type: 'reset_to_latest' }

const LATEST_INTENT: FollowIntent = { kind: 'latest' }
const READING_INTENT: FollowIntent = { kind: 'reading' }

export const INITIAL_FOLLOW_INTENT: FollowIntent = LATEST_INTENT

function intentForPosition(atBottom: boolean): FollowIntent {
  return atBottom ? LATEST_INTENT : READING_INTENT
}

function toggleTrace(
  intent: FollowIntent,
  traceId: string,
  open: boolean
): FollowIntent {
  if (!open && intent.kind === 'latest') return intent
  if (intent.kind !== 'paused')
    return { kind: 'paused', traceIds: new Set([traceId]) }
  if (intent.traceIds.has(traceId)) return intent
  const traceIds = new Set(intent.traceIds)
  traceIds.add(traceId)
  return { kind: 'paused', traceIds }
}

function settleTrace(
  intent: FollowIntent,
  traceId: string,
  atBottom: boolean
): FollowIntent {
  if (intent.kind !== 'paused' || !intent.traceIds.has(traceId)) return intent
  if (intent.traceIds.size === 1) return intentForPosition(atBottom)
  const traceIds = new Set(intent.traceIds)
  traceIds.delete(traceId)
  return { kind: 'paused', traceIds }
}

export function nextFollowIntent(
  intent: FollowIntent,
  event: FollowEvent
): FollowIntent {
  switch (event.type) {
    case 'trace_toggled':
      return toggleTrace(intent, event.traceId, event.open)
    case 'trace_settled':
      return settleTrace(intent, event.traceId, event.atBottom)
    case 'user_input':
      return intent.kind === 'paused'
        ? intentForPosition(event.atBottom)
        : intent
    case 'scrolled':
      return intent.kind === 'paused'
        ? intent
        : intentForPosition(event.atBottom)
    case 'reset_to_latest':
      return LATEST_INTENT
  }
}

interface ConversationFollow {
  traceToggled: (traceId: string, open: boolean) => void
  settleTrace: (traceId: string) => void
}

export const conversationFollowKey: InjectionKey<ConversationFollow> =
  Symbol('conversationFollow')
