import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import type {
  AgentErrorContext,
  AgentErrorProblem
} from '@/platform/workflowErrors/agentErrorContext'
import type { TaskItemImpl } from '@/stores/queueStore'

const NO_MESSAGE = 'The job failed without an error message.'

interface OpenWorkflow {
  id?: string
  name: string
}

function failureProblem(
  task: TaskItemImpl
): Omit<AgentErrorProblem, 'category'> {
  const error = task.executionError
  if (!error)
    return { jobId: task.jobId, message: task.errorMessage ?? NO_MESSAGE }
  return {
    jobId: task.jobId,
    message: `${error.exception_type}: ${error.exception_message}`,
    nodeId: error.node_id,
    nodeType: error.node_type,
    details: error.traceback?.join('') || undefined
  }
}

/** The Ask agent context for a failed job, named by the workflow it ran. */
export function jobFailureAgentContext(
  task: TaskItemImpl,
  label: string,
  openWorkflow?: OpenWorkflow
): AgentErrorContext {
  const context = buildEntryPointContext('job_failure', {
    label,
    problems: [failureProblem(task)]
  })
  const workflowId = task.workflowId
  if (!workflowId) return context
  return {
    ...context,
    workflowName:
      openWorkflow?.id === workflowId ? openWorkflow.name : workflowId
  }
}
