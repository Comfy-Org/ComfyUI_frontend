import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useAgentWorkflowResolver } from '@/workbench/extensions/agent/composables/agent/useAgentWorkflowResolver'
import { useAgentWorkflowSelection } from '@/workbench/extensions/agent/composables/agent/useAgentWorkflowSelection'
import { createAgentRestClient } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'
import type { WorkflowReferenceOption } from '@/workbench/extensions/agent/types/workflowReference'

/** The agent composer's @ workflow mentions on the start screen, resolved the way the agent panel resolves them. */
export function useStartScreenWorkflowReferences(draftKey: () => string) {
  const { t } = useI18n()
  const toast = useToast()
  const rest = createAgentRestClient()
  const resolver = useAgentWorkflowResolver({
    workflows: useWorkflowStore(),
    bindings: useAgentWorkflowTabBindingStore(),
    listCloudWorkflows: () => rest.listCloudWorkflows(),
    getCloudWorkflow: (workflowId) => rest.getCloudWorkflow(workflowId),
    getWorkflowDraft: (workflowId) => rest.getWorkflowDraft(workflowId),
    getWorkflowContent: (workflowId) => rest.getWorkflowContent(workflowId),
    getWorkflowSidebarFile: (workflowId) =>
      rest.getWorkflowSidebarFile(workflowId)
  })
  const selection = useAgentWorkflowSelection({
    resolver,
    warnWorkflowUnavailable: () =>
      toast.warning(t('agent.targetNavigationUnavailable'), { duration: 5000 }),
    warnRestoreFailed: () =>
      toast.warning(t('agent.targetWorkflowOpenFailed'), { duration: 5000 })
  })

  return {
    availableWorkflows: resolver.availableWorkflowReferences,
    selectWorkflowReference: (option: WorkflowReferenceOption) =>
      selection.selectReference(option, draftKey()),
    requestWorkflowReferences: selection.requestReferences
  }
}
