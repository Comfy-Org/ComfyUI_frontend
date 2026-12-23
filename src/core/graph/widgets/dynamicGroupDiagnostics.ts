import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { reportError } from '@comfyorg/telemetry/reportError'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { isCloud } from '@/platform/distribution/types'
import { isHostTelemetryEnabled } from '@/platform/telemetry/hostTelemetryEnabled'
import { isSubgraph } from '@/utils/typeGuardUtil'

type RowOperation = 'add_row' | 'remove_row' | 'remote_apply' | 'remote_remount'

export const MAX_DYNAMIC_GROUP_ROW_RESOURCES = 4096
export const MAX_DYNAMIC_GROUP_ROWS = 256

const rowFieldCounts = new WeakMap<IBaseWidget, number>()
const reported = new Set<string>()
let remoteRowCountNode: LGraphNode | undefined

export function markDynamicGroupController(
  widget: IBaseWidget,
  rowFields: number,
): void {
  rowFieldCounts.set(widget, rowFields)
}

export function isDynamicGroupController(widget: IBaseWidget): boolean {
  return rowFieldCounts.has(widget)
}

export function dynamicGroupRowAllocationBound(widget: IBaseWidget): number {
  const fields = rowFieldCounts.get(widget)
  if (fields === undefined) return 0
  return Math.min(
    MAX_DYNAMIC_GROUP_ROWS,
    Math.floor(MAX_DYNAMIC_GROUP_ROW_RESOURCES / (fields * 3 + 1)),
  )
}

export function isRemoteDynamicGroupRowWrite(node: LGraphNode): boolean {
  return remoteRowCountNode === node
}

export function applyRemoteDynamicGroupRowCount<T>(
  node: LGraphNode,
  write: () => T,
): T {
  const previous = remoteRowCountNode
  remoteRowCountNode = node
  try {
    return write()
  } finally {
    remoteRowCountNode = previous
  }
}

export function reachesDynamicGroupRowCount(
  widget: IBaseWidget,
  value: unknown,
): boolean {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false
  return widget.value === Math.max(widget.options.min ?? 0, Math.trunc(value))
}

function reportRowCount(
  node: LGraphNode,
  operation: RowOperation,
  counts: { requested: number | null; actual: number },
  report: {
    message: string
    errorType: string
    surface: 'graph' | 'agent'
    level?: 'warning'
    tags?: Record<string, string>
  },
): void {
  const key = `${report.errorType}:${node.type}:${operation}`
  if (!(isCloud || isHostTelemetryEnabled()) || reported.has(key)) return
  reported.add(key)
  reportError(new Error(report.message), {
    errorType: report.errorType,
    surface: report.surface,
    level: report.level,
    tags: {
      ...report.tags,
      node_type: node.type,
      operation,
      in_subgraph: isSubgraph(node.graph),
    },
    context: counts,
  })
}

export function reportDynamicGroupRowRefusal(
  node: LGraphNode,
  operation: 'add_row' | 'remove_row',
  requested: number,
  actual: number,
): void {
  if (isRemoteDynamicGroupRowWrite(node)) return
  reportRowCount(
    node,
    operation,
    { requested, actual },
    {
      message: 'Refused a DynamicGroup row change',
      errorType: 'failure_resizing_dynamic_group_rows',
      surface: 'graph',
      level: 'warning',
    },
  )
}

export function reportRemoteDynamicGroupRowMismatch(
  node: LGraphNode,
  requested: unknown,
  actual: number,
  tags: Record<string, string>,
  operation: 'remote_apply' | 'remote_remount' = 'remote_apply',
): void {
  reportRowCount(
    node,
    operation,
    { requested: typeof requested === 'number' ? requested : null, actual },
    {
      message: 'Remote DynamicGroup row count did not apply',
      errorType: 'agent_graph_dynamic_group_rows_mismatch',
      surface: 'agent',
      tags,
    },
  )
}
