import { isEqual } from 'es-toolkit'

import type { GraphOperation } from './graphOperations'

type SetWidgetOp = Extract<GraphOperation, { op: 'set_widget' }>

/**
 * The node fields held like widget registers. A replayed frame rewrites a
 * live title from the document, so a rename still on its way to the host
 * would be undone, and its own echo is skipped.
 */
const HELD_NODE_FIELDS: ReadonlySet<string> = new Set(['title'])

/** One pending node field register, such as a root node's title. */
interface FieldRegister {
  nodeId: string
  field: string
}

/** A live interior node: its subgraph definition and its id there. */
export interface InteriorAddress {
  definitionId: string
  nodeId: string
}

/** One pending interior register, addressed by definition and interior node. */
export interface InteriorRegister extends InteriorAddress {
  widget: string
}

/** Resolves an interior write's host path to the live interior it addresses. */
export type ResolveInterior = (
  path: readonly string[],
) => InteriorAddress | null

/**
 * Widget registers, and the node fields in `HELD_NODE_FIELDS`, the live
 * graph has written but the document has not yet caught up on. A register is one last-writer-wins value: a remote frame that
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
  private readonly interiors = new Map<string, InteriorRegister>()
  private readonly fields = new Map<string, FieldRegister>()
  private readonly routes = new Map<string, string>()
  private readonly routeDefinitions = new Map<string, string>()
  private readonly turnedAway = new Set<string>()

  /**
   * An interior write whose path does not resolve to a live interior is not
   * tracked: there is no live widget for a frame to rewind.
   */
  note(
    operations: readonly GraphOperation[],
    resolveInterior?: ResolveInterior,
  ): void {
    for (const op of operations) {
      if (op.op === 'set_node_field') {
        if (!HELD_NODE_FIELDS.has(op.field)) continue
        const register = { nodeId: String(op.node_id), field: op.field }
        const key = fieldKey(register)
        this.pending.set(key, op.value)
        this.fields.set(key, register)
        continue
      }
      if (op.op !== 'set_widget') continue
      if (op.path == null) {
        this.pending.set(registerKey(op.node_id, op.widget), op.value)
        continue
      }
      const address = resolveInterior?.(op.path.map(String))
      if (!address) continue
      const register = { ...address, widget: op.inner_widget }
      const key = interiorKey(register)
      this.pending.set(key, op.value)
      this.interiors.set(key, register)
      this.routes.set(routeKey(op), key)
      this.routeDefinitions.set(routeKey(op), address.definitionId)
    }
  }

  /** Lifts settled holds; returns the ops whose register turned a frame away. */
  settle<T extends GraphOperation>(operations: readonly T[]): T[] {
    return operations.filter((op) => {
      if (op.op === 'set_node_field') {
        const key = fieldKey({ nodeId: String(op.node_id), field: op.field })
        return (
          this.fields.has(key) &&
          this.lift(key, op.value) &&
          this.turnedAway.delete(key)
        )
      }
      if (op.op !== 'set_widget') return false
      const key =
        op.path == null
          ? registerKey(op.node_id, op.widget)
          : this.routes.get(routeKey(op))
      return (
        key !== undefined &&
        this.lift(key, op.value) &&
        this.turnedAway.delete(key)
      )
    })
  }

  settleAgainst(
    docValue: (nodeId: string, widget: string) => unknown,
    interiorValue?: (register: InteriorRegister) => unknown,
    fieldValue?: (nodeId: string, field: string) => unknown,
  ): void {
    for (const key of Array.from(this.pending.keys())) {
      const field = this.fields.get(key)
      if (field) {
        if (fieldValue && this.lift(key, fieldValue(field.nodeId, field.field)))
          this.turnedAway.delete(key)
        continue
      }
      const interior = this.interiors.get(key)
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

  /** `holds` for node field `field` of root node `nodeId`, such as its title. */
  holdsField(nodeId: string, field: string, docValue: unknown): boolean {
    return this.holdsKey(fieldKey({ nodeId, field }), docValue)
  }

  /** `holds` for the interior widget `widget` of live interior `address`. */
  holdsInterior(
    address: InteriorAddress,
    widget: string,
    docValue: unknown,
  ): boolean {
    return this.holdsKey(interiorKey({ ...address, widget }), docValue)
  }

  /** The definition interior write `op` reached when it was noted. */
  notedDefinition(op: GraphOperation): string | undefined {
    if (op.op !== 'set_widget' || op.path == null) return undefined
    return this.routeDefinitions.get(routeKey(op))
  }

  /**
   * Drops every in-flight write to live interior `address`. A node the
   * document deleted takes its edits with it, and a later node built under
   * the same live id is a different node that must not inherit them.
   */
  releaseInterior({ definitionId, nodeId }: InteriorAddress): void {
    for (const [key, register] of Array.from(this.interiors)) {
      if (register.definitionId !== definitionId || register.nodeId !== nodeId)
        continue
      this.pending.delete(key)
      this.interiors.delete(key)
      this.turnedAway.delete(key)
      for (const [route, routed] of Array.from(this.routes))
        if (routed === key) this.routes.delete(route)
    }
  }

  clear(): void {
    this.pending.clear()
    this.interiors.clear()
    this.fields.clear()
    this.routes.clear()
    this.routeDefinitions.clear()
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
    this.fields.delete(key)
    if (this.interiors.delete(key)) {
      for (const [route, register] of Array.from(this.routes))
        if (register === key) this.routes.delete(route)
    }
    return true
  }
}

function interiorKey({ definitionId, nodeId, widget }: InteriorRegister) {
  return JSON.stringify(['interior', definitionId, nodeId, widget])
}

function fieldKey({ nodeId, field }: FieldRegister) {
  return JSON.stringify(['field', nodeId, field])
}

function routeKey(op: Extract<SetWidgetOp, { inner_widget: string }>) {
  return JSON.stringify([op.path.map(String), op.inner_widget])
}

const KEY_SEPARATOR = '\u0000'

function registerKey(nodeId: string | number, widget: string): string {
  return `${String(nodeId)}${KEY_SEPARATOR}${widget}`
}

function splitKey(key: string): [nodeId: string, widget: string] {
  const at = key.indexOf(KEY_SEPARATOR)
  return [key.slice(0, at), key.slice(at + KEY_SEPARATOR.length)]
}
