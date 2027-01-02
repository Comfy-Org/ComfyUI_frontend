/**
 * V2 Workflow Draft Store
 *
 * Uses per-draft keys in localStorage instead of a single blob.
 * Reclaims only proven redundant drafts on ordinary quota-blocked writes.
 */

import { reportError } from '@comfyorg/telemetry/reportError'
import { useEventListener } from '@vueuse/core'
import { isEqual } from 'es-toolkit/compat'
import { defineStore } from 'pinia'
import { v5 as uuidv5 } from 'uuid'
import { onScopeDispose, ref } from 'vue'

import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import type {
  DraftEvictionPolicy,
  StoredDraft,
} from '@/platform/workflow/persistence/base/draftCacheV2'
import {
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
import {
  publishRegistration,
  readRegistration,
  registeredSlots,
  forgetRegistration,
} from '@/platform/workflow/persistence/base/draftOwnership'
import {
  draftPayloadStorage,
  encodeDraftPayload,
  isConfirmedDraftPayload,
  isDraftPayloadStoreReady,
  mirroredPayloadBytes,
  carryDraftDurabilityFailure,
  onDraftDurabilityFailure,
  reclaimMirroredPayload,
} from '@/platform/workflow/persistence/base/draftPayloadStore'
import { createDraftRepair } from '@/platform/workflow/persistence/base/draftRepair'
import type {
  DraftEntryMeta,
  DraftIndexV2,
  DraftLineage,
  DraftPayloadV2,
} from '@/platform/workflow/persistence/base/draftTypes'
import {
  deleteOrphanPayloads,
  deletePayload,
  draftIndexRegressions,
  getLocalPayloadRevision,
  getPayloadKeys,
  isStorageAvailable,
  isStorageReadable,
  measureLocalStorage,
  readIndex,
  readIndexSnapshot,
  readPayload,
  rollbackPayload,
  readPayloadRaw,
  writeIndex,
  writePayload,
  writePayloadRaw,
} from '@/platform/workflow/persistence/base/storageIO'
import {
  getWorkflowPersistenceScope,
  getWorkspaceId,
} from '@/platform/workflow/persistence/base/storageKeys'
import { showDraftSaveFailedToast } from '@/platform/workflow/persistence/draftSaveFailureToast'
import { useApp } from '@/scripts/appInstance'

interface DraftMeta {
  name: string
  isTemporary: boolean
  isModified?: boolean
}

interface SaveDraftOptions {
  baseContent?: string | null
  evict?: boolean
  minUpdatedAt?: number
  evictionPolicy?: DraftEvictionPolicy
}

interface SaveResult {
  failure: 'index' | 'payload' | null
  index: DraftIndexV2
  evictedDrafts: number
}

interface DraftRetry {
  workspaceId: string
  path: string
  draftKey: string
  policy: DraftEvictionPolicy
  attempt: (index: DraftIndexV2) => SaveResult['failure']
}

interface LoadPersistedWorkflowOptions {
  preferredPath?: string | null
  fallbackToLatestDraft?: boolean
  isCurrent?: () => boolean
}

/** A graph without a generation was written by a client that predates them. */
function sameGeneration(a?: string, b?: string) {
  return !a || !b || a === b
}

export const useWorkflowDraftStoreV2 = defineStore('workflowDraftV2', () => {
  // Local commits and resets invalidate in-flight quota recovery.
  const scopeTokens = new Map<string, symbol>()
  let lastLocalWrite:
    { id: string; revision: number; lineage?: DraftLineage } | undefined
  useEventListener('storage', (event) => {
    lastLocalWrite = undefined
    if (!isDraftPayloadStoreReady()) return
    const scope = currentWorkspaceId()
    if (!scopeTokens.has(scope)) return
    const { removed, reverted } = draftIndexRegressions(scope, event)
    for (const [key, entry] of removed) repairs.queue(scope, key, entry)
    for (const [key, entry] of reverted) repairs.queue(scope, key, entry)
  })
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

  /** A slot now allocated to a different path. Allocations of one path that
   * interleaved across tabs hold the same logical draft. */
  function replacedGraph(
    scope: string,
    key: string,
    entry: DraftEntryMeta,
    payload: DraftPayloadV2,
  ) {
    if (sameGeneration(entry.generation, payload.generation)) return false
    return readRegistration(scope, key)?.path !== entry.path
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
    isModified?: boolean
    lineage?: DraftLineage
    protectedFromEviction?: boolean
  } | null {
    const index = readIndex(legacyScope)
    if (!index) return null
    const entry = getEntryByPath(index, path)
    if (!entry) return null
    const draftKey = resolveDraftKey(index, path)
    if (!index.order.includes(draftKey)) return null
    const payload = readPayload(legacyScope, draftKey)
    if (!payload || replacedGraph(legacyScope, draftKey, entry, payload))
      return null
    return {
      baseFingerprint: payload.baseFingerprint,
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
        payload.protectedFromEviction || entry.protectedFromEviction,
    }
  }

  function removeLegacyDraftIfPresent(path: string): boolean {
    const legacyScope = legacyProjectScopeForPath(path)
    if (!legacyScope) return true
    if (!isStorageAvailable()) return false

    // The old workspace index may be written by a different tab. Do not
    // replace its snapshot merely to remove this project's payload.
    const index = readIndex(legacyScope)
    if (!index || !getEntryByPath(index, path)) return true
    const key = resolveDraftKey(index, path)
    return deleteOwnedPayload(legacyScope, key, path, index.entries[key])
  }

  /**
   * Gets the current workspace ID fresh (not cached).
   * This ensures operations use the correct workspace after switches.
   */
  function currentWorkspaceId(): string {
    return scopeWithSubject(getWorkflowPersistenceScope())
  }

  function setAuthSubject(subject: string | null | undefined): void {
    lastLocalWrite = undefined
    authSubject.value = subject
  }

  function lineageKey(workspaceId: string, draftKey: string): string {
    return `${workspaceId}:${draftKey}`
  }
  /**
   * The revision to stamp on the next write to this slot: strictly greater
   * than the revision in the snapshot the write replaces, so concurrent
   * writers cannot produce equal revisions for the same entry.
   */
  function nextEntryRevision(index: DraftIndexV2, draftKey: string): number {
    return (getIndexEntry(index, draftKey)?.updatedAt ?? -1) + 1
  }

  function previousMetadata(
    workspaceId: string,
    draftKey: string,
    storedEntry: DraftEntryMeta,
  ): Pick<DraftPayloadV2, 'lineage' | 'protectedFromEviction'> | null {
    const key = lineageKey(workspaceId, draftKey)
    // Agent confirmations can rewrite just the payload. Always consult the
    // IndexedDB mirror or a subject-scoped fallback, even before an event.
    const reuse =
      authSubject.value === undefined &&
      isPayloadStoreAuthoritative() &&
      typeof storedEntry.protectedFromEviction === 'boolean' &&
      lastLocalWrite?.id === key &&
      lastLocalWrite.revision === getLocalPayloadRevision()
    return reuse
      ? { lineage: lastLocalWrite?.lineage }
      : readPayload(workspaceId, draftKey)
  }

  function newGeneration() {
    return Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) =>
      n.toString(16).padStart(8, '0'),
    ).join('')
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
    },
  ): DraftPayloadV2 {
    const { isModified, protect, storedEntry, legacy } = options
    const previous = storedEntry
      ? previousMetadata(workspaceId, draftKey, storedEntry)
      : null
    const lineage =
      previous?.lineage ??
      pendingLineageByPath.get(lineageKey(workspaceId, path)) ??
      legacy?.lineage
    const protectedFromEviction =
      protect ||
      [storedEntry, previous, legacy].some(
        (source) => source?.protectedFromEviction,
      )
    return {
      data,
      updatedAt,
      generation: storedEntry?.generation ?? newGeneration(),
      ...(lineage && { lineage }),
      isModified,
      ...(protectedFromEviction && { protectedFromEviction: true }),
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

  function rememberScope(scope: string) {
    scopeTokens.delete(scope)
    const oldest = scopeTokens.keys().next().value
    if (scopeTokens.size >= 16 && oldest !== undefined)
      scopeTokens.delete(oldest)
    scopeTokens.set(scope, Symbol())
  }

  function loadIndex(workspaceId: string): DraftIndexV2 | null {
    const stored = readIndexSnapshot(workspaceId)
    if (stored === null) return null
    repairs.rearm(workspaceId)
    const index = stored ?? createEmptyIndex()
    if (scopeTokens.has(workspaceId) || !isStorageAvailable()) return index
    rememberScope(workspaceId)
    if (!stored) return index
    queueUnindexed(workspaceId, index)
    if (!isPayloadStoreAuthoritative()) return index
    return cleanLocalIndex(workspaceId, index)
  }

  function queueUnindexed(workspaceId: string, index: DraftIndexV2) {
    for (const slot of registeredSlots(workspaceId)) {
      if (Object.hasOwn(index.entries, slot)) continue
      const owner = readRegistration(workspaceId, slot)
      if (owner) repairs.queue(workspaceId, slot, owner)
    }
  }

  function cleanLocalIndex(workspaceId: string, index: DraftIndexV2) {
    const keys = new Set(getPayloadKeys(workspaceId))
    // Enumeration can fail or race another writer. Require a definite miss.
    for (const key of index.order) {
      if (!keys.has(key) && readPayloadRaw(workspaceId, key) !== null)
        keys.add(key)
    }
    deleteOrphanPayloads(workspaceId, new Set(index.order), {
      preserveValid: true,
    })
    return removeOrphanedEntries(index, keys)
  }

  function isPayloadStoreAuthoritative(): boolean {
    return draftPayloadStorage() !== 'indexedDB'
  }

  function pruneMissingPayload(path: string): void {
    if (!isPayloadStoreAuthoritative()) return
    const scope = currentWorkspaceId()
    const index = readIndex(scope)
    if (!index) return
    const key = resolveDraftKey(index, path)
    if (readPayloadRaw(scope, key) === null) pruneCurrentScopeDraft(path)
  }

  /**
   * Persists the current index to localStorage.
   */
  function persistIndex(workspaceId: string, index: DraftIndexV2): boolean {
    if (workspaceId !== currentWorkspaceId()) return false
    if (!writeIndex(workspaceId, index)) return false
    rememberScope(workspaceId)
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
    newIndex: DraftIndexV2,
  ): 'index' | 'payload' | null {
    if (!persistIndex(workspaceId, newIndex)) return 'index'

    let written = false
    let restored = false
    try {
      written = writePayload(workspaceId, draftKey, payload)
    } finally {
      if (!written) {
        try {
          // A failed writer must not roll back a subsequent commit.
          restored =
            isEqual(readIndex(workspaceId), newIndex) &&
            persistIndex(workspaceId, index)
        } finally {
          if (!restored) scopeTokens.delete(workspaceId)
        }
      }
    }
    return written ? null : 'payload'
  }

  function savePayloadBeforeIndex(
    workspaceId: string,
    draftKey: string,
    payload: DraftPayloadV2,
    publish: () => boolean,
  ): 'index' | 'payload' | null {
    const mirrored = draftPayloadStorage() === 'indexedDB'
    const previous = mirrored ? readPayload(workspaceId, draftKey) : null
    const previousPayload = mirrored
      ? null
      : readPayloadRaw(workspaceId, draftKey)
    if (
      previousPayload === undefined ||
      !writePayload(workspaceId, draftKey, payload)
    )
      return 'payload'

    let committed = false
    try {
      committed = publish()
    } finally {
      if (!committed) {
        if (mirrored) {
          rollbackPayload(workspaceId, draftKey, payload, previous)
        } else if (
          !restoreTargetPayload(workspaceId, draftKey, previousPayload, payload)
        ) {
          scopeTokens.delete(workspaceId)
          console.error(
            '[Workflow Drafts] Failed to restore target payload after index write failure',
          )
        }
      }
    }
    return committed ? null : 'index'
  }

  const repairs = createDraftRepair(currentWorkspaceId, persistIndex)
  onScopeDispose(repairs.dispose)

  type Registration = ReturnType<typeof readRegistration>

  function canOverwrite(
    scope: string,
    key: string,
    stored: DraftEntryMeta,
    owner: Registration,
  ) {
    if (owner === undefined) return false
    // The registration names the current allocation of the slot. Another
    // save of the same path supersedes it; a newer move away does not.
    if (owner?.path === stored.path) return true
    if (!owner) return !stored.generation || slotEmpty(scope, key) === true
    if (owner.updatedAt > stored.updatedAt) return false
    if (stored.generation) return owner.generation === stored.generation
    // A previous client can replace both index entry and graph without a generation.
    const payload = readPayload(scope, key)
    return payload?.updatedAt === stored.updatedAt && !payload.generation
  }

  function allocateSlot(scope: string, index: DraftIndexV2, path: string) {
    const first = resolveDraftKey(index, path)
    const stored = getIndexEntry(index, first)
    if (stored) {
      const owner = readRegistration(scope, first)
      return canOverwrite(scope, first, stored, owner)
        ? { key: first, owner }
        : null
    }
    for (let i = 0; ; i++) {
      const key = i === 0 ? first : first + ':' + path + ':' + i
      const claim = claimUnindexedSlot(scope, index, key, path)
      if (claim !== false) return claim
    }
  }

  /**
   * An unindexed slot may still hold a displaced or in-flight graph. One of
   * the same path is superseded rather than left to be restored later.
   * Returns false to try the next slot and null when storage is unreadable.
   */
  function claimUnindexedSlot(
    scope: string,
    index: DraftIndexV2,
    key: string,
    path: string,
  ) {
    if (Object.hasOwn(index.entries, key)) return false
    const owner = readRegistration(scope, key)
    if (owner === undefined) return null
    if (owner) return owner.path === path && { key, owner }
    const free = slotEmpty(scope, key)
    if (free === undefined) return null
    return free && { key, owner }
  }

  function slotEmpty(scope: string, key: string) {
    const occupied = isPayloadStoreAuthoritative()
      ? readPayloadRaw(scope, key)
      : readPayload(scope, key)
    return occupied === undefined ? undefined : occupied === null
  }

  function saveEntry(
    scope: string,
    key: string,
    base: DraftIndexV2,
    entry: DraftEntryMeta,
    payload: DraftPayloadV2,
    owner: Registration,
  ) {
    const { index } = upsertEntry(
      base,
      entry.path,
      entry,
      Number.POSITIVE_INFINITY,
      key,
    )
    const registered =
      getIndexEntry(base, key)?.generation === entry.generation &&
      !!owner &&
      owner.generation === entry.generation &&
      owner.path === entry.path
    if (registered && isPayloadStoreAuthoritative())
      return saveIndexedOverwrite(scope, key, payload, base, index)
    // New allocations and IndexedDB mirror writes stage the graph first.
    const publish = () => persistIndex(scope, index)
    return savePayloadBeforeIndex(
      scope,
      key,
      payload,
      registered
        ? publish
        : () => publishRegistration(scope, key, entry, publish),
    )
  }

  // Check the committed slot after rollback. A staged mirror value alone
  // cannot prove that the graph will survive a reload.
  function hasDurableDraft(
    scope: string,
    key: string,
    expected: DraftEntryMeta,
    payload: DraftPayloadV2,
    minUpdatedAt: number,
  ): boolean {
    if (scope !== currentWorkspaceId()) return false
    const entry = readIndex(scope)?.entries[key]
    if (
      entry?.path !== expected.path ||
      entry.name !== expected.name ||
      entry.isTemporary !== expected.isTemporary ||
      entry.generation !== payload.generation ||
      entry.protectedFromEviction !== expected.protectedFromEviction
    )
      return false
    const owner = readRegistration(scope, key)
    if (owner?.generation !== entry.generation || owner?.path !== entry.path)
      return false
    const stored = readPayload(scope, key)
    if (
      !stored ||
      stored.updatedAt < minUpdatedAt ||
      stored.updatedAt !== (entry.payloadUpdatedAt ?? entry.updatedAt) ||
      stored.generation !== entry.generation ||
      stored.data !== payload.data ||
      stored.isModified !== payload.isModified ||
      stored.baseFingerprint !== payload.baseFingerprint ||
      stored.protectedFromEviction !== payload.protectedFromEviction ||
      !isEqual(stored.lineage, payload.lineage)
    )
      return false
    return (
      draftPayloadStorage() === 'localStorage' ||
      isConfirmedDraftPayload(lineageKey(scope, key), stored)
    )
  }

  /**
   * Ordinary saves may reclaim provably redundant drafts after a payload
   * failure. Recovery checkpoints never reclaim another draft.
   */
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
    if (!isStorageAvailable() || !isDraftPayloadStoreReady()) return false

    const workspaceId = currentWorkspaceId()
    const index = evict
      ? loadIndex(workspaceId)
      : readIndexSnapshot(workspaceId)
    if (index === null) return false
    const base = index ?? createEmptyIndex()
    const slot = allocateSlot(workspaceId, base, path)
    if (!slot) return false
    const draftKey = slot.key
    const updatedAt = Math.max(
      Date.now(),
      minUpdatedAt,
      nextEntryRevision(base, draftKey),
    )
    const draftId = lineageKey(workspaceId, draftKey)
    const storedEntry = getIndexEntry(base, draftKey)
    // A project may still have its pre-project-scope draft. A first write
    // must not drop its lineage or sticky recovery protection.
    const legacyScope = storedEntry ? null : legacyProjectScopeForPath(path)
    const legacy = legacyScope
      ? readLegacyProjectDraft(legacyScope, path)
      : null
    // Keep the modification flag with the atomic payload write, rather than
    // publishing a new clean/dirty flag for the old graph if rollback fails.
    const { isModified, ...indexMeta } = meta
    const payload = payloadFor(workspaceId, draftKey, path, data, updatedAt, {
      isModified,
      protect: !evict,
      storedEntry,
      legacy,
    })

    if (baseContent) payload.baseFingerprint = uuidv5(baseContent, uuidv5.URL)

    const entry = {
      ...indexMeta,
      path,
      updatedAt,
      generation: payload.generation,
      protectedFromEviction: payload.protectedFromEviction === true,
    }
    const attempt = (baseIndex: DraftIndexV2) =>
      saveEntry(workspaceId, draftKey, baseIndex, entry, payload, slot.owner)
    const initialFailure = attempt(base)
    let result: SaveResult = {
      failure: initialFailure,
      index: base,
      evictedDrafts: 0,
    }
    if (
      initialFailure === 'payload' &&
      evict &&
      evictionPolicy &&
      isPayloadStoreAuthoritative()
    ) {
      result = retryAfterReclamation(
        { workspaceId, path, draftKey, policy: evictionPolicy, attempt },
        base,
      )
    }
    const { failure, evictedDrafts } = result
    if (
      failure === 'index' &&
      storedEntry &&
      hasDurableDraft(workspaceId, draftKey, entry, payload, minUpdatedAt)
    ) {
      reportedQuotaByDraft.delete(draftId)
      markSaveSucceeded()
      return true
    }
    if (failure) {
      reportQuotaExhausted(
        draftId,
        result.index,
        payloadByteSize(payload),
        failure,
        evictedDrafts,
      )
      return false
    }

    lastLocalWrite = isPayloadStoreAuthoritative()
      ? {
          id: draftId,
          revision: getLocalPayloadRevision(),
          lineage: payload.lineage,
        }
      : undefined
    repairs.trackWrite(workspaceId, draftKey, entry, !storedEntry)
    pendingLineageByPath.delete(lineageKey(workspaceId, path))
    const { name } = meta
    onDraftDurabilityFailure(payload, () =>
      showDraftSaveFailedToast(
        readIndex(workspaceId)?.entries[draftKey]?.name ?? name,
      ),
    )
    reportedQuotaByDraft.delete(draftId)
    markSaveSucceeded()
    return true
  }

  function canReclaim(scope: string) {
    return (
      currentWorkspaceId() === scope &&
      isStorageAvailable() &&
      scopeTokens.has(scope)
    )
  }

  function isRedundantCopy(payload: DraftPayloadV2, entry: DraftEntryMeta) {
    return (
      !entry.protectedFromEviction &&
      !payload.protectedFromEviction &&
      !isModifiedDraft(payload, entry)
    )
  }

  function eligibleIndex(
    workspaceId: string,
    candidate: StoredDraft & { payload: DraftPayloadV2 },
    policy: DraftEvictionPolicy,
  ): DraftIndexV2 | null {
    if (
      !policy.matchesSaved(candidate.path, candidate.data) ||
      policy.isOpen(candidate.path)
    )
      return null
    if (!canReclaim(workspaceId)) return null
    const current = readIndex(workspaceId)
    if (!current) return null
    const entry = getIndexEntry(current, candidate.key)
    if (
      !entry ||
      entry.path !== candidate.path ||
      !isRedundantCopy(candidate.payload, entry) ||
      !isEqual(readPayload(workspaceId, candidate.key), candidate.payload)
    )
      return null
    return current
  }

  function commitReclamation(
    workspaceId: string,
    index: DraftIndexV2,
  ): boolean {
    let committed = false
    try {
      committed = persistIndex(workspaceId, index)
      return committed
    } finally {
      if (!committed) scopeTokens.delete(workspaceId)
    }
  }

  function retryAfterReclamation(
    { workspaceId, path, draftKey, policy, attempt }: DraftRetry,
    index: DraftIndexV2,
  ): SaveResult {
    let evictedDrafts = 0
    const drafts = readStoredDrafts(workspaceId, index, draftKey)
    for (const candidate of selectRedundantDrafts(drafts, policy)) {
      if (!canReclaim(workspaceId)) break
      const current = eligibleIndex(workspaceId, candidate, policy)
      if (!current) continue
      // An eligibility callback may have saved, removed or renamed the target.
      if (
        resolveDraftKey(current, path) !== draftKey ||
        !isEqual(
          getIndexEntry(current, draftKey),
          getIndexEntry(index, draftKey),
        )
      )
        break
      if (
        !deleteOwnedPayload(
          workspaceId,
          candidate.key,
          candidate.path,
          current.entries[candidate.key],
        )
      )
        continue
      evictedDrafts++
      reportedQuotaByDraft.delete(lineageKey(workspaceId, candidate.key))
      index = removeKeys(current, [candidate.key])
      // A retry must roll back to the reduced index, never resurrect a draft.
      if (!commitReclamation(workspaceId, index))
        return { failure: 'index', index, evictedDrafts }
      const failure = attempt(index)
      if (failure !== 'payload') return { failure, index, evictedDrafts }
    }
    return { failure: 'payload', index, evictedDrafts }
  }

  function isModifiedDraft(
    payload: DraftPayloadV2,
    entry: DraftEntryMeta,
  ): boolean {
    return typeof payload.isModified === 'boolean'
      ? payload.isModified
      : entry.isModified === true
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
      const entry = storedEntries[key]
      const path = entry?.path
      if (
        key === excludeKey ||
        !entry ||
        !path ||
        localEntries[key]?.path !== path
      )
        return []
      const payload = readPayload(workspaceId, key)
      return payload && isRedundantCopy(payload, entry)
        ? [{ key, path, data: payload.data, payload }]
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
    if (draftPayloadStorage() !== 'indexedDB') return false
    const workspaceId = currentWorkspaceId()
    const index = loadIndex(workspaceId)
    if (!index) return false
    const cached = scopeTokens.get(workspaceId)
    const stillCurrent = () =>
      currentWorkspaceId() === workspaceId &&
      scopeTokens.get(workspaceId) === cached &&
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
          if (
            policy.isOpen(candidate.path) ||
            !policy.matchesSaved(candidate.path, candidate.data)
          )
            return false
          const entry = readIndex(workspaceId)?.entries[candidate.key]
          return (
            stillCurrent() &&
            entry?.path === candidate.path &&
            !entry.isTemporary &&
            entry.generation === candidate.payload.generation &&
            isRedundantCopy(candidate.payload, entry)
          )
        },
      )
      // IndexedDB eviction retains the index slot for the next edit.
      // Its allocation must outlive the evicted copy.
      reclaimed ||= removed
    }
    return stillCurrent() && reclaimed
  }

  function restoreTargetPayload(
    workspaceId: string,
    draftKey: string,
    previousPayload: string | null,
    failed: DraftPayloadV2,
  ): boolean {
    if (readPayloadRaw(workspaceId, draftKey) !== encodeDraftPayload(failed))
      return true
    if (previousPayload === null) {
      return deletePayload(workspaceId, draftKey)
    }

    try {
      if (writePayloadRaw(workspaceId, draftKey, previousPayload)) return true
    } catch (error) {
      console.error(
        '[Workflow Drafts] Failed to restore target payload directly',
        error,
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
        error,
      )
      return false
    }
  }

  function getIndexEntry(
    index: DraftIndexV2,
    key: string,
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
        persistenceEpoch: payload.persistenceEpoch ?? undefined,
      }),
    ).length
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
          ...measureLocalStorage(),
        },
      },
    )
  }

  function pruneCurrentScopeDraft(path: string): boolean {
    if (!isStorageAvailable()) return false
    const workspaceId = currentWorkspaceId()
    const index = loadIndex(workspaceId)
    if (!index) return false
    repairs.forget(workspaceId, path)
    const { index: next, removedKey } = removeEntry(index, path)
    if (!removedKey) return deleteDisplaced(workspaceId, index, path)
    // Withdraw ownership and graph before publishing the removal, so a peer
    // that observes it cannot find evidence to restore the slot.
    if (
      !deleteOwnedPayload(
        workspaceId,
        removedKey,
        path,
        index.entries[removedKey],
      )
    )
      return false
    if (!persistIndex(workspaceId, next)) return false
    return deleteDisplaced(workspaceId, next, path)
  }

  function deleteDisplaced(scope: string, index: DraftIndexV2, path: string) {
    reportedQuotaByDraft.delete(lineageKey(scope, resolveDraftKey(index, path)))
    for (const key of registeredSlots(scope)) {
      if (Object.hasOwn(index.entries, key)) continue
      const owner = readRegistration(scope, key)
      if (owner === undefined) return false
      if (owner?.path === path && !deleteOwnedPayload(scope, key, path, owner))
        return false
    }
    return true
  }

  function ownsSlot(
    scope: string,
    key: string,
    path: string,
    entry: DraftEntryMeta,
  ) {
    const owner = readRegistration(scope, key)
    if (owner === undefined || entry.path !== path) return false
    if (owner && owner.path !== path) return false
    const payload = readPayload(scope, key)
    if (!payload)
      return (
        isPayloadStoreAuthoritative() && readPayloadRaw(scope, key) === null
      )
    if (!owner) return !entry.generation
    return true
  }

  function deleteOwnedPayload(
    scope: string,
    key: string,
    path: string,
    entry: DraftEntryMeta,
  ) {
    if (!ownsSlot(scope, key, path, entry)) return false
    if (!deletePayload(scope, key)) return false
    const owner = readRegistration(scope, key)
    if (owner === undefined) return false
    if (owner && !forgetRegistration(scope, key, owner.generation)) return false
    reportedQuotaByDraft.delete(lineageKey(scope, key))
    return true
  }

  function publishMove(
    scope: string,
    result: NonNullable<ReturnType<typeof moveEntry>>,
  ) {
    const key = result.oldKey
    const entry = result.index.entries[key]
    // Older clients advanced metadata on every move without recording
    // the graph revision. Capture it while the source still owns the slot.
    if (!entry.generation) {
      const graph = readPayload(scope, key)
      if (graph?.generation) return false
      if (graph) entry.payloadUpdatedAt = graph.updatedAt
    }
    const before = readRegistration(scope, key)
    if (
      before === undefined ||
      before?.generation !== entry.generation ||
      (before &&
        before.updatedAt > entry.updatedAt &&
        before.path !== entry.path)
    )
      return false
    if (
      !publishRegistration(scope, key, entry, () =>
        persistIndex(scope, result.index),
      )
    )
      return false
    repairs.queue(scope, key, entry)
    return true
  }

  /**
   * Explicit removal also removes the older workspace-scoped project copy.
   * A missing current payload is pruned separately so it cannot discard a
   * valid legacy draft.
   */
  function removeDraft(path: string): boolean {
    if (!pruneCurrentScopeDraft(path) || !removeLegacyDraftIfPresent(path))
      return false
    pendingLineageByPath.delete(lineageKey(currentWorkspaceId(), path))
    return true
  }

  /**
   * Moves a draft from one path to another (rename).
   */
  function moveDraft(oldPath: string, newPath: string, name: string): void {
    if (!isStorageAvailable()) return
    const workspaceId = currentWorkspaceId()
    let index = loadIndex(workspaceId)
    if (!index) return
    // A normal file rename can replace a dangling destination, but never
    // another tab's graph. A missing IndexedDB mirror proves nothing.
    if (oldPath !== newPath && getEntryByPath(index, newPath)) {
      const key = resolveDraftKey(index, newPath)
      if (
        !isPayloadStoreAuthoritative() ||
        readPayloadRaw(workspaceId, key) !== null
      )
        return
      index = removeKeys(index, [key])
    }
    const result = moveEntry(index, oldPath, newPath, name)

    // Allocated slots stay stable on rename. Only metadata changes;
    // a failed index write leaves the original payload and owner untouched.
    if (result) {
      if (!publishMove(workspaceId, result)) return
      reportedQuotaByDraft.delete(lineageKey(workspaceId, result.oldKey))
    }

    movePendingLineage(workspaceId, index, oldPath, newPath)
  }

  function tryMoveDraft(
    oldPath: string,
    newPath: string,
    name: string,
  ): boolean {
    if (!isStorageAvailable()) return false
    const workspaceId = currentWorkspaceId()
    if (oldPath !== newPath && hasDraft(newPath)) return false
    const index = loadIndex(workspaceId)
    if (!index) return false
    const result = moveEntry(index, oldPath, newPath, name)
    if (!result) return false

    if (!publishMove(workspaceId, result)) return false
    movePendingLineage(workspaceId, index, oldPath, newPath)
    reportedQuotaByDraft.delete(lineageKey(workspaceId, result.oldKey))
    return true
  }

  function hasDraft(path: string): boolean {
    if (!isStorageReadable()) return false
    const workspaceId = currentWorkspaceId()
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
    isModified?: boolean
    lineage?: DraftLineage
  } | null {
    const workspaceId = currentWorkspaceId()
    const index = fresh ? readIndex(workspaceId) : loadIndex(workspaceId)
    if (!index) return null
    const entry = getEntryByPath(index, path)
    if (!entry) return null

    const draftKey = resolveDraftKey(index, path)
    if (!index.order.includes(draftKey)) return null
    const payload = readPayload(workspaceId, draftKey)

    if (!payload) {
      if (!fresh) pruneMissingPayload(path)
      return null
    }
    if (replacedGraph(workspaceId, draftKey, entry, payload)) return null
    return draftFromPayload(entry, payload)
  }

  function draftFromPayload(entry: DraftEntryMeta, payload: DraftPayloadV2) {
    return {
      baseFingerprint: payload.baseFingerprint,
      data: payload.data,
      name: entry.name,
      isTemporary: entry.isTemporary,
      updatedAt: payload.updatedAt,
      isModified:
        typeof payload.isModified === 'boolean'
          ? payload.isModified
          : entry.isModified,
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
    const index = loadIndex(workspaceId)
    if (!index || !getEntryByPath(index, path)) {
      pendingLineageByPath.set(lineageKey(workspaceId, path), lineage)
      return
    }

    const draftKey = resolveDraftKey(index, path)
    const payload = readPayload(workspaceId, draftKey)
    if (
      payload &&
      payload.generation === index.entries[draftKey].generation &&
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
    const workspaceId = currentWorkspaceId()
    const index = loadIndex(workspaceId)
    if (!index) return
    const entry = getEntryByPath(index, path)
    if (!entry) return

    const draftKey = resolveDraftKey(index, path)
    persistIndex(workspaceId, {
      ...index,
      updatedAt: Date.now(),
      order: touchOrder(index.order, draftKey),
    })
  }

  function getMostRecentReadablePath(): string | null {
    const index = loadIndex(currentWorkspaceId())
    if (!index) return null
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
      },
    )
    if (!loaded || !stillCurrent()) return false
    markDraftUsed(path)
    return true
  }

  async function loadPersistedWorkflow(
    options: LoadPersistedWorkflowOptions,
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
   * Queued slot repairs survive: they are unacknowledged work, not cache, and
   * every pass re-validates against live storage and the payload gate.
   */
  function reset(): void {
    const workspaceId = currentWorkspaceId()
    scopeTokens.delete(workspaceId)
    saveFailureNotified = false
    lastLocalWrite = undefined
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
    isPersistencePaused,
  }
})
