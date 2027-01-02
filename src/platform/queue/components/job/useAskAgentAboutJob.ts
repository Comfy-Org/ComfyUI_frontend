import type { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'

import { t } from '@/i18n'
import { getJobWorkflow } from '@/platform/queue/services/jobOutputCache'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useAskAgentPort } from '@/platform/workflowErrors/askAgentPort'
import { useDialogService } from '@/services/dialogService'

import { jobFailureAgentContext } from './jobFailureAgentContext'

/** Opens the job workflow, returning undefined when no editable graph could be loaded. */
export async function openJobWorkflowInNewTab(
  jobId: string,
): Promise<boolean | undefined> {
  const data = await getJobWorkflow(jobId)
  if (!data) return undefined
  const temp = useWorkflowStore().createTemporary(`Job ${jobId}.json`, data)
  return useWorkflowService().openWorkflow(temp, {
    initiator: 'user',
    opening: 'brought_in',
  })
}

function showOpenFailed(error: unknown): void {
  useDialogService().showErrorDialog(error, {
    title: t('errorDialog.queueOpenWorkflowFailedTitle'),
    reportType: 'queueOpenWorkflowError',
  })
}

/** Asks about a failed job in its own workflow's chat, switching tabs only after consent. */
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
        (workflow) => workflow.activeState?.id === workflowId,
      )
      if (open) return workflowService.openWorkflow(open)
    }
    if (await openJobWorkflowInNewTab(task.jobId)) return true
    return workflowId === undefined
  }

  async function switchToJobWorkflow(task: TaskItemImpl): Promise<boolean> {
    try {
      if (await showJobWorkflow(task)) return true
      showOpenFailed(new Error(t('errorDialog.jobWorkflowUnavailableForAgent')))
    } catch (error) {
      showOpenFailed(error)
    }
    return false
  }

  async function ask(task: TaskItemImpl, label: string): Promise<void> {
    await askAgentPort.askAgentAboutIssues(
      jobFailureAgentContext(task, label),
      {
        beforeAttach: () => switchToJobWorkflow(task),
      },
    )
  }

  return { canAskAgent: askAgentPort.canAskAgent, ask }
}
