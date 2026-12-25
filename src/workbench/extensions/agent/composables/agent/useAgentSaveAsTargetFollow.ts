import { onScopeDispose, shallowRef, watch } from 'vue'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { WorkflowSavedAsEvent } from '@/platform/workflow/management/stores/workflowStoreTypes'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

interface AgentSaveAsTargetFollowOptions {
  /** The cloud workflow id the open chat is bound to. */
  boundWorkflowId: () => string | null
  /** A turn is still being sent or streamed. */
  turnRunning: () => boolean
  /** The tab remembers the chat that is open in the panel. */
  showsOpenChat: (workflow: ComfyWorkflow) => boolean
}

/**
 * Keeps the panel's retained send target on whichever side of a Save As the
 * user is looking at, while the open chat is the one Save As moved.
 *
 * The binding store moves the chat to the copy (`followsSaveAs`), but the
 * panel keeps a retained target, and tab follow does not retarget when the
 * same chat is already open. So after Save As the target moves to the copy;
 * going back to the original moves it back, and returning to the copy moves
 * it to the copy again. Closing the copy returns the target to the original
 * (closing the original sends it to the copy). A turn already running keeps
 * its target until it settles; the target then follows the visible side.
 *
 * The pair lives in memory only: a reload drops it, and closing a side or a
 * later Save As replaces it. Both sides still remember the moved chat, so
 * whenever the visible tab remembers the open chat and the retained target is
 * another tab, the target moves to the visible tab once no turn is running.
 */
export function useAgentSaveAsTargetFollow({
  boundWorkflowId,
  turnRunning,
  showsOpenChat,
}: AgentSaveAsTargetFollowOptions) {
  const workflowStore = useWorkflowStore()
  const panelStore = useAgentPanelStore()
  const bindingStore = useAgentWorkflowTabBindingStore()
  const pair = shallowRef<WorkflowSavedAsEvent | null>(null)

  function movedChatId(copy: ComfyWorkflow): string | undefined {
    const workflowId = bindingStore.workflowIdFor(copy.path)
    if (workflowId === undefined || !bindingStore.followsSaveAs(workflowId))
      return undefined
    return workflowId === boundWorkflowId() ? workflowId : undefined
  }

  function isOpen(workflow: ComfyWorkflow): boolean {
    return workflowStore.openWorkflows.some(
      (tab) => tab.instanceId === workflow.instanceId,
    )
  }

  function align(): void {
    const linked = pair.value
    if (linked === null || turnRunning()) return
    const { source, target: copy } = linked
    const copyOpen = isOpen(copy)
    const sourceOpen = isOpen(source)
    // Closing one side ends the pair; a target left on the closed side moves
    // to the side still open. The binding record may already be gone here.
    if (!copyOpen || !sourceOpen) {
      pair.value = null
      if (copyOpen && panelStore.isRetainedTarget(source))
        panelStore.setWorkflowTarget(copy)
      else if (sourceOpen && panelStore.isRetainedTarget(copy))
        panelStore.setWorkflowTarget(source)
      return
    }
    if (movedChatId(copy) === undefined) {
      pair.value = null
      return
    }
    const visible = workflowStore.activeWorkflow?.instanceId
    const [shown, hidden] =
      visible === copy.instanceId
        ? [copy, source]
        : visible === source.instanceId
          ? [source, copy]
          : [null, null]
    if (shown !== null && panelStore.isRetainedTarget(hidden))
      panelStore.setWorkflowTarget(shown)
  }

  onScopeDispose(
    workflowStore.onWorkflowSavedAs((event) => {
      if (movedChatId(event.target) === undefined || !isOpen(event.target))
        return
      const linked = pair.value
      // A further Save As of the copy while the move still waits on a running
      // turn extends the pair: the running turn keeps the original, and the
      // newest copy is the side the chat now lives on.
      if (
        linked !== null &&
        linked.target.instanceId === event.source.instanceId
      )
        pair.value = { source: linked.source, target: event.target }
      else if (
        panelStore.selectedWorkflow?.instanceId === event.source.instanceId
      )
        pair.value = event
      else return
      align()
    }).off,
  )

  watch(turnRunning, (running) => {
    if (!running) align()
  })
  watch(
    () => [
      workflowStore.activeWorkflow?.instanceId,
      workflowStore.openWorkflows.length,
    ],
    align,
  )

  // A visible tab that remembers the open chat is where that chat lives, even
  // after the in-memory pair is gone (reload, close and reopen, a second
  // Save As). A retained target left on another tab would send there.
  watch(
    () => {
      if (turnRunning()) return null
      const visible = workflowStore.activeWorkflow
      const target = panelStore.selectedWorkflow
      if (
        visible === null ||
        target === null ||
        target.instanceId === visible.instanceId ||
        !panelStore.isRetainedTarget(target) ||
        !showsOpenChat(visible)
      )
        return null
      return visible
    },
    (visible) => {
      if (visible !== null) panelStore.setWorkflowTarget(visible)
    },
  )
}
