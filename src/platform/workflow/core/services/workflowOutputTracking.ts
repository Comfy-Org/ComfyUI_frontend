import type { JobId } from '@comfyorg/api-client/executionTypes'
import { toRaw } from 'vue'

import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useExecutionStore } from '@/stores/executionStore'
import type { QueuedJob } from '@/stores/executionStore'

function applyJobOutputs(workflow: ComfyWorkflow, job: QueuedJob) {
  const changeTracker = workflow.changeTracker
  if (!changeTracker || !job.outputs) return
  changeTracker.nodeOutputs = {
    ...changeTracker.nodeOutputs,
    ...toRaw(job.outputs)
  }
}

function deliverJobOutputs(jobId: JobId) {
  const executionStore = useExecutionStore()
  const job = executionStore.queuedJobs[jobId]
  if (!(jobId in executionStore.queuedJobs) || !job.outputs) return
  const workflow = executionStore.outputOwnerFor(jobId)
  if (!workflow) return
  if (workflow.changeTracker) {
    applyJobOutputs(workflow, job)
    return
  }
  void useWorkflowService()
    .loadWorkflowInBackground(workflow)
    .then(() => {
      if (!useWorkflowStore().isOpen(workflow)) return
      if ((executionStore.focusedJobFor(workflow) ?? jobId) !== jobId) return
      applyJobOutputs(workflow, job)
    })
    .catch(() => undefined)
}

export function trackWorkflowOutputs() {
  useExecutionStore().onJobOutputsChanged(deliverJobOutputs)
}
