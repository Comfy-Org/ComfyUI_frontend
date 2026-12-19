/**
 * V2 Workflow Draft Store
 *
 * Uses per-draft keys in localStorage instead of a single blob.
 * Reclaims only proven redundant drafts on ordinary quota-blocked writes.
 */

import { isEqual } from 'es-toolkit/compat'
import { defineStore } from 'pinia'
import { ref } from 'vue'

import { reportError } from '@comfyorg/telemetry/reportError'
import { useApp } from '@/scripts/appInstance'

import type {
  DraftEvictionPolicy,
  StoredDraft
} from '@/platform/workflow/persistence/base/draftCacheV2'
import type {
  DraftEntryMeta,
  DraftIndexV2,
  DraftLineage,
  DraftPayloadV2
} from '@/platform/workflow/persistence/base/draftTypes'
import {
  adoptContendedSlot,
  createEmptyIndex,
  getEntryByPath,
  moveEntry,
  removeEntry,
  removeKeys,
  removeOrphanedEntries,
  resolveDraftKey,
  selectRedundantDrafts,
  touchOrder,
  upsertEntry
} from '@/platform/workflow/persistence/base/draftCacheV2'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import {
  getWorkflowPersistenceScope,
  getWorkspaceId
} from '@/platform/workflow/persistence/base/storageKeys'
import {
  deleteOrphanPayloads,
  deletePayload,
  getPayloadKeys,
  isStorageAvailable,
  isStorageReadable,
  measureLocalStorage,
  readIndex,
  readPayload,
  rollbackPayload,
  readPayloadRaw,
  writeIndex,
  writePayload,
  writePayloadRaw
} from '@/platform/workflow/persistence/base/storageIO'
import {
  draftPayloadStorage,
  isDraftPayloadStoreReady,
  mirroredPayloadBytes,
  reclaimMirroredPayload
} from '@/platform/workflow/persistence/base/draftPayloadStore'

interface DraftMeta {
  name: string
  isTemporary: boolean
  isModified?: boolean
}

interface SaveDraftOptions {
  evict?: boolean
  minUpdatedAt?: number
  evictionPolicy?: DraftEvictionPolicy
}

interface LoadPersistedWorkflowOptions {
  preferredPath?: string | null
  fallbackToLatestDraft?: boolean
  isCurrent?: () => boolean
}

export const useWorkflowDraftStoreV2 = defineStore('workflowDraftV2', () => {
  // In-memory cache of the index per workspace (synced with localStorage)
  // Key is workspaceId, value is the cached index
  const indexCacheByWorkspace = ref<Record<string, DraftIndexV2>>({})
  const lineageByDraft = new Map<string, DraftLineage | null>()
  const pendingLineageByPath = new Map<string, DraftLineage>()
  const reportedQuotaByDraft = new Set<string>()
  const authSubject = ref<string | null | undefined>(undefined)
  let saveFailureNotified = false
  let persistencePauseDepth = 0

  function scopeWithSubject(baseScope: string): string {
    const subject = authSubject.value
    if (subject === undefined) return baseScope
    return `${encodeURIComponent(subject ?? 'unauthenticated')}:${baseScope}`
  }

  function legacyProjectScopeForPath(path: string): string | null {
    const projectId = currentProjectId()
    if (!projectId || !path.startsWith(`projects/${projectId}/`)) return null
    return scopeWithSubject(getWorkspaceId())
  }

  function readLegacyProjectDraft(
    legacyScope: string,
    path: string
  ): {
    data: string
    name: string
    isTemporary: boolean
    updatedAt: number
    isModified?: boolean
    lineage?: DraftLineage
    protectedFromEviction?: boolean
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
      isModified:
        typeof payload.isModified === 'boolean'
          ? payload.isModified
          : entry.isModified,
      lineage: payload.lineage,
      protectedFromEviction:
        payload.protectedFromEviction || entry.protectedFromEviction
    }
  }

  function removeLegacyDraftIfPresent(path: string): boolean {
    const legacyScope = legacyProjectScopeForPath(path)
    if (!legacyScope) return true
    if (!isStorageAvailable()) return false

    // The old workspace index may be written by a different tab. Do not
    // replace its snapshot merely to remove this project's payload.
    const index = readIndex(legacyScope)
    const cached = getCachedIndex(legacyScope)
    const key =
      index && getEntryByPath(index, path)?.path === path
        ? resolveDraftKey(index, path)
        : undefined
    if (key && !deletePayload(legacyScope, key)) return false
    if (key) {
      lineageByDraft.delete(lineageKey(legacyScope, key))
      reportedQuotaByDraft.delete(lineageKey(legacyScope, key))
    }
    if (cached) {
      const { index: nextCached } = removeEntry(cached, path)
      indexCacheByWorkspace.value[legacyScope] = nextCached
    }
    return true
  }

  /**
   * Gets the current workspace ID fresh (not cached).
   * This ensures operations use the correct workspace after switches.
   */
  function currentWorkspaceId(): string {
    return scopeWithSubject(getWorkflowPersistenceScope())
  }

  function setAuthSubject(subject: string | null | undefined): void {
    authSubject.value = subject
  }

  function lineageKey(workspaceId: string, draftKey: string): string {
    return `${workspaceId}:${draftKey}`
  }

  function payloadFor(
    workspaceId: string,
    draftKey: string,
    path: string,
    data: string,
    updatedAt: number,
    options: {
      isModified?: boolean
      protect: boolean
      storedEntry?: DraftEntryMeta
      legacy?: ReturnType<typeof readLegacyProjectDraft>
    }
  ): DraftPayloadV2 {
    const key = lineageKey(workspaceId, draftKey)
    const { isModified, protect, storedEntry, legacy } = options
    // Older writers do not record recovery protection in the index. Read their
    // payload rather than silently dropping a sticky checkpoint flag. For
    // current writers, the fresh index permits the normal no-copy overwrite.
    const previous =
      !lineageByDraft.has(key) ||
      typeof storedEntry?.protectedFromEviction !== 'boolean'
        ? readPayload(workspaceId, draftKey)
        : null
    if (!lineageByDraft.has(key))
      lineageByDraft.set(key, previous?.lineage ?? null)
    const lineage =
      lineageByDraft.get(key) ??
      pendingLineageByPath.get(lineageKey(workspaceId, path)) ??
      legacy?.lineage
    const protectedFromEviction =
      protect ||
      storedEntry?.protectedFromEviction ||
      previous?.protectedFromEviction ||
      legacy?.protectedFromEviction
    return {
      data,
      updatedAt,
      ...(lineage && { lineage }),
      isModified,
      ...(protectedFromEviction && { protectedFromEviction: true })
    }
  }

  /**
   * Returns true only for the first failure in a continuous persistence-failure
   * episode. localStorage quota/availability is shared by all workflow paths,
   * and a single graph load can invoke both draft-save callers.
   */
  function shouldNotifySaveFailure(): boolean {
    if (saveFailureNotified) return false
    saveFailureNotified = true
    return true
  }

  /** Any successful draft save proves persistence recovered and resets the episode. */
  function markSaveSucceeded(): void {
    saveFailureNotified = false
  }

  /**
   * Temporarily suppresses draft writes initiated by graph-load lifecycle hooks.
   * This is caller-coordination state rather than a storage mutex: lifecycle
   * callers check isPersistencePaused() before invoking the low-level saveDraft
   * primitive. The returned resume function is idempotent and supports nesting.
   */
  function pausePersistence(): () => void {
    persistencePauseDepth++
    let resumed = false
    return () => {
      if (resumed) return
      resumed = true
      persistencePauseDepth = Math.max(0, persistencePauseDepth - 1)
    }
  }

  function isPersistencePaused(): boolean {
    return persistencePauseDepth > 0
  }

  /**
   * Loads the index from localStorage or creates empty.
   */
  function loadIndex(): DraftIndexV2 {
    if (!isDraftPayloadStoreReady()) return createEmptyIndex()
    const workspaceId = currentWorkspaceId()

    // Do not publish a transient empty or partially readable index into the
    // cache while a fence or unavailable backend prevents durable writes.
    if (!isStorageAvailable())
      return readIndex(workspaceId) ?? createEmptyIndex()

    const cached = getCachedIndex(workspaceId)
    if (cached) return cached

    const stored = readIndex(workspaceId)
    if (stored && !isPayloadStoreAuthoritative()) {
      indexCacheByWorkspace.value[workspaceId] = stored
      return stored
    }
    if (stored) {
      // Clean up any index/payload drift
      const payloadKeys = new Set(getPayloadKeys(workspaceId))
      const cleaned = removeOrphanedEntries(stored, payloadKeys)
      indexCacheByWorkspace.value[workspaceId] = cleaned

      // Also clean up orphan payloads
      const indexKeys = new Set(cleaned.order)
      deleteOrphanPayloads(workspaceId, indexKeys)

      return cleaned
    }

    const emptyIndex = createEmptyIndex()
    indexCacheByWorkspace.value[workspaceId] = emptyIndex
    return emptyIndex
  }

  function isPayloadStoreAuthoritative(): boolean {
    return draftPayloadStorage() !== 'indexedDB'
  }

  function pruneMissingPayload(path: string): void {
    if (isPayloadStoreAuthoritative()) pruneCurrentScopeDraft(path)
  }

  function getCachedIndex(workspaceId: string): DraftIndexV2 | null {
    return indexCacheByWorkspace.value[workspaceId] ?? null
  }

  function ownedIndex(workspaceId: string, path: string): DraftIndexV2 {
    return adoptContendedSlot(loadIndex(), readIndex(workspaceId), path)
  }

  function rekeyLineage(
    workspaceId: string,
    fromKey: string,
    toKey: string
  ): void {
    if (fromKey === toKey) return
    const from = lineageKey(workspaceId, fromKey)
    const to = lineageKey(workspaceId, toKey)
    const lineage = lineageByDraft.get(from)
    lineageByDraft.delete(from)
    if (lineage) lineageByDraft.set(to, lineage)
  }

  /**
   * Persists the current index to localStorage.
   */
  function persistIndex(index: DraftIndexV2): boolean {
    const workspaceId = currentWorkspaceId()
    if (!writeIndex(workspaceId, index)) return false
    indexCacheByWorkspace.value[workspaceId] = index
    return true
  }

  /**
   * Write metadata before replacing an indexed payload. A failed index write
   * leaves the previous payload intact without reading or copying it.
   * localStorage.setItem is atomic on failure; only the index needs rollback
   * if the subsequent payload write fails.
   */
  function saveIndexedOverwrite(
    workspaceId: string,
    draftKey: string,
    payload: DraftPayloadV2,
    index: DraftIndexV2,
    newIndex: DraftIndexV2
  ): 'index' | 'payload' | null {
    if (!persistIndex(newIndex)) return 'index'

    let written = false
    let restored = false
    try {
      written = writePayload(workspaceId, draftKey, payload)
    } finally {
      if (!written) {
        try {
          restored = persistIndex(index)
        } finally {
          if (!restored) delete indexCacheByWorkspace.value[workspaceId]
        }
      }
    }
    return written ? null : 'payload'
  }

  function savePayloadBeforeIndex(
    workspaceId: string,
    draftKey: string,
    payload: DraftPayloadV2,
    newIndex: DraftIndexV2
  ): 'index' | 'payload' | null {
    const mirrored = draftPayloadStorage() === 'indexedDB'
    const previous = mirrored ? readPayload(workspaceId, draftKey) : null
    const previousPayload = mirrored
      ? null
      : readPayloadRaw(workspaceId, draftKey)
    if (!writePayload(workspaceId, draftKey, payload)) return 'payload'

    let committed = false
    try {
      committed = persistIndex(newIndex)
    } finally {
      if (!committed && mirrored) {
        rollbackPayload(workspaceId, draftKey, payload, previous)
      } else if (
        !committed &&
        !restoreTargetPayload(workspaceId, draftKey, previousPayload)
      ) {
        delete indexCacheByWorkspace.value[workspaceId]
        console.error(
          '[Workflow Drafts] Failed to restore target payload after index write failure'
        )
      }
    }
    return committed ? null : 'index'
  }

  /**
   * Ordinary saves may reclaim provably redundant drafts after a payload
   * failure. Recovery checkpoints never reclaim another draft.
   */
  function saveDraft(
    path: string,
    data: string,
    meta: DraftMeta,
    { evict = true, minUpdatedAt = 0, evictionPolicy }: SaveDraftOptions = {}
  ): boolean {
    if (!isStorageAvailable() || !isDraftPayloadStoreReady()) return false

    const workspaceId = currentWorkspaceId()
    const updatedAt = Math.max(Date.now(), minUpdatedAt)
    const hadCachedIndex = !!getCachedIndex(workspaceId)
    const cached = evict
      ? loadIndex()
      : (readIndex(workspaceId) ?? createEmptyIndex())
    const stored = readIndex(workspaceId)
    // Quota recovery must not roll back an index to a stale snapshot that
    // omits unrelated entries written by another tab.
    let index = adoptContendedSlot(cached, stored, path)
    if (evict && evictionPolicy && stored) {
      // Preserve cold-start orphan cleanup while taking the latest index as
      // the transaction base, including entries created by other tabs.
      index =
        hadCachedIndex || !isPayloadStoreAuthoritative()
          ? stored
          : removeOrphanedEntries(stored, new Set(getPayloadKeys(workspaceId)))
    }
    const draftKey = resolveDraftKey(index, path)
    if (index !== cached)
      rekeyLineage(workspaceId, resolveDraftKey(cached, path), draftKey)
    const draftId = lineageKey(workspaceId, draftKey)
    const storedEntry = stored?.entries[draftKey]
    // A project may still have its pre-project-scope draft. A first write
    // must not drop its lineage or sticky recovery protection.
    const legacyScope =
      storedEntry?.path === path ? null : legacyProjectScopeForPath(path)
    const legacy = legacyScope
      ? readLegacyProjectDraft(legacyScope, path)
      : null
    // Keep the modification flag with the atomic payload write, rather than
    // publishing a new clean/dirty flag for the old graph if rollback fails.
    const { isModified, ...indexMeta } = meta
    const payload = payloadFor(workspaceId, draftKey, path, data, updatedAt, {
      isModified,
      protect: !evict,
      storedEntry: storedEntry?.path === path ? storedEntry : undefined,
      legacy
    })

    const attempt = (baseIndex: DraftIndexV2) => {
      const { index: newIndex } = upsertEntry(
        baseIndex,
        path,
        {
          ...indexMeta,
          updatedAt,
          protectedFromEviction: payload.protectedFromEviction === true
        },
        Number.POSITIVE_INFINITY,
        draftKey
      )
      // IndexedDB stages the payload until the next microtask. Roll it back
      // before publication if the synchronous index write fails.
      return isPayloadStoreAuthoritative() && getIndexEntry(baseIndex, draftKey)
        ? saveIndexedOverwrite(
            workspaceId,
            draftKey,
            payload,
            baseIndex,
            newIndex
          )
        : savePayloadBeforeIndex(workspaceId, draftKey, payload, newIndex)
    }

    let failure = attempt(index)
    let evictedDrafts = 0
    if (
      failure === 'payload' &&
      evict &&
      isPayloadStoreAuthoritative() &&
      evictionPolicy &&
      getCachedIndex(workspaceId)
    ) {
      const drafts = readStoredDrafts(workspaceId, index, draftKey)
      for (const candidate of selectRedundantDrafts(drafts, evictionPolicy)) {
        if (
          currentWorkspaceId() !== workspaceId ||
          !isStorageAvailable() ||
          !getCachedIndex(workspaceId)
        )
          break
        if (
          !evictionPolicy.matchesSaved(candidate.path, candidate.data) ||
          evictionPolicy.isOpen(candidate.path)
        )
          continue

        if (currentWorkspaceId() !== workspaceId || !isStorageAvailable()) break
        const current = readIndex(workspaceId)
        if (!current || resolveDraftKey(current, path) !== draftKey) break
        const entry = current.entries[candidate.key]
        if (
          entry?.path !== candidate.path ||
          entry.protectedFromEviction ||
          isModifiedDraft(candidate.payload, entry) ||
          !isEqual(readPayload(workspaceId, candidate.key), candidate.payload)
        )
          continue

        if (!deletePayload(workspaceId, candidate.key)) continue
        evictedDrafts++
        lineageByDraft.delete(lineageKey(workspaceId, candidate.key))
        reportedQuotaByDraft.delete(lineageKey(workspaceId, candidate.key))
        index = removeKeys(current, [candidate.key])
        // Commit the reduced index before retrying the incoming write. An
        // incoming index failure must not resurrect the removed entry.
        let committed = false
        try {
          committed = persistIndex(index)
        } finally {
          if (!committed) delete indexCacheByWorkspace.value[workspaceId]
        }
        if (!committed) {
          failure = 'index'
          break
        }
        failure = attempt(index)
        if (failure !== 'payload') break
      }
    }

    if (failure) {
      reportQuotaExhausted(
        draftId,
        index,
        payloadByteSize(payload),
        failure,
        evictedDrafts
      )
      return false
    }

    if (payload.lineage) lineageByDraft.set(draftId, payload.lineage)
    pendingLineageByPath.delete(lineageKey(workspaceId, path))
    reportedQuotaByDraft.delete(draftId)
    markSaveSucceeded()
    return true
  }

  function isModifiedDraft(
    payload: DraftPayloadV2,
    entry: DraftEntryMeta
  ): boolean {
    return typeof payload.isModified === 'boolean'
      ? payload.isModified
      : entry.isModified === true
  }

  function readStoredDrafts(
    workspaceId: string,
    index: DraftIndexV2,
    excludeKey: string
  ): (StoredDraft & { payload: DraftPayloadV2 })[] {
    const stored = readIndex(workspaceId)
    if (!stored) return []
    const storedEntries: Partial<Record<string, DraftEntryMeta>> =
      stored.entries
    const localEntries: Partial<Record<string, DraftEntryMeta>> = index.entries
    return stored.order.flatMap((key) => {
      const entry = storedEntries[key]
      const path = entry?.path
      if (
        key === excludeKey ||
        !entry ||
        !path ||
        localEntries[key]?.path !== path ||
        entry.protectedFromEviction
      )
        return []
      const payload = readPayload(workspaceId, key)
      return payload &&
        !payload.protectedFromEviction &&
        !isModifiedDraft(payload, entry)
        ? [{ key, path, data: payload.data, payload }]
        : []
    })
  }

  async function reclaimDraftSpace({
    path,
    policy,
    isCurrent = () => true
  }: {
    path: string
    policy: DraftEvictionPolicy
    isCurrent?: () => boolean
  }): Promise<boolean> {
    if (draftPayloadStorage() !== 'indexedDB') return false
    const workspaceId = currentWorkspaceId()
    const index = loadIndex()
    const cached = getCachedIndex(workspaceId)
    const stillCurrent = () =>
      currentWorkspaceId() === workspaceId &&
      getCachedIndex(workspaceId) === cached &&
      isCurrent()
    const candidates = readStoredDrafts(
      workspaceId,
      index,
      resolveDraftKey(index, path)
    )
    let reclaimed = false
    for (const candidate of selectRedundantDrafts(candidates, policy)) {
      if (!stillCurrent()) break
      const removed = await reclaimMirroredPayload(
        lineageKey(workspaceId, candidate.key),
        candidate.payload,
        () => {
          const entry = readIndex(workspaceId)?.entries[candidate.key]
          return (
            stillCurrent() &&
            entry?.path === candidate.path &&
            !entry.isTemporary &&
            !entry.protectedFromEviction &&
            !isModifiedDraft(candidate.payload, entry) &&
            !policy.isOpen(candidate.path) &&
            policy.matchesSaved(candidate.path, candidate.data)
          )
        }
      )
      reclaimed ||= removed
    }
    return stillCurrent() && reclaimed
  }

  function restoreTargetPayload(
    workspaceId: string,
    draftKey: string,
    previousPayload: string | null
  ): boolean {
    if (previousPayload === null) {
      return deletePayload(workspaceId, draftKey)
    }

    try {
      if (writePayloadRaw(workspaceId, draftKey, previousPayload)) return true
    } catch (error) {
      console.error(
        '[Workflow Drafts] Failed to restore target payload directly',
        error
      )
    }

    // Replacing a larger failed payload can itself hit quota. Removing the
    // uncommitted replacement first frees its bytes before retrying the exact
    // previous payload.
    if (!deletePayload(workspaceId, draftKey)) return false

    try {
      return writePayloadRaw(workspaceId, draftKey, previousPayload)
    } catch (error) {
      console.error(
        '[Workflow Drafts] Failed to restore target payload after cleanup',
        error
      )
      return false
    }
  }

  function getIndexEntry(
    index: DraftIndexV2,
    key: string
  ): DraftIndexV2['entries'][string] | undefined {
    return index.entries[key]
  }

  /**
   * Measures the UTF-8 byte size of the serialized payload envelope.
   */
  function payloadByteSize(payload: DraftPayloadV2): number {
    return new TextEncoder().encode(
      JSON.stringify({
        ...payload,
        updatedAt: 0,
        persistenceEpoch: payload.persistenceEpoch ?? undefined
      })
    ).length
  }

  function reportQuotaExhausted(
    draftId: string,
    index: DraftIndexV2,
    payloadBytes: number,
    writeTarget: 'payload' | 'index',
    evictedDrafts: number
  ): void {
    if (reportedQuotaByDraft.has(draftId)) return
    reportedQuotaByDraft.add(draftId)

    reportError(
      new Error('localStorage quota exhausted while saving workflow draft'),
      {
        surface: 'graph',
        errorType: 'storage_quota_exhausted',
        level: 'warning',
        tags: { store: 'workflowDraftStoreV2' },
        context: {
          remainingDrafts: index.order.length,
          incomingPayloadBytes: payloadBytes,
          writeTarget,
          evictedDrafts,
          draftStorage: draftPayloadStorage(),
          draftStoreBytes: mirroredPayloadBytes(),
          ...measureLocalStorage()
        }
      }
    )
  }

  function pruneCurrentScopeDraft(path: string): boolean {
    if (!isStorageAvailable()) return false
    const workspaceId = currentWorkspaceId()
    const index = ownedIndex(workspaceId, path)
    const draftId = lineageKey(workspaceId, resolveDraftKey(index, path))
    const { index: newIndex, removedKey } = removeEntry(index, path)

    if (!removedKey) {
      reportedQuotaByDraft.delete(draftId)
      return true
    }
    if (!persistIndex(newIndex)) return false

    reportedQuotaByDraft.delete(draftId)
    lineageByDraft.delete(lineageKey(workspaceId, removedKey))
    return deletePayload(workspaceId, removedKey)
  }

  /**
   * Explicit removal also removes the older workspace-scoped project copy.
   * A missing current payload is pruned separately so it cannot discard a
   * valid legacy draft.
   */
  function removeDraft(path: string): boolean {
    return pruneCurrentScopeDraft(path) && removeLegacyDraftIfPresent(path)
  }

  /**
   * Moves a draft from one path to another (rename).
   */
  function moveDraft(oldPath: string, newPath: string, name: string): void {
    if (!isStorageAvailable()) return
    const workspaceId = currentWorkspaceId()
    const index = ownedIndex(workspaceId, oldPath)
    const result = moveEntry(index, oldPath, newPath, name)

    // Allocated slots stay stable on rename. Only the index is written;
    // a failed index write leaves the original payload and owner untouched.
    if (result) {
      if (!persistIndex(result.index)) return
      reportedQuotaByDraft.delete(lineageKey(workspaceId, result.oldKey))
    }

    movePendingLineage(workspaceId, index, oldPath, newPath)
  }

  function tryMoveDraft(
    oldPath: string,
    newPath: string,
    name: string
  ): boolean {
    if (!isStorageAvailable()) return false
    const workspaceId = currentWorkspaceId()
    if (oldPath !== newPath && hasDraft(newPath)) return false
    const index = ownedIndex(workspaceId, oldPath)
    const result = moveEntry(index, oldPath, newPath, name)
    if (!result) return false

    if (!persistIndex(result.index)) return false
    movePendingLineage(workspaceId, index, oldPath, newPath)
    reportedQuotaByDraft.delete(lineageKey(workspaceId, result.oldKey))
    return true
  }

  function hasDraft(path: string): boolean {
    if (!isStorageReadable()) return false
    const workspaceId = currentWorkspaceId()
    const cached = getCachedIndex(workspaceId)
    if (cached && getEntryByPath(cached, path) !== null) return true
    const stored = readIndex(workspaceId)
    if (stored !== null && getEntryByPath(stored, path) !== null) return true
    const legacyScope = legacyProjectScopeForPath(path)
    return legacyScope
      ? readLegacyProjectDraft(legacyScope, path) !== null
      : false
  }

  function movePendingLineage(
    workspaceId: string,
    index: DraftIndexV2,
    oldPath: string,
    newPath: string
  ): void {
    const parkedKey = lineageKey(workspaceId, oldPath)
    const parked = pendingLineageByPath.get(parkedKey)
    if (!parked) return

    pendingLineageByPath.delete(parkedKey)
    if (!getEntryByPath(index, newPath))
      pendingLineageByPath.set(lineageKey(workspaceId, newPath), parked)
  }

  function readDraftInCurrentScope(
    path: string,
    fresh: boolean
  ): {
    data: string
    name: string
    isTemporary: boolean
    updatedAt: number
    isModified?: boolean
    lineage?: DraftLineage
  } | null {
    const workspaceId = currentWorkspaceId()
    const index = fresh ? readIndex(workspaceId) : ownedIndex(workspaceId, path)
    if (!index) return null
    const entry = getEntryByPath(index, path)
    if (entry?.path !== path) return null

    const draftKey = resolveDraftKey(index, path)
    if (!index.order.includes(draftKey)) return null
    const payload = readPayload(workspaceId, draftKey)
    if (!payload) {
      if (!fresh) pruneMissingPayload(path)
      return null
    }
    if (!fresh) {
      const key = lineageKey(workspaceId, draftKey)
      if (payload.lineage) lineageByDraft.set(key, payload.lineage)
      else if (!lineageByDraft.has(key)) lineageByDraft.set(key, null)
    }

    return {
      data: payload.data,
      name: entry.name,
      isTemporary: entry.isTemporary,
      updatedAt: payload.updatedAt,
      isModified:
        typeof payload.isModified === 'boolean'
          ? payload.isModified
          : entry.isModified,
      lineage: payload.lineage
    }
  }

  function getDraft(
    path: string,
    { fresh = false } = {}
  ): {
    data: string
    name: string
    isTemporary: boolean
    updatedAt: number
    isModified?: boolean
    lineage?: DraftLineage
  } | null {
    if (!isStorageReadable()) return null
    const current = readDraftInCurrentScope(path, fresh)
    const legacyScope = legacyProjectScopeForPath(path)
    const legacy = legacyScope
      ? readLegacyProjectDraft(legacyScope, path)
      : null
    if (!legacy) return current
    const persistedCurrent = fresh
      ? current
      : (readDraftInCurrentScope(path, true) ?? current)
    if (!persistedCurrent || legacy.updatedAt > persistedCurrent.updatedAt) {
      const { protectedFromEviction: _protection, ...draft } = legacy
      return draft
    }
    return persistedCurrent
  }

  function setLineage(path: string, lineage: DraftLineage): void {
    if (!isStorageReadable()) return
    const workspaceId = currentWorkspaceId()
    const index = ownedIndex(workspaceId, path)
    if (!getEntryByPath(index, path)) {
      pendingLineageByPath.set(lineageKey(workspaceId, path), lineage)
      return
    }

    const draftKey = resolveDraftKey(index, path)
    lineageByDraft.set(lineageKey(workspaceId, draftKey), lineage)
    const payload = readPayload(workspaceId, draftKey)
    if (
      payload &&
      (payload.lineage?.workflowId !== lineage.workflowId ||
        payload.lineage.lineageSeq !== lineage.lineageSeq)
    )
      writePayload(workspaceId, draftKey, { ...payload, lineage })
  }

  /**
   * Marks a draft as recently used without rewriting its payload.
   */
  function markDraftUsed(path: string): void {
    const index = ownedIndex(currentWorkspaceId(), path)
    const entry = getEntryByPath(index, path)
    if (!entry) return

    const draftKey = resolveDraftKey(index, path)
    persistIndex({
      ...index,
      updatedAt: Date.now(),
      order: touchOrder(index.order, draftKey)
    })
  }

  function getMostRecentReadablePath(): string | null {
    const index = loadIndex()
    for (const key of [...index.order].reverse()) {
      const path = getIndexEntry(index, key)?.path
      if (path && getDraft(path)) return path
    }
    return null
  }

  /**
   * Tries to load workflow data into the graph.
   */
  async function tryLoadGraph(
    payload: string | null,
    workflowName: string | null,
    isCurrent?: () => boolean,
    onFailure?: () => void
  ): Promise<boolean> {
    if (!payload) return false
    try {
      const workflow = JSON.parse(payload)
      if (isCurrent?.() === false) return false
      await useApp().loadGraphData(workflow, true, true, workflowName, {
        opening: 'reopened'
      })
      return true
    } catch (err) {
      console.error('Failed to load persisted workflow', err)
      onFailure?.()
      return false
    }
  }

  async function loadDraft(
    path: string,
    isCurrent?: () => boolean
  ): Promise<boolean> {
    const scope = currentWorkspaceId()
    const stillCurrent = () =>
      currentWorkspaceId() === scope &&
      isStorageReadable() &&
      isCurrent?.() !== false
    if (!stillCurrent()) return false
    const draft = getDraft(path)
    if (!draft) return false

    const loaded = await tryLoadGraph(
      draft.data,
      draft.name,
      stillCurrent,
      () => {
        if (stillCurrent()) removeDraft(path)
      }
    )
    if (!loaded || !stillCurrent()) return false
    markDraftUsed(path)
    return true
  }

  async function loadPersistedWorkflow(
    options: LoadPersistedWorkflowOptions
  ): Promise<boolean> {
    const { preferredPath, fallbackToLatestDraft = false, isCurrent } = options

    const scope = currentWorkspaceId()
    const stillCurrent = () =>
      currentWorkspaceId() === scope &&
      isStorageReadable() &&
      isCurrent?.() !== false

    if (preferredPath && (await loadDraft(preferredPath, stillCurrent))) {
      return true
    }

    if (fallbackToLatestDraft && stillCurrent()) {
      const latest = getMostRecentReadablePath()
      if (latest && (await loadDraft(latest, stillCurrent))) {
        return true
      }
    }

    return false
  }

  /**
   * Resets the store (clears in-memory cache for current workspace).
   */
  function reset(): void {
    const workspaceId = currentWorkspaceId()
    delete indexCacheByWorkspace.value[workspaceId]
    saveFailureNotified = false
    for (const key of lineageByDraft.keys()) {
      if (key.startsWith(`${workspaceId}:`)) lineageByDraft.delete(key)
    }
    for (const key of pendingLineageByPath.keys()) {
      if (key.startsWith(`${workspaceId}:`)) pendingLineageByPath.delete(key)
    }
    for (const key of reportedQuotaByDraft) {
      if (key.startsWith(`${workspaceId}:`)) reportedQuotaByDraft.delete(key)
    }
  }

  return {
    setAuthSubject,
    getScope: currentWorkspaceId,
    saveDraft,
    reclaimDraftSpace,
    removeDraft,
    moveDraft,
    tryMoveDraft,
    hasDraft,
    markDraftUsed,
    getDraft,
    setLineage,
    loadPersistedWorkflow,
    reset,
    shouldNotifySaveFailure,
    markSaveSucceeded,
    pausePersistence,
    isPersistencePaused
  }
})
