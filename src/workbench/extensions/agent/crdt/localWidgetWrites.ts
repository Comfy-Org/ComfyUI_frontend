import { isEqual } from 'es-toolkit'

import type { GraphOperation } from './graphOperations'

type SetWidgetOp = Extract<GraphOperation, { op: 'set_widget' }>

/**
 * Widget registers the live graph has written but the document has not yet
 * caught up on. A register is one last-writer-wins value: a remote frame that
 * writes it while a local write is still in flight holds the value the host
 * built before that write reached it, so applying the frame would rewind the
 * widget and lose what was typed since. Such a frame is held back until the
 * document holds the local value, or the write settles without reaching the
 * document (host skipped or refused it, lineage broke).
 *
 * Only the latest local value per register is kept: an older in-flight write
 * settling (its echo, its ack) does not lift the hold while a newer one is
 * still out.
 */
export class LocalWidgetWrites {
  private readonly pending = new Map<string, unknown>()
  private readonly interiorPaths = new Map<
    string,
    Extract<SetWidgetOp, { inner_widget: string }>
  >()
  private readonly turnedAway = new Set<string>()

  note(operations: readonly GraphOperation[]): void {
    for (const op of operations) {
      if (op.op !== 'set_widget') continue
      const key = setWidgetKey(op)
      this.pending.set(key, op.value)
      if (op.path != null) this.interiorPaths.set(key, op)
    }
  }

  /** Lifts settled holds; returns the ops whose register turned a frame away. */
  settle<T extends GraphOperation>(operations: readonly T[]): T[] {
    return operations.filter((op) => {
      if (op.op !== 'set_widget') return false
      const key = setWidgetKey(op)
      return this.lift(key, op.value) && this.turnedAway.delete(key)
    })
  }

  settleAgainst(
    docValue: (nodeId: string, widget: string) => unknown,
    interiorValue?: (op: SetWidgetOp) => unknown,
  ): void {
    for (const key of Array.from(this.pending.keys())) {
      const interior = this.interiorPaths.get(key)
      if (interior) {
        if (interiorValue && this.lift(key, interiorValue(interior)))
          this.turnedAway.delete(key)
        continue
      }
      const [nodeId, widget] = splitKey(key)
      if (this.lift(key, docValue(nodeId, widget))) this.turnedAway.delete(key)
    }
  }

  /**
   * True while a local write to the register is in flight and `docValue` is
   * not it. A matching value settles the write and lets the frame through.
   */
  holds(nodeId: string, widget: string, docValue: unknown): boolean {
    return this.holdsKey(registerKey(nodeId, widget), docValue)
  }

  holdsInterior(
    reaches: (path: readonly string[]) => boolean,
    widget: string,
    docValue: unknown,
  ): boolean {
    let held = false
    for (const [key, register] of Array.from(this.interiorPaths)) {
      if (register.widget !== widget || !reaches(register.path)) continue
      if (this.holdsKey(key, docValue)) held = true
    }
    return held
  }

  clear(): void {
    this.pending.clear()
    this.interiorPaths.clear()
    this.turnedAway.clear()
  }

  private holdsKey(key: string, docValue: unknown): boolean {
    if (!this.pending.has(key)) return false
    if (this.lift(key, docValue)) {
      this.turnedAway.delete(key)
      return false
    }
    this.turnedAway.add(key)
    return true
  }

  private lift(key: string, value: unknown): boolean {
    if (!this.pending.has(key) || !isEqual(this.pending.get(key), value))
      return false
    this.pending.delete(key)
    this.interiorPaths.delete(key)
    return true
  }
}

function setWidgetKey(op: SetWidgetOp): string {
  if (op.path == null) return registerKey(op.node_id, op.widget)
  return `${INTERIOR_PREFIX}${registerKey(op.path.join(KEY_SEPARATOR), op.widget)}`
}

const KEY_SEPARATOR = '\u0000'
const INTERIOR_PREFIX = `interior${KEY_SEPARATOR}`

function registerKey(nodeId: string | number, widget: string): string {
  return `${String(nodeId)}${KEY_SEPARATOR}${widget}`
}

function splitKey(key: string): [nodeId: string, widget: string] {
  const at = key.indexOf(KEY_SEPARATOR)
  return [key.slice(0, at), key.slice(at + KEY_SEPARATOR.length)]
}
