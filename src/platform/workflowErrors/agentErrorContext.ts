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
  /** Error catalog id the FE resolved (`catalogIds.ts`), e.g. `server_out_of_memory`. */
  catalogId?: string
  /** Job (`prompt_id`) whose run failed; absent for errors raised before a job ran. */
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
  /** Origin workflow path; null means no workflow, omission means unspecified. */
  workflowPath?: string | null
  packId?: string | null
  /**
   * Why a missing-pack card has nothing but Ask Agent to offer: the Registry
   * knows the pack but can't install it from here, or has no entry for it.
   */
  reason?: 'manager_unavailable' | 'not_in_registry'
  /** Where the ask came from; supplies the chip icon, the prefilled ask and the intro. */
  entryPoint?: AgentEntryPoint
  prefersAlternative?: boolean
}
