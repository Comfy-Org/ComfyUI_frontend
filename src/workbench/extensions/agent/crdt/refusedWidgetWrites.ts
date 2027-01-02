import type { Op } from '@comfyorg/comfy-multi-player'

import type { GraphOperation } from './graphOperations'
import type { OpsResultView } from './opSender'
import { WIDGET_WRITE_REJECTION_CODES, rejectedOp } from './rejectedOpNotice'

type WidgetWrite = Pick<
  Extract<GraphOperation, { op: 'set_widget' }>,
  'node_id' | 'widget' | 'path' | 'value'
>

/**
 * `widget_out_of_range` refuses the value, not the widget: a later, valid
 * value for the same widget must still be sent. Every other widget-write code
 * refuses the address, so any value for it would be refused the same way.
 */
const VALUE_REFUSAL = 'widget_out_of_range'

function addressKey(write: WidgetWrite): string {
  return JSON.stringify([
    write.path ?? null,
    String(write.node_id),
    write.widget,
  ])
}

function valueKey(write: WidgetWrite): string {
  return JSON.stringify([addressKey(write), write.value ?? null])
}

/**
 * Widget writes the doc host already refused, per workflow, so the tab stops
 * re-sending them (BE-29481: one Desktop tab re-sent a refused write ~110k
 * times in an hour). The block lasts until the document is re-subscribed or
 * reset, since either can change what the host accepts.
 */
export function createRefusedWidgetWrites() {
  const refused = new Map<string, Set<string>>()

  return {
    record(
      workflowId: string,
      ops: readonly Op[],
      result: OpsResultView,
    ): void {
      const { failed } = result
      if (result.ok || failed === undefined) return
      if (!WIDGET_WRITE_REJECTION_CODES.has(failed.code)) return
      const op = rejectedOp(ops, failed)
      if (op?.op !== 'set_widget') return
      const keys = refused.get(workflowId) ?? new Set<string>()
      keys.add(failed.code === VALUE_REFUSAL ? valueKey(op) : addressKey(op))
      refused.set(workflowId, keys)
    },
    refuses(workflowId: string | null, operation: GraphOperation): boolean {
      if (workflowId === null || operation.op !== 'set_widget') return false
      const keys = refused.get(workflowId)
      if (!keys) return false
      return keys.has(addressKey(operation)) || keys.has(valueKey(operation))
    },
    clear(workflowId?: string): void {
      if (workflowId === undefined) refused.clear()
      else refused.delete(workflowId)
    },
  }
}
