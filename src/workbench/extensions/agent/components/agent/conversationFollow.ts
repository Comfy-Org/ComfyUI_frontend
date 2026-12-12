import type { InjectionKey } from 'vue'

export type ConversationFollowIntent =
  | { kind: 'latest' }
  | { kind: 'reading' }
  | { kind: 'paused'; traceIds: ReadonlySet<string> }

export type ConversationFollowEvent =
  | { type: 'trace_toggled'; traceId: string; open: boolean }
  | { type: 'trace_settled'; traceId: string; atBottom: boolean }
  | { type: 'user_input'; atBottom: boolean }
  | { type: 'scrolled'; atEnd: boolean }
  | { type: 'reset_to_latest' }

export const LATEST_INTENT: ConversationFollowIntent = { kind: 'latest' }
const READING_INTENT: ConversationFollowIntent = { kind: 'reading' }

function intentForPosition(atBottom: boolean): ConversationFollowIntent {
  return atBottom ? LATEST_INTENT : READING_INTENT
}

function toggleTrace(
  intent: ConversationFollowIntent,
  traceId: string,
  open: boolean
): ConversationFollowIntent {
  if (!open && intent.kind === 'latest') return intent
  if (intent.kind !== 'paused')
    return { kind: 'paused', traceIds: new Set([traceId]) }
  if (intent.traceIds.has(traceId)) return intent
  const traceIds = new Set(intent.traceIds)
  traceIds.add(traceId)
  return { kind: 'paused', traceIds }
}

function settlePausedTrace(
  intent: ConversationFollowIntent,
  traceId: string,
  atBottom: boolean
): ConversationFollowIntent {
  if (intent.kind !== 'paused' || !intent.traceIds.has(traceId)) return intent
  if (intent.traceIds.size === 1) return intentForPosition(atBottom)
  const traceIds = new Set(intent.traceIds)
  traceIds.delete(traceId)
  return { kind: 'paused', traceIds }
}

export function reduceConversationFollow(
  intent: ConversationFollowIntent,
  event: ConversationFollowEvent
): ConversationFollowIntent {
  switch (event.type) {
    case 'trace_toggled':
      return toggleTrace(intent, event.traceId, event.open)
    case 'trace_settled':
      return settlePausedTrace(intent, event.traceId, event.atBottom)
    case 'user_input':
      return intent.kind === 'paused'
        ? intentForPosition(event.atBottom)
        : intent
    case 'scrolled':
      return intent.kind === 'paused' ? intent : intentForPosition(event.atEnd)
    case 'reset_to_latest':
      return LATEST_INTENT
  }
}

interface ConversationFollow {
  traceToggled: (traceId: string, open: boolean) => void
  traceSettled: (traceId: string) => void
}

export const conversationFollowKey: InjectionKey<ConversationFollow> =
  Symbol('conversationFollow')
