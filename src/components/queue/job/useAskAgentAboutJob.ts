import { t } from '@/i18n'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useAskAgentPort } from '@/platform/workflowErrors/askAgentPort'
import { useDialogService } from '@/services/dialogService'
import { getJobWorkflow } from '@/services/jobOutputCache'
import type { TaskItemImpl } from '@/stores/queueStore'

import { jobFailureAgentContext } from './jobFailureAgentContext'

/** Opens a job's workflow in a new tab; false when it has none or won't open. */
export async function openJobWorkflowInNewTab(jobId: string): Promise<boolean> {
  const data = await getJobWorkflow(jobId)
  if (!data) return false
  const temp = useWorkflowStore().createTemporary(`Job ${jobId}.json`, data)
  return useWorkflowService().openWorkflow(temp, {
    initiator: 'user',
    opening: 'brought_in'
  })
}

function showOpenFailed(error: unknown): void {
  useDialogService().showErrorDialog(error, {
    title: t('errorDialog.queueOpenWorkflowFailedTitle'),
    reportType: 'queueOpenWorkflowError'
  })
}

/**
 * Asks the agent about a failed job in the chat of the workflow the job ran:
 * its open tab, or a new tab with the job's workflow.
 */
export function useAskAgentAboutJob() {
  const workflowStore = useWorkflowStore()
  const workflowService = useWorkflowService()
  const askAgentPort = useAskAgentPort()

  async function showJobWorkflow(task: TaskItemImpl): Promise<boolean> {
    const workflowId = task.workflowId
    if (workflowId !== undefined) {
      if (workflowStore.activeWorkflow?.activeState.id === workflowId)
        return true
      const open = workflowStore.openWorkflows.find(
        (workflow) => workflow.activeState?.id === workflowId
      )
      if (open) return workflowService.openWorkflow(open)
    }
    if (await openJobWorkflowInNewTab(task.jobId)) return true
    return workflowId === undefined
  }

  async function ask(task: TaskItemImpl, label: string): Promise<void> {
    try {
      if (!(await showJobWorkflow(task))) {
        showOpenFailed(
          new Error(t('errorDialog.jobWorkflowUnavailableForAgent'))
        )
        return
      }
    } catch (error) {
      showOpenFailed(error)
      return
    }
    const active = workflowStore.activeWorkflow
    await askAgentPort.askAgentAboutIssues(
      jobFailureAgentContext(task, label, {
        id: active?.activeState.id,
        name: active?.filename ?? ''
      })
    )
  }

  return { canAskAgent: askAgentPort.canAskAgent, ask }
}
