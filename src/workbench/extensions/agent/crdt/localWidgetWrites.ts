import { isEqual } from 'es-toolkit'

import type { GraphOperation } from './graphOperations'

type SetWidgetOp = Extract<GraphOperation, { op: 'set_widget' }>

export class LocalWidgetWrites {
  private readonly pending = new Map<string, unknown>()
  private readonly turnedAway = new Set<string>()

  note(operations: readonly GraphOperation[]): void {
    for (const op of topLevelSetWidgetOps(operations)) {
      this.pending.set(registerKey(op.node_id, op.widget), op.value)
    }
  }

  settle<T extends GraphOperation>(operations: readonly T[]): T[] {
    return operations.filter(
      (op) =>
        isTopLevelSetWidget(op) &&
        this.lift(registerKey(op.node_id, op.widget), op.value) &&
        this.turnedAway.delete(registerKey(op.node_id, op.widget)),
    )
  }

  settleAgainst(docValue: (nodeId: string, widget: string) => unknown): void {
    for (const key of Array.from(this.pending.keys())) {
      const [nodeId, widget] = splitKey(key)
      if (this.lift(key, docValue(nodeId, widget))) this.turnedAway.delete(key)
    }
  }

  holds(nodeId: string, widget: string, docValue: unknown): boolean {
    const key = registerKey(nodeId, widget)
    if (!this.pending.has(key)) return false
    if (this.lift(key, docValue)) {
      this.turnedAway.delete(key)
      return false
    }
    this.turnedAway.add(key)
    return true
  }

  clear(): void {
    this.pending.clear()
    this.turnedAway.clear()
  }

  private lift(key: string, value: unknown): boolean {
    if (!this.pending.has(key) || !isEqual(this.pending.get(key), value))
      return false
    this.pending.delete(key)
    return true
  }
}

function isTopLevelSetWidget(op: GraphOperation): op is SetWidgetOp {
  return op.op === 'set_widget' && op.path == null
}

function topLevelSetWidgetOps(
  operations: readonly GraphOperation[],
): SetWidgetOp[] {
  return operations.filter(isTopLevelSetWidget)
}

const KEY_SEPARATOR = '\u0000'

function registerKey(nodeId: string | number, widget: string): string {
  return `${String(nodeId)}${KEY_SEPARATOR}${widget}`
}

function splitKey(key: string): [nodeId: string, widget: string] {
  const at = key.indexOf(KEY_SEPARATOR)
  return [key.slice(0, at), key.slice(at + KEY_SEPARATOR.length)]
}
