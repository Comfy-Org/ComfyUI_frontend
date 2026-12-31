import type { PromptWorkflowMetadata } from '@comfyorg/comfyui-api-types'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { zNodeId } from '@comfyorg/graph-model/workflowSchema'
import type {
  BillingStatusResponse,
  ExecutionError,
  PromptInfo,
} from '@comfyorg/ingest-types'
import { zPromptOutputsSkippedNodeError } from '@comfyorg/ingest-types/zod'
import { z } from 'zod'

import { resultItemType } from './resultItemTypeSchema'
import type { TaskStatus } from './taskSchema'

export type JobId = string

/**
 * Core's OpenAPI defines no websocket frame schemas. It documents that
 * `workflow_metadata` is echoed onto every JSON frame carrying a `prompt_id`,
 * so this field is the request contract read back rather than a separate one.
 *
 * What transfers from the spec is the map's VALUE type, not the map: core types
 * `workflow_metadata` as an arbitrary string map, and the frame carries that
 * map's contents merged into the frame object. So a `Pick` or `Partial` of the
 * map would describe the wrong shape here even though it would compile.
 *
 * The generated package is bundled into the published declarations by
 * `tsconfig.types.json`, so this reference is inlined rather than emitted as an
 * import of a private package that an external consumer could not resolve.
 */
type StampedWorkflowId = {
  workflow_id?: PromptWorkflowMetadata[string]
  workflow_instance_id?: PromptWorkflowMetadata[string]
}

export const zResultItem = z.object({
  filename: z.string().optional(),
  subfolder: z.string().optional(),
  type: resultItemType.optional(),
  display_name: z.string().optional(),
  id: z.string().optional(),
  preview_id: z.string().optional(),
})
export type ResultItem = z.infer<typeof zResultItem>
const zNodeOutputItem = zResultItem.extend({
  asset_id: z.string().optional().catch(undefined),
})
// Uses .passthrough() because custom nodes can output arbitrary keys.
// See docs/adr/NODE-OUTPUTS-output-passthrough-for-extensible-nodes.md
const zOutputs = z
  .object({
    audio: z.array(zNodeOutputItem).optional(),
    images: z.array(zNodeOutputItem).optional(),
    video: z.array(zNodeOutputItem).optional(),
    animated: z.array(z.boolean()).optional(),
    text: z.union([z.string(), z.array(z.string())]).optional(),
  })
  .passthrough()

export type NodeExecutionOutput = z.infer<typeof zOutputs>

export type NodeOutputWith<T extends Record<string, unknown>> =
  NodeExecutionOutput & T

type NodeId = z.infer<typeof zNodeId>

export type StatusWsMessageStatus = PromptInfo
export interface StatusWsMessage {
  status?: StatusWsMessageStatus | null
  sid?: string | null
}
export interface ProgressWsMessage extends StampedWorkflowId {
  value: number
  max: number
  prompt_id: JobId
  node: NodeId
}
export interface NodeProgressState {
  value: number
  max: number
  state: 'pending' | 'running' | 'finished' | 'error'
  node_id: NodeId
  prompt_id: JobId
  display_node_id?: NodeId
  parent_node_id?: NodeId
  real_node_id?: NodeId
}
export interface ProgressStateWsMessage extends StampedWorkflowId {
  prompt_id: JobId
  nodes: Record<NodeId, NodeProgressState>
}
export interface ExecutingWsMessage extends StampedWorkflowId {
  node: NodeId | null
  display_node?: NodeId
  prompt_id: JobId
}
export interface ExecutedWsMessage extends ExecutingWsMessage {
  node: NodeId
  display_node: NodeId
  output: NodeExecutionOutput
  merge?: boolean
}
interface ExecutionWsMessageBase extends StampedWorkflowId {
  prompt_id: JobId
  timestamp: number
}
export type ExecutionStartWsMessage = ExecutionWsMessageBase
export type ExecutionSuccessWsMessage = ExecutionWsMessageBase
export interface ExecutionCachedWsMessage extends ExecutionWsMessageBase {
  nodes: NodeId[]
}
export interface ExecutionInterruptedWsMessage extends ExecutionWsMessageBase {
  node_id: NodeId
  node_type: string
  executed: NodeId[]
}
export interface ExecutionErrorWsMessage extends ExecutionWsMessageBase {
  node_id?: NodeId | null
  node_type: string
  executed: NodeId[]
  exception_message: string
  exception_type: string
  /** Cloud can send `null` (or omit it) when no traceback was captured. */
  traceback?: string[] | null
  current_inputs?: unknown
  current_outputs?: unknown
  node_errors?: ExecutionError['node_errors']
}
const zRelayedValidationError =
  zPromptOutputsSkippedNodeError.shape.errors.element

const zRelayedValidationErrors = z
  .array(z.unknown())
  .catch([])
  .transform((errors) =>
    errors.flatMap((error) => {
      const item = zRelayedValidationError.safeParse(error)
      return item.success ? [item.data] : []
    }),
  )

const zRelayedNodeError = z
  .object({
    class_type: zPromptOutputsSkippedNodeError.shape.class_type.catch(''),
    dependent_outputs:
      zPromptOutputsSkippedNodeError.shape.dependent_outputs.catch([]),
    errors: zRelayedValidationErrors,
  })
  .catch({ class_type: '', dependent_outputs: [], errors: [] })

/** Relayed `node_errors` with every node kept and each part outside the contract emptied. */
export const zRelayedNodeErrors = z.record(
  z.string(),
  zRelayedNodeError,
) satisfies z.ZodType<NonNullable<ExecutionError['node_errors']>>

export interface ExecutionWarningWsMessage extends StampedWorkflowId {
  node: NodeExecutionId
  text: string
  prompt_id: JobId
}
export interface ProgressTextWsMessage {
  nodeId: NodeId
  text: string
  prompt_id?: string
}
export interface NotificationWsMessage {
  value: string
  id?: string
}
export interface TerminalSize {
  cols: number
  row: number
}
export interface LogEntry {
  t: string
  m: string
}
export interface LogsWsMessage {
  size?: TerminalSize
  entries: LogEntry[]
}
export interface LogsRawResponse {
  size: TerminalSize
  entries: LogEntry[]
}
export type FeatureFlagsWsMessage = Record<string, unknown>
/** ComfyUI's `agent` server feature, pushed again on every change. */
export interface AgentStatusWsMessage {
  state: 'starting' | 'ready' | 'failed'
  reason?: string | null
}
/**
 * Cloud pushes this when shared or Agent-scoped funds change. It is a hint,
 * not the system of record: clients reconcile by reading billing status.
 */
export interface BillingStatusWsMessage {
  billing_status?: Partial<
    Pick<
      BillingStatusResponse,
      'has_funds' | 'scoped_has_funds' | 'scoped_effective_has_funds'
    >
  >
}
export interface AssetDownloadWsMessage {
  task_id: string
  asset_name: string
  bytes_total: number
  bytes_downloaded: number
  progress: number
  status: TaskStatus
  asset_id?: string
  error?: string
}
export interface AssetExportWsMessage {
  task_id: string
  export_name?: string
  assets_total: number
  assets_attempted: number
  assets_failed: number
  bytes_total: number
  bytes_processed: number
  progress: number
  status: TaskStatus
  error?: string
}
export interface AssetSeedCompletedWsMessage {
  created: number
  elapsed: number
  enriched: number
  phase: 'fast' | 'enrich' | 'full'
  skipped: number
  total: number
}

export const zTaskOutput = z.record(zNodeId, zOutputs)
export type TaskOutput = z.infer<typeof zTaskOutput>
