import type {
  AgentEntryPoint,
  AgentErrorCategory,
  AgentErrorContext,
  AgentErrorProblem,
} from './agentErrorContext'

export const AGENT_ENTRY_POINTS: readonly AgentEntryPoint[] = [
  'job_failure',
  'node_search',
  'template_search',
  'model_search',
  'download_failure',
  'workflow_issues',
]

const ENTRY_POINT_CATEGORIES: Record<AgentEntryPoint, AgentErrorCategory> = {
  job_failure: 'execution_failure',
  node_search: 'search_no_results',
  template_search: 'search_no_results',
  model_search: 'search_no_results',
  download_failure: 'download_failure',
  workflow_issues: 'validation',
}

interface EntryPointInput {
  label: string
  problems: Omit<AgentErrorProblem, 'category'>[]
}

export function buildEntryPointContext(
  entryPoint: AgentEntryPoint,
  { label, problems }: EntryPointInput,
): AgentErrorContext {
  const category = ENTRY_POINT_CATEGORIES[entryPoint]
  return {
    entryPoint,
    label,
    count: problems.length,
    problems: problems.map((problem) => ({ category, ...problem })),
  }
}
