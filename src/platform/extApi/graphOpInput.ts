import { z } from 'zod'

import { isSavableJsonValue } from './schema'
import type {
  DocumentUid,
  GraphOp,
  GraphScopeId,
  GroupId,
  JsonValue,
  LinkId,
  NodeId,
  PendingNodeId,
  WidgetId
} from './types'

// Only the wire representation is checked here. The document resolves each
// opaque ID, including temporary IDs, during preflight.
function isId(value: unknown): value is string {
  return typeof value === 'string'
}

const nodeId = z.custom<NodeId | PendingNodeId>(isId)
const groupId = z.custom<GroupId>(isId)
const graphId = z.custom<GraphScopeId>(isId).optional()
const text = z.string()
const title = text.optional()
const color = text.nullish()
const position = z.strictObject({ x: z.number(), y: z.number() })
const size = z.strictObject({
  width: z.number().nonnegative(),
  height: z.number().nonnegative()
})
const bounds = position.extend(size.shape)
const slot = z.union([
  z.strictObject({ slot: text, occurrence: z.int().nonnegative().optional() }),
  z.strictObject({ index: z.int().nonnegative() })
])
const endpoint = z.strictObject({ nodeId, slot })
const slotPatch = z.strictObject({
  name: text.optional(),
  label: text.nullish(),
  type: text.optional()
})
// A record parser that drops keys such as __proto__ would turn an invalid
// widget edit into a successful empty patch. Preserve keys for preflight.
const value = z.custom<JsonValue>((input) => isSavableJsonValue(input))
const fields = z.custom<Readonly<Record<string, JsonValue>>>(
  (input) =>
    input !== null &&
    typeof input === 'object' &&
    !Array.isArray(input) &&
    !Object.hasOwn(input, '__proto__') &&
    isSavableJsonValue(input)
)

const operation = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('addNode'),
    graphId,
    type: text,
    title,
    position: position.optional(),
    tempId: text.optional()
  }),
  z.strictObject({ op: z.literal('removeNode'), nodeId }),
  z.strictObject({
    op: z.literal('setNodeFields'),
    nodeId,
    title,
    color,
    bgColor: color,
    mode: z.enum(['always', 'never', 'bypass']).optional(),
    collapsed: z.boolean().optional(),
    pinned: z.boolean().optional()
  }),
  z.strictObject({
    op: z.literal('moveNodes'),
    moves: z.array(z.strictObject({ nodeId, position }))
  }),
  z.strictObject({
    op: z.literal('resizeNodes'),
    resizes: z.array(z.strictObject({ nodeId, size }))
  }),
  z.strictObject({ op: z.literal('setWidgetValues'), nodeId, values: fields }),
  z.strictObject({ op: z.literal('addInput'), nodeId, name: text, type: text }),
  z.strictObject({
    op: z.literal('addOutput'),
    nodeId,
    name: text,
    type: text
  }),
  z.strictObject({ op: z.literal('removeInput'), nodeId, slot }),
  z.strictObject({ op: z.literal('removeOutput'), nodeId, slot }),
  z.strictObject({
    op: z.literal('patchSlot'),
    nodeId,
    side: z.enum(['input', 'output']),
    slot,
    patch: slotPatch
  }),
  z.strictObject({
    op: z.literal('connect'),
    source: endpoint,
    target: endpoint
  }),
  z.strictObject({
    op: z.literal('disconnect'),
    linkId: z.custom<LinkId>(isId).optional(),
    target: endpoint.optional()
  }),
  z.strictObject({
    op: z.literal('addGroup'),
    graphId,
    title: text,
    bounds,
    color: text.optional()
  }),
  z.strictObject({ op: z.literal('removeGroup'), groupId }),
  z.strictObject({
    op: z.literal('setGroupBounds'),
    groupId,
    bounds,
    title,
    color
  }),
  z.strictObject({
    op: z.literal('setComponent'),
    componentKey: text,
    targetId: z.custom<NodeId | PendingNodeId | WidgetId | DocumentUid>(isId),
    value: z.unknown()
  }),
  z.strictObject({ op: z.literal('deleteLegacyProperty'), nodeId, key: text }),
  z.strictObject({ op: z.literal('setProperty'), nodeId, name: text, value }),
  z.strictObject({ op: z.literal('removeWidget'), nodeId, name: text }),
  z.strictObject({
    op: z.literal('setWidgetOptions'),
    nodeId,
    name: text,
    patch: fields
  })
])

/** Unwrap reactive records and read each pack field once, preserving keys for preflight. */
export function snapshotEditInput(input: unknown): unknown {
  const copies = new WeakMap<object, unknown>()
  function copy(item: unknown): unknown {
    if (item === null || typeof item !== 'object') return item
    if (copies.has(item)) return copies.get(item)
    if (Array.isArray(item)) {
      const result: unknown[] = []
      copies.set(item, result)
      for (const child of item) result.push(copy(child))
      return result
    }
    const proto = Object.getPrototypeOf(item)
    if (proto !== null && proto !== Object.prototype) return item
    const result = {}
    copies.set(item, result)
    for (const [key, field] of Object.entries(item)) {
      Object.defineProperty(result, key, {
        value: copy(field),
        enumerable: true,
        writable: true,
        configurable: true
      })
    }
    return result
  }
  return copy(input)
}

/** Take ownership of values before the first operation runs, including reactive pack inputs. */
export function readOperations(
  input: unknown
): readonly GraphOp[] | { failedIndex: number } {
  let index = 0
  try {
    if (!Array.isArray(input)) return { failedIndex: 0 }
    const result: GraphOp[] = []
    const count = input.length
    for (; index < count; index++) {
      const parsed = operation.safeParse(snapshotEditInput(input[index]))
      if (!parsed.success) return { failedIndex: index }
      result.push(parsed.data)
    }
    return result
  } catch {
    // A getter or proxy can fail while reading the pack's list or an operation.
    return { failedIndex: index }
  }
}
