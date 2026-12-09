import {
  getEntryByPath,
  removeEntry,
  resolveDraftKey,
  upsertEntry
} from './draftCacheV2'
import type { DraftEntryMeta, DraftIndexV2, DraftLineage } from './draftTypes'
import {
  deletePayload,
  readIndex,
  readPayload,
  writeIndex,
  writePayload
} from './storageIO'

/** Reads a single unmigrated project draft from the legacy workspace-only scope. */
export function readLegacyProjectDraft(
  legacyScope: string,
  path: string
): {
  data: string
  name: string
  isTemporary: boolean
  updatedAt: number
  lineage?: DraftLineage
} | null {
  const index = readIndex(legacyScope)
  if (!index) return null
  const entry = getEntryByPath(index, path)
  if (entry?.path !== path) return null
  const draftKey = resolveDraftKey(index, path)
  if (!index.order.includes(draftKey)) return null
  const payload = readPayload(legacyScope, draftKey)
  if (!payload) return null
  return {
    data: payload.data,
    name: entry.name,
    isTemporary: entry.isTemporary,
    updatedAt: payload.updatedAt,
    lineage: payload.lineage
  }
}

/** Removes a single unmigrated project draft from the legacy workspace-only scope. */
export function removeLegacyProjectDraft(
  legacyScope: string,
  path: string
): DraftIndexV2 | null {
  const index = readIndex(legacyScope)
  if (!index) return null
  const { index: nextIndex, removedKey } = removeEntry(index, path)
  if (!removedKey) return null
  deletePayload(legacyScope, removedKey)
  writeIndex(legacyScope, nextIndex)
  return nextIndex
}

function migrateSingleLegacyDraft(
  legacyScope: string,
  projectScope: string,
  legacyKey: string,
  entry: DraftEntryMeta,
  targetIndex: DraftIndexV2
): { targetIndex: DraftIndexV2; removeLegacy: boolean } {
  const legacyPayload = readPayload(legacyScope, legacyKey)
  if (!legacyPayload) return { targetIndex, removeLegacy: true }

  const existingEntry = getEntryByPath(targetIndex, entry.path)
  const targetKey = resolveDraftKey(targetIndex, entry.path)
  const existingPayload = existingEntry
    ? readPayload(projectScope, targetKey)
    : null
  if (existingPayload && existingPayload.updatedAt >= legacyPayload.updatedAt) {
    return { targetIndex, removeLegacy: true }
  }

  if (!writePayload(projectScope, targetKey, legacyPayload)) {
    return { targetIndex, removeLegacy: false }
  }
  const { index: nextTargetIndex } = upsertEntry(
    targetIndex,
    entry.path,
    {
      name: entry.name,
      isTemporary: entry.isTemporary,
      updatedAt: legacyPayload.updatedAt
    },
    Number.POSITIVE_INFINITY,
    targetKey
  )
  if (!writeIndex(projectScope, nextTargetIndex)) {
    if (existingPayload) writePayload(projectScope, targetKey, existingPayload)
    else deletePayload(projectScope, targetKey)
    return { targetIndex, removeLegacy: false }
  }
  return { targetIndex: nextTargetIndex, removeLegacy: true }
}

/** Migrates workspace-scoped `projects/<projectId>/` drafts into the project-scoped index. */
export function migrateLegacyProjectDrafts(
  legacyScope: string,
  projectScope: string,
  projectId: string,
  targetIndex: DraftIndexV2
): { targetIndex: DraftIndexV2; legacyIndex?: DraftIndexV2 } {
  const legacyIndex = readIndex(legacyScope)
  if (!legacyIndex) return { targetIndex }

  const prefix = `projects/${projectId}/`
  const legacyEntries: Partial<Record<string, DraftEntryMeta>> =
    legacyIndex.entries
  const matching = legacyIndex.order
    .map((key) => [key, legacyEntries[key]] as const)
    .filter(
      (pair): pair is readonly [string, DraftEntryMeta] =>
        pair[1] !== undefined && pair[1].path.startsWith(prefix)
    )
  if (matching.length === 0) return { targetIndex }

  let nextTarget = targetIndex
  let nextLegacy = legacyIndex
  let legacyChanged = false

  for (const [legacyKey, entry] of matching) {
    const result = migrateSingleLegacyDraft(
      legacyScope,
      projectScope,
      legacyKey,
      entry,
      nextTarget
    )
    nextTarget = result.targetIndex
    if (!result.removeLegacy) continue
    const freshLegacy = readIndex(legacyScope)
    if (!freshLegacy) continue
    const { index: prunedLegacy, removedKey } = removeEntry(
      freshLegacy,
      entry.path
    )
    if (removedKey && writeIndex(legacyScope, prunedLegacy)) {
      nextLegacy = prunedLegacy
      legacyChanged = true
      deletePayload(legacyScope, removedKey)
    }
  }

  return legacyChanged
    ? { targetIndex: nextTarget, legacyIndex: nextLegacy }
    : { targetIndex: nextTarget }
}
