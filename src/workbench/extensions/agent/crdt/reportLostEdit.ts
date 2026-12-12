import type { Op } from '@comfyorg/comfy-multi-player'

import { reportError } from '@comfyorg/telemetry/reportError'
import { api } from '@/scripts/api'

import { recordDevEvent } from './crdtLog'

/** Which caller invoked `OpSender.abortIfUnbound`: a refused resubscribe, or a tab-switch retarget. */
export type UnboundAbortReason = 'subscribe_refused' | 'retarget'

type LostEditKind =
  | 'undeliverable'
  | 'unconfirmed'
  | 'unacknowledged'
  | 'mint_divergence'
  | 'host_rejected'

export function reportLostEdit(
  kind: LostEditKind,
  ops: readonly (Pick<Op, 'op'> & Partial<Pick<Op, 'op_id'>>)[],
  cause: {
    code: string
    errorType?: string
    workflowId?: string
    graphId?: string
    nodeId?: string | number
    classType?: string
    widget?: string
    /** `RefusedWidgetCause` token; also a tag so the Desktop path keeps it. */
    widgetCause?: string
    message?: string
    failedIndex?: number
    intentSource?: string
    boundRootGraphId?: string | null
    visibleRootGraphId?: string
    ownerRootGraphId?: string | null
    ownerResolved?: boolean
    intentGraphRegistered?: boolean
    /** Which caller drove the `'unbound'` code. Undefined for every other code. */
    reason?: UnboundAbortReason
  },
  { shouldReport = true }: { shouldReport?: boolean } = {}
): void {
  const { errorType = `failure_syncing_agent_edit_${kind}`, ...detail } = cause
  const context = {
    ...detail,
    workflowId: cause.workflowId,
    opId: ops[0]?.op_id,
    opIds: ops.map((op) => op.op_id),
    operations: ops.map((op) => op.op)
  }
  if (shouldReport)
    reportError(new Error(errorType), {
      surface: 'agent',
      errorType,
      fingerprint: [errorType],
      level: kind === 'host_rejected' ? 'warning' : 'error',
      tags: {
        tab: api.clientId,
        outcome: kind,
        code: cause.code,
        ...(cause.reason ? { reason: cause.reason } : {}),
        ...(cause.widgetCause ? { widget_cause: cause.widgetCause } : {})
      },
      context
    })
  if (kind === 'mint_divergence' || kind === 'host_rejected') {
    recordDevEvent(kind, context, { level: 'warn' })
  } else {
    recordDevEvent('human_ops_settled', { state: kind, ops })
  }
}
