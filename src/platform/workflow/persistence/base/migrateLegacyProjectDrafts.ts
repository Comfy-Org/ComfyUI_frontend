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

interface LegacyPayloadVersion {
  updatedAt: number
  data: string
}

function migrateSingleLegacyDraft(
  legacyScope: string,
  projectScope: string,
  legacyKey: string,
  entry: DraftEntryMeta,
  targetIndex: DraftIndexV2
): {
  targetIndex: DraftIndexV2
  removeLegacy: boolean
  actedVersion?: LegacyPayloadVersion | null
} {
  const legacyPayload = readPayload(legacyScope, legacyKey)
  if (!legacyPayload) {
    return { targetIndex, removeLegacy: true, actedVersion: null }
  }
  const actedVersion: LegacyPayloadVersion = {
    updatedAt: legacyPayload.updatedAt,
    data: legacyPayload.data
  }

  const existingEntry = getEntryByPath(targetIndex, entry.path)
  const targetKey = resolveDraftKey(targetIndex, entry.path)
  const existingPayload = existingEntry
    ? readPayload(projectScope, targetKey)
    : null
  if (existingPayload && existingPayload.updatedAt >= legacyPayload.updatedAt) {
    return { targetIndex, removeLegacy: true, actedVersion }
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
  return { targetIndex: nextTargetIndex, removeLegacy: true, actedVersion }
}

type PruneLegacyOutcome =
  | { status: 'done' }
  | { status: 'pruned'; legacyIndex: DraftIndexV2 }
  | { status: 'changed'; freshKey: string; freshEntry: DraftEntryMeta }

function matchesPayloadVersion(
  freshPayload: { updatedAt: number; data: string } | null,
  actedVersion: LegacyPayloadVersion | null
): boolean {
  if (actedVersion === null) return freshPayload === null
  return (
    freshPayload !== null &&
    freshPayload.updatedAt === actedVersion.updatedAt &&
    freshPayload.data === actedVersion.data
  )
}

function tryPruneUnchangedLegacyEntry(
  legacyScope: string,
  path: string,
  actedVersion: LegacyPayloadVersion | null
): PruneLegacyOutcome {
  const freshLegacy = readIndex(legacyScope)
  if (!freshLegacy) return { status: 'done' }
  const freshEntry = getEntryByPath(freshLegacy, path)
  const freshKey = resolveDraftKey(freshLegacy, path)
  if (!freshEntry || !freshLegacy.order.includes(freshKey)) {
    return { status: 'done' }
  }
  const freshPayload = readPayload(legacyScope, freshKey)
  if (!matchesPayloadVersion(freshPayload, actedVersion)) {
    return { status: 'changed', freshKey, freshEntry }
  }
  const { index: prunedLegacy, removedKey } = removeEntry(freshLegacy, path)
  if (removedKey && writeIndex(legacyScope, prunedLegacy)) {
    deletePayload(legacyScope, removedKey)
    return { status: 'pruned', legacyIndex: prunedLegacy }
  }
  return { status: 'done' }
}

function migrateAndPruneLegacyEntry(
  legacyScope: string,
  projectScope: string,
  legacyKey: string,
  entry: DraftEntryMeta,
  targetIndex: DraftIndexV2
): { targetIndex: DraftIndexV2; legacyIndex?: DraftIndexV2 } {
  let currentKey = legacyKey
  let currentEntry = entry
  let currentTarget = targetIndex

  for (let attempt = 0; attempt < 2; attempt++) {
    const result = migrateSingleLegacyDraft(
      legacyScope,
      projectScope,
      currentKey,
      currentEntry,
      currentTarget
    )
    currentTarget = result.targetIndex
    if (!result.removeLegacy) return { targetIndex: currentTarget }

    const pruneResult = tryPruneUnchangedLegacyEntry(
      legacyScope,
      currentEntry.path,
      result.actedVersion ?? null
    )
    if (pruneResult.status === 'pruned') {
      return {
        targetIndex: currentTarget,
        legacyIndex: pruneResult.legacyIndex
      }
    }
    if (pruneResult.status === 'done') return { targetIndex: currentTarget }
    currentKey = pruneResult.freshKey
    currentEntry = pruneResult.freshEntry
  }

  return { targetIndex: currentTarget }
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
  let nextLegacy: DraftIndexV2 | undefined

  for (const [legacyKey, entry] of matching) {
    const migrated = migrateAndPruneLegacyEntry(
      legacyScope,
      projectScope,
      legacyKey,
      entry,
      nextTarget
    )
    nextTarget = migrated.targetIndex
    if (migrated.legacyIndex) nextLegacy = migrated.legacyIndex
  }

  return nextLegacy
    ? { targetIndex: nextTarget, legacyIndex: nextLegacy }
    : { targetIndex: nextTarget }
}
