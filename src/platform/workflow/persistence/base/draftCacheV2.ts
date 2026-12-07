/**
 * V2 Draft Cache - Pure functions for draft index manipulation.
 *
 * This module provides immutable operations on the draft index structure.
 * All functions return new objects rather than mutating inputs.
 */

import type { DraftEntryMeta, DraftIndexV2 } from './draftTypes'
import { MAX_DRAFTS, STALE_DRAFT_AGE_MS } from './draftTypes'
import { hashPath } from './hashUtil'

/**
 * @returns `path`'s existing draft key, otherwise one absent from `index.entries`.
 */
export function resolveDraftKey(index: DraftIndexV2, path: string): string {
  const existing = Object.entries(
    index.entries as Record<string, unknown>
  ).find(
    ([, entry]) =>
      typeof entry === 'object' &&
      entry !== null &&
      'path' in entry &&
      entry.path === path
  )?.[0]
  if (existing !== undefined) return existing

  const hash = hashPath(path)
  const taken = (key: string) => Object.hasOwn(index.entries, key)
  if (!taken(hash)) return hash
  let key = `${hash}:${path}`
  for (let suffix = 2; taken(key); suffix++) key = `${hash}:${path}:${suffix}`
  return key
}

/** Adopts the stored slot for `path` and preserves owners of colliding keys. */
export function adoptContendedSlot(
  cached: DraftIndexV2,
  stored: DraftIndexV2 | null,
  path: string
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
      storedByKey[cachedKey]
    )
    return {
      ...index,
      order: touchOrder(index.order, storedKey),
      entries: { ...index.entries, [storedKey]: storedOwner }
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
      owner
    )
  }
}

function reconcilePreviousSlot(
  index: DraftIndexV2,
  key: string,
  path: string,
  owner: DraftEntryMeta | undefined
): DraftIndexV2 {
  if (owner) return retainSlotOwner(index, key, owner)
  if (index.entries[key]?.path === path) return removeKeys(index, [key])
  return index
}

function retainSlotOwner(
  index: DraftIndexV2,
  key: string,
  owner: DraftEntryMeta
): DraftIndexV2 {
  return {
    ...index,
    order: index.order.includes(key) ? index.order : [...index.order, key],
    entries: { ...index.entries, [key]: owner }
  }
}

/**
 * Creates an empty draft index.
 */
export function createEmptyIndex(): DraftIndexV2 {
  return {
    v: 2,
    updatedAt: Date.now(),
    order: [],
    entries: {}
  }
}

/**
 * Moves a draft key to the end of the LRU order (most recently used).
 */
export function touchOrder(order: string[], draftKey: string): string[] {
  const filtered = order.filter((key) => key !== draftKey)
  return [...filtered, draftKey]
}

/**
 * Adds or updates a draft entry in the index.
 * Handles LRU eviction if over the limit.
 *
 * @returns Object with updated index and list of evicted draft keys
 */
export function upsertEntry(
  index: DraftIndexV2,
  path: string,
  meta: Omit<DraftEntryMeta, 'path'>,
  limit: number = MAX_DRAFTS,
  draftKey: string = resolveDraftKey(index, path)
): { index: DraftIndexV2; evicted: string[] } {
  const effectiveLimit = Math.max(1, limit)

  const entries = {
    ...index.entries,
    [draftKey]: { ...meta, path }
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
      entries
    },
    evicted
  }
}

/**
 * Removes a draft entry from the index.
 *
 * @returns Object with updated index and the removed draft key (if any)
 */
export function removeEntry(
  index: DraftIndexV2,
  path: string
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
      entries
    },
    removedKey: draftKey
  }
}

/**
 * Re-points a draft from one path to another (rename operation), keeping its
 * slot. Updates index recency only; callers keep the payload timestamp
 * unchanged.
 *
 * @returns Object with updated index and keys involved, or null when `oldPath`
 * has no draft or `newPath` has its own.
 */
export function moveEntry(
  index: DraftIndexV2,
  oldPath: string,
  newPath: string,
  newName: string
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
          updatedAt: Date.now()
        }
      }
    },
    oldKey: draftKey,
    newKey: draftKey
  }
}

/**
 * Gets the most recently used draft key.
 */
export function getMostRecentKey(index: DraftIndexV2): string | null {
  return index.order.length > 0 ? index.order[index.order.length - 1] : null
}

/**
 * Gets entry metadata by path.
 */
export function getEntryByPath(
  index: DraftIndexV2,
  path: string
): DraftEntryMeta | null {
  const draftKey = resolveDraftKey(index, path)
  return index.entries[draftKey] ?? null
}

/**
 * Removes entries from index that don't have corresponding payloads.
 * Used for index/payload drift recovery.
 *
 * @param index - The draft index
 * @param existingPayloadKeys - Set of draft keys that have payloads in storage
 * @returns Updated index with orphaned entries removed
 */
export function removeOrphanedEntries(
  index: DraftIndexV2,
  existingPayloadKeys: Set<string>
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
    entries
  }
}

export interface DraftEvictionPolicy {
  matchesSaved: (path: string, data: string) => boolean
  isOpen: (path: string) => boolean
}

export interface StoredDraft {
  key: string
  path: string
  updatedAt: number
  data: string
}

/** Drafts equal to their saved file first, then closed drafts stale for 30+ days, oldest first. */
export function rankEvictionCandidates(
  drafts: StoredDraft[],
  now: number,
  { matchesSaved, isOpen }: DraftEvictionPolicy
): string[] {
  const redundant = drafts.filter(({ path, data }) => matchesSaved(path, data))
  const stale = drafts
    .filter(
      (draft) =>
        !redundant.includes(draft) &&
        now - draft.updatedAt > STALE_DRAFT_AGE_MS &&
        !isOpen(draft.path)
    )
    .sort((a, b) => a.updatedAt - b.updatedAt)
  return [...redundant, ...stale].map(({ key }) => key)
}

/** Removes `keys` from the index without touching payloads. */
export function removeKeys(index: DraftIndexV2, keys: string[]): DraftIndexV2 {
  if (keys.length === 0) return index
  const dropped = new Set(keys)
  const entries = { ...index.entries }
  for (const key of dropped) delete entries[key]
  return {
    v: 2,
    updatedAt: Date.now(),
    order: index.order.filter((key) => !dropped.has(key)),
    entries
  }
}
