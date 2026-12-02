import type { InjectionKey } from 'vue'

interface ConversationFollow {
  pauseForTrace: (traceId: string, opening: boolean) => void
  settleTrace: (traceId: string) => void
}

export const conversationFollowKey: InjectionKey<ConversationFollow> =
  Symbol('conversationFollow')
