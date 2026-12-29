const LEGACY_NULLABLE_NODE_KEYS = [
  'inputs',
  'outputs',
  'widgets_values',
  'color',
  'bgcolor',
] as const

/**
 * Drops legacy `null`s that the strict clipboard schema rejects, in place.
 * Older workflows store `slot_index: null` on slots; loading tolerates it, so
 * the nulls survive into later copies and saved workflows.
 */
export function dropLegacyNodeNulls<T extends readonly unknown[]>(nodes: T): T {
  for (const node of nodes) {
    if (!isRecord(node)) continue
    for (const key of LEGACY_NULLABLE_NODE_KEYS) {
      if (node[key] === null) delete node[key]
    }
    dropLegacySlotIndexNulls(node.inputs)
    dropLegacySlotIndexNulls(node.outputs)
  }
  return nodes
}

export function dropLegacySubgraphNulls<T>(subgraph: T): T {
  if (!isRecord(subgraph)) return subgraph
  if (Array.isArray(subgraph.nodes)) dropLegacyNodeNulls(subgraph.nodes)
  dropLegacySlotIndexNulls(subgraph.inputs)
  dropLegacySlotIndexNulls(subgraph.outputs)
  return subgraph
}

/** Normalizes a parsed clipboard payload before `zClipboardItems` validation. */
export function dropLegacyClipboardNulls(payload: unknown): unknown {
  if (!isRecord(payload)) return payload
  if (Array.isArray(payload.nodes)) dropLegacyNodeNulls(payload.nodes)
  if (Array.isArray(payload.subgraphs))
    payload.subgraphs.forEach(dropLegacySubgraphNulls)
  return payload
}

function dropLegacySlotIndexNulls(slots: unknown): void {
  if (!Array.isArray(slots)) return
  for (const slot of slots) {
    if (isRecord(slot) && slot.slot_index === null) delete slot.slot_index
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
