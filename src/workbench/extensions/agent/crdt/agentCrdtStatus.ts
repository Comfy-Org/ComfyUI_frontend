import type { SubscribeGiveUpReason } from './agentCrdtDocLifecycle'

export interface AgentCrdtOutcomeCounters {
  received: number
  applied: number
  appliedLive: number
  skipped: number
  errored: number
  gap: number
  reset: number
  dropped: number
}

export type AgentCrdtTerminalState =
  | SubscribeGiveUpReason
  | 'schema_error'
  | null

export type AgentCanvasStaleCause =
  | 'doc_reset'
  | 'schema_error'
  | 'doc_gap'
  | 'socket_closed'
  | 'tab_inactive'
  | 'projection_failed'
  | null

export interface AgentCrdtStatus {
  enabled: boolean
  connected: boolean
  canvasMayBeStale: boolean
  canvasStaleCause: AgentCanvasStaleCause
  workflowId: string | null
  terminal: AgentCrdtTerminalState
  updatesApplied: number
  lastFrameType: string | null
  outcomes: AgentCrdtOutcomeCounters
}
