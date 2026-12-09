import {
  getEntryByPath,
  removeEntry,
  resolveDraftKey,
  upsertEntry
} from './draftCacheV2'
import type { DraftEntryMeta, DraftIndexV2 } from './draftTypes'
import {
  deletePayload,
  readIndex,
  readPayload,
  writeIndex,
  writePayload
} from './storageIO'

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
    const { index: prunedLegacy, removedKey } = removeEntry(
      nextLegacy,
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
