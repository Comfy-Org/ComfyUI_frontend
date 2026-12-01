import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import type { TaskItemImpl } from '@/stores/queueStore'

const NO_MESSAGE = 'The job failed without an error message.'

/** The Ask agent context for a failed job in Job History. */
export function jobFailureAgentContext(
  task: TaskItemImpl,
  label: string
): AgentErrorContext {
  const error = task.executionError
  if (!error)
    return buildEntryPointContext('job_failure', {
      label,
      problems: [
        { jobId: task.jobId, message: task.errorMessage ?? NO_MESSAGE }
      ]
    })
  return buildEntryPointContext('job_failure', {
    label,
    problems: [
      {
        jobId: task.jobId,
        message: `${error.exception_type}: ${error.exception_message}`,
        nodeId: error.node_id,
        nodeType: error.node_type,
        details: error.traceback?.join('') || undefined
      }
    ]
  })
}
