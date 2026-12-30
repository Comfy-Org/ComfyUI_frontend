const LEGACY_NULLABLE_NODE_KEYS = [
  'inputs',
  'outputs',
  'widgets_values',
  'color',
  'bgcolor',
] as const

/** Drops legacy `null`s the strict clipboard schema rejects, in place. */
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
  normalizeLegacyGroupIds(subgraph.groups)
  const fields: Record<string, unknown> = subgraph
  if (Array.isArray(fields.links))
    fields.links = dropLegacyLinkNulls(fields.links)
  return subgraph
}

const LINK_ENDPOINT_KEYS = [
  'id',
  'origin_id',
  'origin_slot',
  'target_id',
  'target_slot',
] as const

/**
 * Drops legacy object links with a `null` id or endpoint (they cannot be
 * wired) and defaults a `null` type to `*`. Array-form links are left alone.
 */
export function dropLegacyLinkNulls<T>(links: T[]): T[] {
  return links.filter((link) => {
    if (!isRecord(link)) return true
    const fields: Record<string, unknown> = link
    if (LINK_ENDPOINT_KEYS.some((key) => fields[key] === null)) return false
    if (fields.type === null) fields.type = '*'
    return true
  })
}

/** Normalizes a parsed clipboard payload before `zClipboardItems` validation. */
export function dropLegacyClipboardNulls(payload: unknown): unknown {
  if (!isRecord(payload)) return payload
  if (Array.isArray(payload.nodes)) dropLegacyNodeNulls(payload.nodes)
  normalizeLegacyGroupIds(payload.groups)
  if (Array.isArray(payload.links))
    payload.links = dropLegacyLinkNulls(payload.links)
  if (Array.isArray(payload.subgraphs))
    payload.subgraphs.forEach(dropLegacySubgraphNulls)
  return payload
}

/**
 * Legacy saves can carry string group ids. Numeric strings become numbers;
 * any other non-number id is dropped so a fresh id is minted on insert.
 */
export function normalizeLegacyGroupIds(groups: unknown): void {
  if (!Array.isArray(groups)) return
  for (const group of groups) {
    if (!isRecord(group) || typeof group.id === 'number') continue
    if (typeof group.id === 'string' && /^\d+$/.test(group.id)) {
      group.id = Number(group.id)
    } else {
      delete group.id
    }
  }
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
