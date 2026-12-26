import { reportError } from '@comfyorg/telemetry/reportError'
import { computed } from 'vue'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import type { AskAgentOptions } from '@/platform/workflowErrors/askAgentPort'
import { useAgentConsent } from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { entryPointPanelSource } from '@/workbench/extensions/agent/utils/agentEntryPoints'

export function useAskAgentAboutIssues() {
  const panelStore = useAgentPanelStore()
  const workflowStore = useWorkflowStore()
  const { withConsent } = useAgentConsent()

  const canAskAgent = computed(() => panelStore.enabled)

  async function askAgentAboutIssues(
    context: AgentErrorContext,
    { beforeAttach, report }: AskAgentOptions = {},
  ): Promise<void> {
    if (!panelStore.enabled) return
    const requestIn = (origin: ComfyWorkflow | null): AgentErrorContext => ({
      entryPoint: 'workflow_issues',
      ...context,
      workflowName: context.workflowName ?? origin?.filename,
      workflowPath: origin?.path ?? null,
    })
    const request = requestIn(workflowStore.activeWorkflow)

    const attachRequest = (attached: AgentErrorContext): void => {
      if (!panelStore.enabled) return
      panelStore.view = { screen: 'chat' }
      panelStore.open(entryPointPanelSource(attached.entryPoint))
      panelStore.pendingErrorContext = attached
      panelStore.pendingErrorReport = report ?? null
    }

    const attach = async (): Promise<void> => {
      if (!panelStore.enabled) return
      if (!beforeAttach) return attachRequest(request)
      if (!(await beforeAttach())) return
      attachRequest(requestIn(workflowStore.activeWorkflow))
    }

    const attachReportingFailure = (): Promise<void> =>
      attach().catch((error: unknown) =>
        reportError(error, {
          surface: 'agent',
          errorType: 'agent_ask_attach_failure',
        }),
      )

    if (panelStore.isVisible) {
      await attachReportingFailure()
      return
    }

    panelStore.suppressRestoredOpen()
    try {
      await withConsent('button_click', attachReportingFailure, {
        errorContext: beforeAttach ? undefined : request,
      })
    } catch (error) {
      reportError(error, {
        surface: 'agent',
        errorType: 'agent_consent_setting_load_failure',
      })
    }
  }

  return { canAskAgent, askAgentAboutIssues }
}
