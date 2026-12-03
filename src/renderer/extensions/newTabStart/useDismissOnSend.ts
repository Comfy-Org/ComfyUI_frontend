import { watch } from 'vue'
import type { Ref } from 'vue'

/** Hides the start screen on the active tab once its chat gains a user message. */
export function useDismissOnSend({
  userMessageCount,
  activeTab,
  dismiss
}: {
  userMessageCount: Readonly<Ref<number>>
  activeTab: Readonly<Ref<object | null>>
  dismiss: (tab: object) => void
}): void {
  watch(userMessageCount, (count, previous) => {
    if (count > previous && activeTab.value) dismiss(activeTab.value)
  })
}
