import type { InjectionKey } from 'vue'

export type FollowIntent =
  | { kind: 'latest' }
  | { kind: 'reading' }
  | { kind: 'paused'; traceId: string }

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

export function nextFollowIntent(
  intent: FollowIntent,
  event: FollowEvent
): FollowIntent {
  switch (event.type) {
    case 'trace_toggled':
      if (!event.open && intent.kind === 'latest') return intent
      if (intent.kind === 'paused' && intent.traceId === event.traceId)
        return intent
      return { kind: 'paused', traceId: event.traceId }
    case 'trace_settled':
      if (intent.kind !== 'paused' || intent.traceId !== event.traceId)
        return intent
      return intentForPosition(event.atBottom)
    case 'user_input':
      if (intent.kind !== 'paused') return intent
      return intentForPosition(event.atBottom)
    case 'scrolled':
      if (intent.kind === 'paused') return intent
      return intentForPosition(event.atBottom)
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
