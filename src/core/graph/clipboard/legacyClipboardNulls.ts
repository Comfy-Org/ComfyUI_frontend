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
  normalizeLegacyGroupIds(subgraph.groups, { fillMissing: true })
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
 * Rewrites non-number group ids (and missing ids when `fillMissing`): unused
 * numeric strings become numbers, the rest take the lowest unused id.
 */
export function normalizeLegacyGroupIds(
  groups: unknown,
  { fillMissing = false }: { fillMissing?: boolean } = {},
): void {
  if (!Array.isArray(groups)) return
  const records = groups.filter(isRecord)
  const used = new Set(records.map((group) => group.id).filter(isNumber))
  const pending = records.filter(
    (group) => !isNumber(group.id) && (fillMissing || group.id !== undefined),
  )
  let next = 1
  for (const group of pending) {
    let id = parseNumericId(group.id)
    if (id === undefined || used.has(id)) {
      while (used.has(next)) next++
      id = next
    }
    group.id = id
    used.add(id)
  }
}

function parseNumericId(value: unknown): number | undefined {
  return typeof value === 'string' && /^\d+$/.test(value)
    ? Number(value)
    : undefined
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number'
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
