import { useExecutionStore } from '@/stores/executionStore'

import { readJobMemory } from './queueStatusJobMemory'

/** The workflow name of a run, which the job itself does not carry. */
export function useRunNames() {
  const executionStore = useExecutionStore()
  const saved = readJobMemory()

  function workflowName(jobId: string): string | undefined {
    const open = executionStore.openWorkflowForJob(jobId)
    if (open) return open.filename
    return executionStore.jobIdToSessionWorkflowPath
      .get(jobId)
      ?.split('/')
      .pop()
      ?.replace(/\.json$/i, '')
  }

  /** After a reload the name comes from what this session saved. */
  const runName = (jobId: string) => workflowName(jobId) ?? saved[jobId]?.name

  return { workflowName, runName }
}
