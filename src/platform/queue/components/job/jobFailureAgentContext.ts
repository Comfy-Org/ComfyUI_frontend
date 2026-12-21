import type { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'

import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import type {
  AgentErrorContext,
  AgentErrorProblem,
} from '@/platform/workflowErrors/agentErrorContext'

const NO_MESSAGE = 'The job failed without an error message.'

function failureProblem(
  task: TaskItemImpl,
): Omit<AgentErrorProblem, 'category'> {
  const error = task.executionError
  if (!error)
    return { jobId: task.jobId, message: task.errorMessage ?? NO_MESSAGE }
  return {
    jobId: task.jobId,
    message: `${error.exception_type}: ${error.exception_message}`,
    nodeId: error.node_id,
    nodeType: error.node_type,
    details: error.traceback?.join('') || undefined,
  }
}

/** The Ask agent context for a failed job; the panel names it after the tab it attaches in. */
export function jobFailureAgentContext(
  task: TaskItemImpl,
  label: string,
): AgentErrorContext {
  return buildEntryPointContext('job_failure', {
    label,
    problems: [failureProblem(task)],
  })
}
