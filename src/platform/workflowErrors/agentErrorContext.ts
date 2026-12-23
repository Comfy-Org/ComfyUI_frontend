export type AgentErrorContextScope = 'single' | 'card' | 'all'

export type AgentErrorCategory =
  | 'missing_model'
  | 'missing_media'
  | 'missing_node'
  | 'validation'
  | 'execution_failure'
  | 'execution_warning'
  | 'search_no_results'
  | 'download_failure'

export interface AgentErrorProblem {
  category: AgentErrorCategory
  catalogId?: string
  jobId?: string
  message: string
  details?: string
  nodeId?: string
  nodeType?: string
  nodeTitle?: string
}

export type AgentErrorContextSeverity = 'error' | 'warning'

export type AgentEntryPoint =
  | 'job_failure'
  | 'node_search'
  | 'template_search'
  | 'model_search'
  | 'download_failure'
  | 'workflow_issues'

export interface AgentErrorContext {
  scope?: AgentErrorContextScope
  count: number
  problems: AgentErrorProblem[]
  label: string
  severity?: AgentErrorContextSeverity
  workflowName?: string
  workflowPath?: string | null
  packId?: string | null
  reason?: 'manager_unavailable' | 'not_in_registry'
  entryPoint?: AgentEntryPoint
  prefersAlternative?: boolean
}
