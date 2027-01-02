import type { Op } from '@comfyorg/comfy-multi-player'

import type { GraphOperation } from './graphOperations'
import type { OpsResultView } from './opSender'
import { WIDGET_WRITE_REJECTION_CODES, rejectedOp } from './rejectedOpNotice'

type WidgetWrite = Pick<
  Extract<GraphOperation, { op: 'set_widget' }>,
  'node_id' | 'widget' | 'path' | 'inner_widget'
>

// Same address the applier resolves: an interior write is its host path plus
// `inner_widget`; a top-level write is node plus widget.
function addressKey(write: WidgetWrite): string {
  if (write.path != null)
    return JSON.stringify([write.path.map(String), write.inner_widget])
  return JSON.stringify([null, String(write.node_id), write.widget])
}

/**
 * Widget writes the doc host refused, per workflow, until re-subscribe or
 * reset. Every refusal code blocks the address, never one value: the host
 * refuses these without reading the value (`widget_out_of_range` is an
 * interior positional index past the node's layout).
 */
export function createRefusedWidgetWrites() {
  const refused = new Map<string, Set<string>>()
  // Subscription generation each in-flight set_widget was last sent under,
  // so a refusal of a batch sent before a re-subscribe is not carried over.
  const sentIn = new Map<string, number>()
  let generation = 0

  function forget(ops: readonly Pick<Op, 'op_id'>[]): void {
    for (const op of ops) sentIn.delete(op.op_id)
  }

  return {
    sent(ops: readonly { op_id: string; op?: unknown }[]): void {
      for (const op of ops)
        if (op.op === 'set_widget') sentIn.set(op.op_id, generation)
    },
    record(
      workflowId: string,
      ops: readonly Op[],
      result: OpsResultView,
    ): void {
      const { failed } = result
      const op = failed && rejectedOp(ops, failed)
      const sentUnder = op && sentIn.get(op.op_id)
      forget(ops)
      if (result.ok || failed === undefined) return
      if (!WIDGET_WRITE_REJECTION_CODES.has(failed.code)) return
      if (op?.op !== 'set_widget') return
      if (sentUnder !== undefined && sentUnder !== generation) return
      const keys = refused.get(workflowId) ?? new Set<string>()
      keys.add(addressKey(op))
      refused.set(workflowId, keys)
    },
    forget,
    refuses(workflowId: string | null, operation: GraphOperation): boolean {
      if (workflowId === null || operation.op !== 'set_widget') return false
      return refused.get(workflowId)?.has(addressKey(operation)) ?? false
    },
    clear(workflowId?: string): void {
      generation++
      if (workflowId === undefined) refused.clear()
      else refused.delete(workflowId)
    },
  }
}
