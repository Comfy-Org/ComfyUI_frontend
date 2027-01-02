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
 * After Save As, keeps the panel's send target on the side of the pair the user
 * sees. A running turn keeps its target until it settles.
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
