import { isEqual } from 'es-toolkit'

import type { GraphOperation } from './graphOperations'

type SetWidgetOp = Extract<GraphOperation, { op: 'set_widget' }>

export class LocalWidgetWrites {
  private readonly pending = new Map<string, unknown>()

  note(operations: readonly GraphOperation[]): void {
    for (const op of topLevelSetWidgetOps(operations)) {
      this.pending.set(registerKey(op.node_id, op.widget), op.value)
    }
  }

  settle(operations: readonly GraphOperation[]): void {
    for (const op of topLevelSetWidgetOps(operations)) {
      this.holds(String(op.node_id), op.widget, op.value)
    }
  }

  settleAgainst(docValue: (nodeId: string, widget: string) => unknown): void {
    for (const key of Array.from(this.pending.keys())) {
      const [nodeId, widget] = splitKey(key)
      this.holds(nodeId, widget, docValue(nodeId, widget))
    }
  }

  holds(nodeId: string, widget: string, docValue: unknown): boolean {
    const key = registerKey(nodeId, widget)
    if (!this.pending.has(key)) return false
    if (!isEqual(this.pending.get(key), docValue)) return true
    this.pending.delete(key)
    return false
  }

  clear(): void {
    this.pending.clear()
  }
}

function topLevelSetWidgetOps(
  operations: readonly GraphOperation[]
): SetWidgetOp[] {
  return operations.filter(
    (op): op is SetWidgetOp => op.op === 'set_widget' && op.path == null
  )
}

const KEY_SEPARATOR = '\u0000'

function registerKey(nodeId: string | number, widget: string): string {
  return `${String(nodeId)}${KEY_SEPARATOR}${widget}`
}

function splitKey(key: string): [nodeId: string, widget: string] {
  const at = key.indexOf(KEY_SEPARATOR)
  return [key.slice(0, at), key.slice(at + KEY_SEPARATOR.length)]
}
