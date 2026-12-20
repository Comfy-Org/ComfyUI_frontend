import type { DraftEntryMeta, DraftIndexV2 } from './draftTypes'
import { MAX_DRAFTS } from './draftTypes'
import { hashPath } from './hashUtil'

export function resolveDraftKey(index: DraftIndexV2, path: string): string {
  const existing = Object.entries(
    index.entries as Record<string, unknown>,
  ).find(
    ([, entry]) =>
      typeof entry === 'object' &&
      entry !== null &&
      'path' in entry &&
      entry.path === path,
  )?.[0]
  if (existing !== undefined) return existing

  const hash = hashPath(path)
  const taken = (key: string) => Object.hasOwn(index.entries, key)
  if (!taken(hash)) return hash
  let key = `${hash}:${path}`
  for (let suffix = 2; taken(key); suffix++) key = `${hash}:${path}:${suffix}`
  return key
}

export function adoptContendedSlot(
  cached: DraftIndexV2,
  stored: DraftIndexV2 | null,
  path: string,
): DraftIndexV2 {
  if (!stored) return cached

  const storedByKey: Partial<Record<string, DraftEntryMeta>> = stored.entries
  const storedKey = resolveDraftKey(stored, path)
  const storedOwner = storedByKey[storedKey]
  const cachedKey = resolveDraftKey(cached, path)
  if (storedOwner?.path === path && storedKey !== cachedKey) {
    const index = reconcilePreviousSlot(
      cached,
      cachedKey,
      path,
      storedByKey[cachedKey],
    )
    return {
      ...index,
      order: touchOrder(index.order, storedKey),
      entries: { ...index.entries, [storedKey]: storedOwner },
    }
  }

  let index = cached

  for (;;) {
    const draftKey = resolveDraftKey(index, path)
    const owner = storedByKey[draftKey]
    if (!owner || owner.path === path) return index

    index = retainSlotOwner(
      { ...index, updatedAt: Date.now() },
      draftKey,
      owner,
    )
  }
}

function reconcilePreviousSlot(
  index: DraftIndexV2,
  key: string,
  path: string,
  owner: DraftEntryMeta | undefined,
): DraftIndexV2 {
  if (owner) return retainSlotOwner(index, key, owner)
  if (index.entries[key]?.path === path) return removeKeys(index, [key])
  return index
}

function retainSlotOwner(
  index: DraftIndexV2,
  key: string,
  owner: DraftEntryMeta,
): DraftIndexV2 {
  return {
    ...index,
    order: index.order.includes(key) ? index.order : [...index.order, key],
    entries: { ...index.entries, [key]: owner },
  }
}

export function createEmptyIndex(): DraftIndexV2 {
  return {
    v: 2,
    updatedAt: Date.now(),
    order: [],
    entries: {},
  }
}

export function touchOrder(order: string[], draftKey: string): string[] {
  const filtered = order.filter((key) => key !== draftKey)
  return [...filtered, draftKey]
}

export function upsertEntry(
  index: DraftIndexV2,
  path: string,
  meta: Omit<DraftEntryMeta, 'path'>,
  limit: number = MAX_DRAFTS,
  draftKey: string = resolveDraftKey(index, path),
): { index: DraftIndexV2; evicted: string[] } {
  const effectiveLimit = Math.max(1, limit)

  const entries = {
    ...index.entries,
    [draftKey]: { ...meta, path },
  }

  const touchedOrder = touchOrder(index.order, draftKey)
  const evicted: string[] = []

  let evictCount = 0
  while (touchedOrder.length - evictCount > effectiveLimit) {
    const oldest = touchedOrder[evictCount]
    if (oldest && oldest !== draftKey) {
      delete entries[oldest]
      evicted.push(oldest)
    }
    evictCount++
  }

  const finalOrder = touchedOrder.slice(evictCount)

  return {
    index: {
      v: 2,
      updatedAt: Date.now(),
      order: finalOrder,
      entries,
    },
    evicted,
  }
}

export function removeEntry(
  index: DraftIndexV2,
  path: string,
): { index: DraftIndexV2; removedKey: string | null } {
  const draftKey = resolveDraftKey(index, path)

  if (!(draftKey in index.entries)) {
    return { index, removedKey: null }
  }

  const entries = { ...index.entries }
  delete entries[draftKey]

  return {
    index: {
      v: 2,
      updatedAt: Date.now(),
      order: index.order.filter((key) => key !== draftKey),
      entries,
    },
    removedKey: draftKey,
  }
}

export function moveEntry(
  index: DraftIndexV2,
  oldPath: string,
  newPath: string,
  newName: string,
): { index: DraftIndexV2; oldKey: string; newKey: string } | null {
  const entriesByKey: Partial<Record<string, DraftEntryMeta>> = index.entries
  const draftKey = resolveDraftKey(index, oldPath)
  const entry = entriesByKey[draftKey]
  if (!entry) return null

  const occupant = getEntryByPath(index, newPath)
  if (occupant && occupant !== entry) return null

  return {
    index: {
      v: 2,
      updatedAt: Date.now(),
      order: touchOrder(index.order, draftKey),
      entries: {
        ...index.entries,
        [draftKey]: {
          ...entry,
          path: newPath,
          name: newName,
          updatedAt: Date.now(),
        },
      },
    },
    oldKey: draftKey,
    newKey: draftKey,
  }
}

export function getMostRecentKey(index: DraftIndexV2): string | null {
  return index.order.length > 0 ? index.order[index.order.length - 1] : null
}

export function getEntryByPath(
  index: DraftIndexV2,
  path: string,
): DraftEntryMeta | null {
  const draftKey = resolveDraftKey(index, path)
  return index.entries[draftKey] ?? null
}

export function removeOrphanedEntries(
  index: DraftIndexV2,
  existingPayloadKeys: Set<string>,
): DraftIndexV2 {
  const entries: Record<string, DraftEntryMeta> = {}
  const order: string[] = []
  const entriesByKey: Partial<Record<string, DraftEntryMeta>> = index.entries

  for (const key of index.order) {
    const entry = entriesByKey[key]
    if (existingPayloadKeys.has(key) && entry) {
      entries[key] = entry
      order.push(key)
    }
  }

  return {
    v: 2,
    updatedAt: Date.now(),
    order,
    entries,
  }
}

export interface DraftEvictionPolicy {
  matchesSaved: (path: string, data: string) => boolean
  isOpen: (path: string) => boolean
}

export interface StoredDraft {
  key: string
  path: string
  data: string
}

export function selectRedundantDrafts<Draft extends StoredDraft>(
  drafts: Draft[],
  { matchesSaved, isOpen }: DraftEvictionPolicy,
): Draft[] {
  return drafts.filter(
    ({ path, data }) => matchesSaved(path, data) && !isOpen(path),
  )
}

export function removeKeys(index: DraftIndexV2, keys: string[]): DraftIndexV2 {
  if (keys.length === 0) return index
  const dropped = new Set(keys)
  const entries = { ...index.entries }
  for (const key of dropped) delete entries[key]
  return {
    v: 2,
    updatedAt: Date.now(),
    order: index.order.filter((key) => !dropped.has(key)),
    entries,
  }
}
