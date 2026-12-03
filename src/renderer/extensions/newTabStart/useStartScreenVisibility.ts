import { storeToRefs } from 'pinia'
import { computed, onScopeDispose, ref, watch } from 'vue'

import { useAppMode } from '@/composables/useAppMode'
import { useNewTabStartStore } from '@/platform/workflow/management/stores/newTabStartStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useApp } from '@/scripts/appInstance'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'

import { isTabInUse } from './tabUse'
import { useDismissOnSend } from './useDismissOnSend'

/**
 * Tracks whether the active tab's root graph is empty, and reports a tab
 * once its own graph gains nodes (pasted, dropped, or added by the agent).
 */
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
        nodeCount: app.rootGraph.nodes.length
      })
    )
      onTabInUse(tab)
  }

  function attach(): void {
    detach?.()
    detach = undefined
    const app = useApp()
    if (!app.isGraphReady) return
    const { events } = app.rootGraph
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
    [() => useApp().isGraphReady, () => workflowStore.activeWorkflow],
    attach,
    { immediate: true }
  )
  onScopeDispose(() => detach?.())

  return isEmpty
}

/**
 * Whether the new-tab start screen shows on the active tab: the tab was
 * offered it, its graph is still empty, and the canvas is in its normal
 * editing view (not a subgraph, app mode or the app builder).
 */
export function useStartScreenVisibility() {
  const workflowStore = useWorkflowStore()
  const startStore = useNewTabStartStore()
  const { isInSubgraph, linearMode } = storeToRefs(useCanvasStore())
  const { isBuilderMode } = useAppMode()
  const conversationStore = useAgentConversationStore()

  const isRootGraphEmpty = useRootGraphEmpty((tab) => startStore.dismiss(tab))
  useDismissOnSend({
    userMessageCount: computed(
      () =>
        conversationStore.entries.filter((entry) => entry.role === 'user')
          .length
    ),
    activeTab: computed(() => workflowStore.activeWorkflow),
    dismiss: (tab) => startStore.dismiss(tab)
  })

  const visible = computed(
    () =>
      startStore.isOffered(workflowStore.activeWorkflow) &&
      isRootGraphEmpty.value &&
      !isInSubgraph.value &&
      !linearMode.value &&
      !isBuilderMode.value
  )

  return { visible }
}
