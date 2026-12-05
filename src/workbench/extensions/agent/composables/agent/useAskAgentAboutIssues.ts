import type { AskAgentOptions } from '@/platform/workflowErrors/askAgentPort'

import { computed } from 'vue'

import { reportError } from '@comfyorg/telemetry/reportError'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useAgentConsent } from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'

export function useAskAgentAboutIssues() {
  const panelStore = useAgentPanelStore()
  const workflowStore = useWorkflowStore()
  const { withConsent } = useAgentConsent()

  const canAskAgent = computed(() => panelStore.enabled)

  async function askAgentAboutIssues(
    context: AgentErrorContext,
    { beforeAttach, report }: AskAgentOptions = {}
  ): Promise<void> {
    if (!panelStore.enabled) return
    const requestIn = (
      workflow: typeof workflowStore.activeWorkflow
    ): AgentErrorContext => ({
      ...context,
      workflowName: context.workflowName ?? workflow?.filename,
      workflowPath: workflow?.path ?? null
    })
    const request = requestIn(workflowStore.activeWorkflow)

    const attach = async (): Promise<void> => {
      if (beforeAttach && !(await beforeAttach())) return
      if (!panelStore.enabled) return
      panelStore.view = { screen: 'chat' }
      panelStore.open('error_context')
      if (
        !beforeAttach &&
        request.workflowPath !== (workflowStore.activeWorkflow?.path ?? null)
      )
        return
      panelStore.pendingErrorReport = report ?? null
      panelStore.pendingErrorContext = beforeAttach
        ? requestIn(workflowStore.activeWorkflow)
        : request
    }

    const attachReportingFailure = (): void => {
      attach().catch((error: unknown) =>
        reportError(error, {
          surface: 'agent',
          errorType: 'agent_ask_attach_failure'
        })
      )
    }

    if (panelStore.isVisible) {
      await attach()
      return
    }

    panelStore.suppressRestoredOpen()
    try {
      await withConsent('button_click', attachReportingFailure, {
        errorContext: request
      })
    } catch (error) {
      reportError(error, {
        surface: 'agent',
        errorType: 'agent_consent_setting_load_failure'
      })
    }
  }

  return { canAskAgent, askAgentAboutIssues }
}
