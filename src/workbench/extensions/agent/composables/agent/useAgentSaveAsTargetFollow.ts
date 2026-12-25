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
}

/**
 * Moves the panel's retained send target to the copy when Save As moves the
 * open chat's binding there.
 *
 * The binding store moves the chat (`followsSaveAs`), but the panel keeps the
 * original as its retained target, so without this the next send from the
 * copy still targets the original. A turn already running at Save As keeps
 * its target until it settles; only then does the target move.
 */
export function useAgentSaveAsTargetFollow({
  boundWorkflowId,
  turnRunning,
}: AgentSaveAsTargetFollowOptions) {
  const workflowStore = useWorkflowStore()
  const panelStore = useAgentPanelStore()
  const bindingStore = useAgentWorkflowTabBindingStore()
  const pending = shallowRef<WorkflowSavedAsEvent | null>(null)

  function movedChatId(copy: ComfyWorkflow): string | undefined {
    const workflowId = bindingStore.workflowIdFor(copy.path)
    if (workflowId === undefined || !bindingStore.followsSaveAs(workflowId))
      return undefined
    return workflowId === boundWorkflowId() ? workflowId : undefined
  }

  function stillTargetsSource({ source, target }: WorkflowSavedAsEvent) {
    return (
      panelStore.selectedWorkflow?.instanceId === source.instanceId &&
      movedChatId(target) !== undefined &&
      workflowStore.openWorkflows.some(
        (tab) => tab.instanceId === target.instanceId,
      )
    )
  }

  function settle(): void {
    const event = pending.value
    if (event === null || turnRunning()) return
    pending.value = null
    if (stillTargetsSource(event)) panelStore.setWorkflowTarget(event.target)
  }

  onScopeDispose(
    workflowStore.onWorkflowSavedAs((event) => {
      if (!stillTargetsSource(event)) return
      pending.value = event
      settle()
    }).off,
  )

  watch(turnRunning, (running) => {
    if (!running) settle()
  })
}
