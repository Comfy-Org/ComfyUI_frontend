import { toRaw, watch } from 'vue'
import type { Ref } from 'vue'

/** Whether the agent panel shows the tab's own new chat: no other workflow targeted, no past conversation open. */
export function isTabsOwnNewChat({
  tab,
  target,
  threadId,
  activeBlankChatId,
  tabBlankChatId
}: {
  tab: object
  target: object | null
  threadId: string | null
  activeBlankChatId: string
  tabBlankChatId: string
}): boolean {
  return (
    (target === null || toRaw(target) === toRaw(tab)) &&
    threadId === null &&
    activeBlankChatId === tabBlankChatId
  )
}

/** Hides the start screen on the active tab once its own new chat gains a user message. */
export function useDismissOnSend<Tab extends object>({
  userMessageCount,
  activeTab,
  showsChatOf,
  dismiss
}: {
  userMessageCount: Readonly<Ref<number>>
  activeTab: Readonly<Ref<Tab | null>>
  showsChatOf: (tab: Tab) => boolean
  dismiss: (tab: Tab) => void
}): void {
  watch(userMessageCount, (count, previous) => {
    const tab = activeTab.value
    if (count > previous && tab && showsChatOf(tab)) dismiss(tab)
  })
}
