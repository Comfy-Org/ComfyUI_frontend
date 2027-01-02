import { reportError } from '@comfyorg/telemetry/reportError'
import { isEqual } from 'es-toolkit/compat'
import { defineStore } from 'pinia'
import { v5 as uuidv5 } from 'uuid'
import { ref } from 'vue'

import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import type {
  DraftEvictionPolicy,
  StoredDraft,
} from '@/platform/workflow/persistence/base/draftCacheV2'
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
  upsertEntry,
} from '@/platform/workflow/persistence/base/draftCacheV2'
import type { MirroredWriteRefusal } from '@/platform/workflow/persistence/base/draftPayloadStore'
import {
  draftPayloadStorage,
  isConfirmedDraftPayload,
  isDraftPayloadStoreReady,
  mirroredPayloadBytes,
  mirroredWriteRefusal,
  carryDraftDurabilityFailure,
  onDraftDurabilityFailure,
  reclaimMirroredPayload,
} from '@/platform/workflow/persistence/base/draftPayloadStore'
import type {
  DraftEntryMeta,
  DraftIndexV2,
  DraftLineage,
  DraftPayloadV2,
} from '@/platform/workflow/persistence/base/draftTypes'
import {
  deleteOrphanPayloads,
  deletePayload,
  getPayloadKeys,
  isStorageAvailable,
  measureLocalStorage,
  readIndex,
  readPayload,
  rollbackPayload,
  writeIndex,
  writePayload,
} from '@/platform/workflow/persistence/base/storageIO'
import {
  getWorkflowPersistenceScope,
  getWorkspaceId,
} from '@/platform/workflow/persistence/base/storageKeys'
import { showDraftSaveFailedToast } from '@/platform/workflow/persistence/draftSaveFailureToast'
import { useApp } from '@/scripts/appInstance'

function browserStorageSupport(): {
  secureContext: boolean | null
  webLocks: boolean
} {
  return {
    secureContext:
      typeof globalThis.isSecureContext === 'boolean'
        ? globalThis.isSecureContext
        : null,
    webLocks: typeof navigator !== 'undefined' && 'locks' in navigator,
  }
}

interface DraftMeta {
  name: string
  isTemporary: boolean
}

interface SaveDraftOptions {
  baseContent?: string | null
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
  const lineageByDraft = new Map<string, DraftLineage>()
  const pendingLineageByPath = new Map<string, DraftLineage>()
  const reportedQuotaByDraft = new Set<string>()
  const reportedRefusalByDraft = new Set<string>()
  const nonQuotaRefusalPaths = new Set<string>()
  const authSubject = ref<string | null | undefined>(undefined)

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
    path: string,
  ): {
    data: string
    name: string
    isTemporary: boolean
    updatedAt: number
    baseFingerprint?: string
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
      baseFingerprint: payload.baseFingerprint,
      data: payload.data,
      name: entry.name,
      isTemporary: entry.isTemporary,
      updatedAt: payload.updatedAt,
      lineage: payload.lineage,
    }
  }

  function removeLegacyDraftIfPresent(path: string): void {
    const legacyScope = legacyProjectScopeForPath(path)
    if (!legacyScope) return
    const index = readIndex(legacyScope)
    if (index) {
      const { removedKey } = removeEntry(index, path)
      if (removedKey) deletePayload(legacyScope, removedKey)
    }
    const cached = getCachedIndex(legacyScope)
    if (cached) {
      const { index: nextCached, removedKey } = removeEntry(cached, path)
      if (removedKey) {
        deletePayload(legacyScope, removedKey)
        indexCacheByWorkspace.value[legacyScope] = nextCached
      }
    }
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

  /**
   * Loads the index from localStorage or creates empty.
   */
  function loadIndex(): DraftIndexV2 {
    if (!isDraftPayloadStoreReady()) return createEmptyIndex()
    const workspaceId = currentWorkspaceId()

    const cached = getCachedIndex(workspaceId)
    if (cached) return cached

    const stored = readIndex(workspaceId)
    if (stored && !isPayloadStoreAuthoritative()) {
      indexCacheByWorkspace.value[workspaceId] = stored
      return stored
    }
    if (stored) {
      const payloadKeys = new Set(getPayloadKeys(workspaceId))
      const cleaned = removeOrphanedEntries(stored, payloadKeys)
      indexCacheByWorkspace.value[workspaceId] = cleaned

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

  function evictionPolicyFor(
    policy: DraftEvictionPolicy | undefined,
  ): DraftEvictionPolicy | undefined {
    return isPayloadStoreAuthoritative() ? policy : undefined
  }

  function pruneMissingPayload(path: string): void {
    if (isPayloadStoreAuthoritative()) pruneCurrentScopeDraft(path)
  }

  function getCachedIndex(workspaceId: string): DraftIndexV2 | null {
    return indexCacheByWorkspace.value[workspaceId]
  }

  function ownedIndex(workspaceId: string, path: string): DraftIndexV2 {
    return adoptContendedSlot(loadIndex(), readIndex(workspaceId), path)
  }

  function rekeyLineage(
    workspaceId: string,
    fromKey: string,
    toKey: string,
  ): void {
    if (fromKey === toKey) return
    const lineage = lineageByDraft.get(lineageKey(workspaceId, fromKey))
    if (!lineage) return
    lineageByDraft.delete(lineageKey(workspaceId, fromKey))
    lineageByDraft.set(lineageKey(workspaceId, toKey), lineage)
  }

  /**
   * Persists the current index to localStorage.
   */
  function persistIndex(index: DraftIndexV2): boolean {
    const workspaceId = currentWorkspaceId()
    indexCacheByWorkspace.value[workspaceId] = index
    return writeIndex(workspaceId, index)
  }

  function commitDraftIndex(
    index: DraftIndexV2,
    previousIndex: DraftIndexV2,
    draftKey: string,
    payload: DraftPayloadV2,
    previousPayload: DraftPayloadV2 | null,
  ): boolean {
    let written = false
    try {
      written = persistIndex(index)
      return written
    } finally {
      if (!written) {
        rollbackPayload(
          currentWorkspaceId(),
          draftKey,
          payload,
          previousPayload,
        )
        persistIndex(previousIndex)
      }
    }
  }

  function buildDraftPayload(
    workspaceId: string,
    path: string,
    draftId: string,
    data: string,
    updatedAt: number,
    protect: boolean,
    previousPayload: DraftPayloadV2 | null,
  ): DraftPayloadV2 {
    const lineage =
      lineageByDraft.get(draftId) ??
      pendingLineageByPath.get(lineageKey(workspaceId, path)) ??
      previousPayload?.lineage
    return {
      data,
      updatedAt,
      ...(lineage && { lineage }),
      ...((protect || previousPayload?.protectedFromEviction) && {
        protectedFromEviction: true,
      }),
    }
  }

  function hasDurableDraft(
    workspaceId: string,
    draftKey: string,
    path: string,
    meta: DraftMeta,
    payload: DraftPayloadV2,
    minUpdatedAt: number,
  ): boolean {
    const entry = readIndex(workspaceId)?.entries[draftKey]
    if (
      entry?.path !== path ||
      entry.name !== meta.name ||
      entry.isTemporary !== meta.isTemporary
    )
      return false
    const stored = readPayload(workspaceId, draftKey)
    if (
      !stored ||
      stored.updatedAt < minUpdatedAt ||
      entry.updatedAt !== stored.updatedAt
    )
      return false
    if (!isEqual(stored, { ...payload, updatedAt: stored.updatedAt }))
      return false
    return (
      draftPayloadStorage() === 'localStorage' ||
      isConfirmedDraftPayload(lineageKey(workspaceId, draftKey), stored)
    )
  }

  function saveDraft(
    path: string,
    data: string,
    meta: DraftMeta,
    {
      baseContent,
      evict = true,
      minUpdatedAt = 0,
      evictionPolicy,
    }: SaveDraftOptions = {},
  ): boolean {
    nonQuotaRefusalPaths.delete(path)
    if (!isStorageAvailable() || !isDraftPayloadStoreReady()) return false

    const workspaceId = currentWorkspaceId()
    const now = Date.now()
    const updatedAt = Math.max(now, minUpdatedAt)

    const cached = evict
      ? loadIndex()
      : (readIndex(workspaceId) ?? createEmptyIndex())
    const index = adoptContendedSlot(cached, readIndex(workspaceId), path)
    const draftKey = resolveDraftKey(index, path)
    if (index !== cached)
      rekeyLineage(workspaceId, resolveDraftKey(cached, path), draftKey)
    const draftId = lineageKey(workspaceId, draftKey)
    const previousPayload = readPayload(workspaceId, draftKey)
    const payload = buildDraftPayload(
      workspaceId,
      path,
      draftId,
      data,
      updatedAt,
      !evict,
      previousPayload,
    )

    if (baseContent) payload.baseFingerprint = uuidv5(baseContent, uuidv5.URL)

    let baseIndex = index
    let evictedDrafts = 0
    let payloadWritten = writePayload(workspaceId, draftKey, payload)
    const refusal = payloadWritten ? undefined : mirroredWriteRefusal(payload)
    const policy = evict ? evictionPolicyFor(evictionPolicy) : undefined
    if (!payloadWritten && policy && isQuotaRefusal(refusal)) {
      const eviction = evictUntilWritten(
        workspaceId,
        index,
        path,
        draftKey,
        payload,
        policy,
      )
      baseIndex = eviction.index
      evictedDrafts = eviction.evicted
      payloadWritten = eviction.written
    }

    if (!payloadWritten && !isQuotaRefusal(refusal)) {
      nonQuotaRefusalPaths.add(path)
      reportWriteRefused(draftId, refusal)
      return false
    }

    if (!payloadWritten) {
      reportQuotaExhausted(
        draftId,
        baseIndex,
        payloadByteSize(data),
        'payload',
        evictedDrafts,
      )
      return false
    }

    const { index: newIndex } = upsertEntry(
      baseIndex,
      path,
      { ...meta, updatedAt },
      Number.POSITIVE_INFINITY,
      draftKey,
    )
    if (
      !commitDraftIndex(newIndex, baseIndex, draftKey, payload, previousPayload)
    ) {
      if (
        previousPayload?.data === data &&
        hasDurableDraft(
          workspaceId,
          draftKey,
          path,
          meta,
          payload,
          minUpdatedAt,
        )
      )
        return true
      reportQuotaExhausted(
        draftId,
        baseIndex,
        payloadByteSize(data),
        'index',
        evictedDrafts,
      )
      return false
    }

    pendingLineageByPath.delete(lineageKey(workspaceId, path))
    const { name } = meta
    onDraftDurabilityFailure(payload, () =>
      showDraftSaveFailedToast(
        readIndex(workspaceId)?.entries[draftKey]?.name ?? name,
      ),
    )
    forgetReportedFailures(draftId)
    return true
  }

  function readStoredDrafts(
    workspaceId: string,
    index: DraftIndexV2,
    excludeKey: string,
  ): (StoredDraft & { payload: DraftPayloadV2 })[] {
    const stored = readIndex(workspaceId)
    if (!stored) return []
    const storedEntries: Partial<Record<string, DraftEntryMeta>> =
      stored.entries
    const localEntries: Partial<Record<string, DraftEntryMeta>> = index.entries
    return stored.order.flatMap((key) => {
      const path = storedEntries[key]?.path
      if (key === excludeKey || !path || localEntries[key]?.path !== path)
        return []
      const payload = readPayload(workspaceId, key)
      return payload && !payload.protectedFromEviction
        ? [
            {
              key,
              path,
              data: payload.data,
              payload,
            },
          ]
        : []
    })
  }

  async function reclaimDraftSpace({
    path,
    policy,
    isCurrent = () => true,
  }: {
    path: string
    policy: DraftEvictionPolicy
    isCurrent?: () => boolean
  }): Promise<boolean> {
    if (draftPayloadStorage() !== 'indexedDB' || nonQuotaRefusalPaths.has(path))
      return false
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
      resolveDraftKey(index, path),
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
            !policy.isOpen(candidate.path) &&
            policy.matchesSaved(candidate.path, candidate.data)
          )
        },
      )
      reclaimed ||= removed
    }
    return stillCurrent() && reclaimed
  }

  function evictUntilWritten(
    workspaceId: string,
    index: DraftIndexV2,
    path: string,
    draftKey: string,
    payload: DraftPayloadV2,
    policy: DraftEvictionPolicy,
  ): { index: DraftIndexV2; written: boolean; evicted: number } {
    const evicted: string[] = []
    let written = false
    const drafts = readStoredDrafts(workspaceId, index, draftKey)
    for (const candidate of selectRedundantDrafts(drafts, policy)) {
      const { key } = candidate
      const stored = readIndex(workspaceId)
      if (
        resolveDraftKey(adoptContendedSlot(index, stored, path), path) !==
        draftKey
      )
        break
      const storedEntry = stored?.entries[key]
      if (
        storedEntry?.path !== candidate.path ||
        policy.isOpen(candidate.path) ||
        !isEqual(readPayload(workspaceId, key), candidate.payload)
      )
        continue
      deletePayload(workspaceId, key)
      lineageByDraft.delete(lineageKey(workspaceId, key))
      forgetReportedFailures(lineageKey(workspaceId, key))
      evicted.push(key)
      if (writePayload(workspaceId, draftKey, payload)) {
        written = true
        break
      }
    }
    if (evicted.length === 0) return { index, written, evicted: 0 }

    const stored = readIndex(workspaceId) ?? index
    const deletedKeys = evicted.filter((key) => !readPayload(workspaceId, key))
    const remaining = removeKeys(stored, deletedKeys)
    if (!written) persistIndex(remaining)
    return { index: remaining, written, evicted: evicted.length }
  }

  function getIndexEntry(
    index: DraftIndexV2,
    key: string,
  ): DraftIndexV2['entries'][string] | undefined {
    return index.entries[key]
  }

  /**
   * Approximates the UTF-8 byte size of the envelope `writePayload` actually
   * stores. We hard-code `updatedAt: 0` rather than the real timestamp because
   * the missing ~12 bytes are noise compared to the kilobyte-scale workflow
   * payload this telemetry exists to measure.
   */
  function payloadByteSize(data: string): number {
    return new TextEncoder().encode(JSON.stringify({ data, updatedAt: 0 }))
      .length
  }

  function forgetReportedFailures(draftId: string): void {
    reportedQuotaByDraft.delete(draftId)
    reportedRefusalByDraft.delete(draftId)
  }

  function isQuotaRefusal(refusal: MirroredWriteRefusal | undefined): boolean {
    return refusal === undefined || refusal === 'budget'
  }

  function reportWriteRefused(
    draftId: string,
    reason: MirroredWriteRefusal | undefined,
  ): void {
    if (reportedRefusalByDraft.has(draftId)) return
    reportedRefusalByDraft.add(draftId)

    reportError(
      new Error('Workflow draft write refused: not a quota failure'),
      {
        surface: 'graph',
        errorType: 'workflow_draft_write_refused',
        level: 'warning',
        tags: { store: 'workflowDraftStoreV2' },
        context: { reason, draftStorage: draftPayloadStorage() },
      },
    )
  }

  function reportQuotaExhausted(
    draftId: string,
    index: DraftIndexV2,
    payloadBytes: number,
    writeTarget: 'payload' | 'index',
    evictedDrafts: number,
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
          ...browserStorageSupport(),
          ...measureLocalStorage(),
        },
      },
    )
  }

  function pruneCurrentScopeDraft(path: string): void {
    const workspaceId = currentWorkspaceId()
    const index = ownedIndex(workspaceId, path)
    const draftId = lineageKey(workspaceId, resolveDraftKey(index, path))
    const { index: newIndex, removedKey } = removeEntry(index, path)

    forgetReportedFailures(draftId)

    if (removedKey) {
      deletePayload(workspaceId, removedKey)
      lineageByDraft.delete(lineageKey(workspaceId, removedKey))
      persistIndex(newIndex)
    }
  }

  /**
   * Removes a draft.
   */
  function removeDraft(path: string): void {
    pruneCurrentScopeDraft(path)
    removeLegacyDraftIfPresent(path)
  }

  /**
   * Moves a draft from one path to another (rename).
   */
  function moveDraft(oldPath: string, newPath: string, name: string): void {
    const workspaceId = currentWorkspaceId()
    const index = ownedIndex(workspaceId, oldPath)
    movePendingLineage(workspaceId, index, oldPath, newPath)
    const result = moveEntry(index, oldPath, newPath, name)

    if (result) {
      persistIndex(result.index)
      forgetReportedFailures(lineageKey(workspaceId, result.oldKey))
    }
  }

  function tryMoveDraft(
    oldPath: string,
    newPath: string,
    name: string,
  ): boolean {
    const workspaceId = currentWorkspaceId()
    if (oldPath !== newPath && hasDraft(newPath)) return false
    const index = ownedIndex(workspaceId, oldPath)
    const result = moveEntry(index, oldPath, newPath, name)
    if (!result) return false

    if (!persistIndex(result.index)) {
      indexCacheByWorkspace.value[workspaceId] = index
      return false
    }
    movePendingLineage(workspaceId, index, oldPath, newPath)
    forgetReportedFailures(lineageKey(workspaceId, result.oldKey))
    return true
  }

  function hasDraft(path: string): boolean {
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
    newPath: string,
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
    fresh: boolean,
  ): {
    data: string
    name: string
    isTemporary: boolean
    updatedAt: number
    baseFingerprint?: string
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
    if (payload.lineage)
      lineageByDraft.set(lineageKey(workspaceId, draftKey), payload.lineage)

    return {
      baseFingerprint: payload.baseFingerprint,
      data: payload.data,
      name: entry.name,
      isTemporary: entry.isTemporary,
      updatedAt: payload.updatedAt,
      lineage: payload.lineage,
    }
  }

  function getDraft(
    path: string,
    { fresh = false } = {},
  ): {
    data: string
    name: string
    isTemporary: boolean
    updatedAt: number
    baseFingerprint?: string
    lineage?: DraftLineage
  } | null {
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
      return legacy
    }
    return persistedCurrent
  }

  function setLineage(path: string, lineage: DraftLineage): void {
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
    ) {
      const next = { ...payload, lineage }
      carryDraftDurabilityFailure(payload, next)
      writePayload(workspaceId, draftKey, next)
    }
  }

  /**
   * Marks a draft as recently used without rewriting its payload.
   */
  function markDraftUsed(path: string): void {
    const index = loadIndex()
    const entry = getEntryByPath(index, path)
    if (!entry) return

    const draftKey = resolveDraftKey(index, path)
    persistIndex({
      ...index,
      updatedAt: Date.now(),
      order: touchOrder(index.order, draftKey),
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

  async function tryLoadGraph(
    payload: string | null,
    workflowName: string | null,
    isCurrent?: () => boolean,
    onFailure?: () => void,
  ): Promise<boolean> {
    if (!payload) return false
    try {
      const workflow = JSON.parse(payload)
      if (isCurrent?.() === false) return false
      await useApp().loadGraphData(workflow, true, true, workflowName, {
        opening: 'reopened',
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
    isCurrent?: () => boolean,
  ): Promise<boolean> {
    const draft = getDraft(path)
    if (!draft) return false

    const loaded = await tryLoadGraph(draft.data, draft.name, isCurrent, () => {
      removeDraft(path)
    })
    if (loaded) {
      markDraftUsed(path)
    }

    return loaded
  }

  async function loadPersistedWorkflow(
    options: LoadPersistedWorkflowOptions,
  ): Promise<boolean> {
    const { preferredPath, fallbackToLatestDraft = false, isCurrent } = options

    if (preferredPath && (await loadDraft(preferredPath, isCurrent))) {
      return true
    }

    if (fallbackToLatestDraft && isCurrent?.() !== false) {
      const latest = getMostRecentReadablePath()
      if (latest && (await loadDraft(latest, isCurrent))) {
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
    for (const key of lineageByDraft.keys()) {
      if (key.startsWith(`${workspaceId}:`)) lineageByDraft.delete(key)
    }
    for (const key of pendingLineageByPath.keys()) {
      if (key.startsWith(`${workspaceId}:`)) pendingLineageByPath.delete(key)
    }
    for (const key of [...reportedQuotaByDraft, ...reportedRefusalByDraft]) {
      if (key.startsWith(`${workspaceId}:`)) forgetReportedFailures(key)
    }
    nonQuotaRefusalPaths.clear()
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
  }
})
