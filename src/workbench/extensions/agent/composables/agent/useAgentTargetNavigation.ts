import { useFocusNode } from '@/composables/canvas/useFocusNode'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'
import { getNodeByLocatorId } from '@/utils/graphTraversalUtil'
import { createTargetAwareAgentNavigation } from '@/workbench/extensions/agent/services/agent/targetAwareAgentNavigation'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

export function useAgentTargetNavigation() {
  const bindingStore = useAgentWorkflowTabBindingStore()
  const workflowStore = useWorkflowStore()
  const workflowService = useWorkflowService()
  const { focusNodeInstance } = useFocusNode()

  return createTargetAwareAgentNavigation<ComfyWorkflow, LGraphNode>({
    tabForWorkflow: (workflowId) => {
      const path = bindingStore.tabPathFor(workflowId)
      return path === undefined
        ? undefined
        : (workflowStore.getWorkflowByPath(path) ?? undefined)
    },
    isOpen: (tab) => workflowStore.openWorkflows.includes(tab),
    activate: (tab) =>
      workflowService.openWorkflow(tab, { presentsFailure: true }),
    activeTab: () => workflowStore.activeWorkflow ?? undefined,
    resolveIn: (tab, locatorId) => {
      const rootGraph = useApp().rootGraphOrUndefined
      return workflowStore.activeWorkflow === tab && rootGraph
        ? (getNodeByLocatorId(rootGraph, locatorId) ?? undefined)
        : undefined
    },
    focus: focusNodeInstance,
  })
}
