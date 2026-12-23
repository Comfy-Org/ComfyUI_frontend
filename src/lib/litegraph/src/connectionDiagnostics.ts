import type { LGraph } from '@comfyorg/graph-model/entityRegistry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'

const reportedSlotRefusals = new WeakMap<LGraph, Set<string>>()

export function refuseConnection(
  message: string,
  context: NonNullable<ReportErrorOptions['context']>,
  graph?: LGraph,
): null {
  if (graph) {
    const seen = reportedSlotRefusals.get(graph) ?? new Set<string>()
    if (seen.has(message)) return null
    seen.add(message)
    reportedSlotRefusals.set(graph, seen)
  }
  reportError(new Error(message), {
    errorType: 'error_connecting_node',
    surface: 'graph',
    context,
  })
  return null
}
