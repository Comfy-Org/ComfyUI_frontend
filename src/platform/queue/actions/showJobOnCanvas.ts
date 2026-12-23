import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useExecutionStore } from '@/stores/executionStore'

/** Shows the progress of this run on the canvas, opening its tab if needed. */
export async function showJobOnCanvas(jobId: string): Promise<void> {
  const executionStore = useExecutionStore()
  if (executionStore.focusJob(jobId)) return
  const workflow = executionStore.openWorkflowForJob(jobId)
  if (!workflow) return
  const opened = await useWorkflowService().openWorkflow(workflow, {
    initiator: 'user',
  })
  if (opened) executionStore.focusJob(jobId)
}
