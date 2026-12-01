import { t } from '@/i18n'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useAskAgentPort } from '@/platform/workflowErrors/askAgentPort'
import { useDialogService } from '@/services/dialogService'
import { getJobWorkflow } from '@/services/jobOutputCache'
import type { TaskItemImpl } from '@/stores/queueStore'

import { jobFailureAgentContext } from './jobFailureAgentContext'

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
    if (workflowStore.activeWorkflow?.activeState.id === workflowId) return true
    const open = workflowStore.openWorkflows.find(
      (workflow) => workflow.activeState?.id === workflowId
    )
    if (open) {
      await workflowService.openWorkflow(open)
      return true
    }
    const data = await getJobWorkflow(task.jobId)
    if (!data) return workflowId === undefined
    const temp = workflowStore.createTemporary(`Job ${task.jobId}.json`, data)
    await workflowService.openWorkflow(temp, {
      initiator: 'user',
      opening: 'brought_in'
    })
    return true
  }

  async function ask(task: TaskItemImpl, label: string): Promise<void> {
    try {
      if (!(await showJobWorkflow(task))) return
    } catch (error) {
      useDialogService().showErrorDialog(error, {
        title: t('errorDialog.queueOpenWorkflowFailedTitle'),
        reportType: 'queueOpenWorkflowError'
      })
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
