import { storeToRefs } from 'pinia'
import { computed, onScopeDispose, ref, toRaw, watch } from 'vue'
import type { Ref } from 'vue'

import { useAppMode } from '@/composables/useAppMode'
import { useNewTabStartStore } from '@/platform/workflow/management/stores/newTabStartStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useApp } from '@/scripts/appInstance'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

/** True once the tab's own graph, not one still shown from a previous tab, has nodes. */
export function isTabInUse({
  tabGraph,
  canvasGraph,
  nodeCount,
}: {
  tabGraph: object | null
  canvasGraph: object
  nodeCount: number
}): boolean {
  return (
    nodeCount > 0 && tabGraph !== null && toRaw(tabGraph) === toRaw(canvasGraph)
  )
}

/** Whether the agent panel shows the tab's own new chat: no other workflow targeted, no past conversation open. */
export function isTabsOwnNewChat({
  tab,
  target,
  threadId,
  activeBlankChatId,
  tabBlankChatId,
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
  dismiss,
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

function useRootGraphEmpty(onTabInUse: (tab: object) => void) {
  const isEmpty = ref(false)
  const workflowStore = useWorkflowStore()
  let detach: (() => void) | undefined

  function refresh(): void {
    const app = useApp()
    isEmpty.value = app.isGraphReady && app.rootGraph.nodes.length === 0
    const tab = workflowStore.activeWorkflow
    if (
      app.isGraphReady &&
      tab &&
      isTabInUse({
        tabGraph: tab.graph,
        canvasGraph: app.rootGraph,
        nodeCount: app.rootGraph.nodes.length,
      })
    )
      onTabInUse(tab)
  }

  function attach(): void {
    detach?.()
    detach = undefined
    const rootGraph = useApp().rootGraphOrUndefined
    if (!rootGraph) return
    const { events } = rootGraph
    const onChange = () => queueMicrotask(refresh)
    events.addEventListener('node:added', onChange)
    events.addEventListener('node:removed', onChange)
    events.addEventListener('configured', onChange)
    detach = () => {
      events.removeEventListener('node:added', onChange)
      events.removeEventListener('node:removed', onChange)
      events.removeEventListener('configured', onChange)
    }
    refresh()
  }

  watch(
    [() => useApp().rootGraphOrUndefined, () => workflowStore.activeWorkflow],
    attach,
    { immediate: true },
  )
  onScopeDispose(() => detach?.())

  return isEmpty
}

/** Whether the start screen shows on the active tab: offered, still empty, and in the normal graph view. */
export function useStartScreenVisibility() {
  const workflowStore = useWorkflowStore()
  const startStore = useNewTabStartStore()
  const { isInSubgraph, linearMode } = storeToRefs(useCanvasStore())
  const { isBuilderMode } = useAppMode()
  const conversationStore = useAgentConversationStore()
  const agentPanelStore = useAgentPanelStore()

  const isRootGraphEmpty = useRootGraphEmpty((tab) => startStore.dismiss(tab))
  useDismissOnSend({
    userMessageCount: computed(
      () =>
        conversationStore.entries.filter((entry) => entry.role === 'user')
          .length,
    ),
    activeTab: computed(() => workflowStore.activeWorkflow),
    showsChatOf: (tab) =>
      isTabsOwnNewChat({
        tab,
        target: agentPanelStore.selectedWorkflow,
        threadId: conversationStore.threadId,
        activeBlankChatId: conversationStore.activeBlankChatId,
        tabBlankChatId: conversationStore.blankChatIdForTab(tab.instanceId),
      }),
    dismiss: (tab) => startStore.dismiss(tab),
  })

  const visible = computed(
    () =>
      startStore.isOffered(workflowStore.activeWorkflow) &&
      isRootGraphEmpty.value &&
      !isInSubgraph.value &&
      !linearMode.value &&
      !isBuilderMode.value,
  )

  return { visible }
}
