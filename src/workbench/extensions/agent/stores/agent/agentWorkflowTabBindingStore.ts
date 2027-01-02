import { zeroUuid } from '@comfyorg/graph-model/uuid'
import {
  areWorkflowIdsEquivalent,
  getLegacyWorkflowId,
} from '@comfyorg/graph-model/workflowId'
import { isValidUuid } from '@comfyorg/shared-frontend-utils/formatUtil'
import { useEventListener } from '@vueuse/core'
import { defineStore } from 'pinia'
import { v5 as uuidv5 } from 'uuid'
import { computed, onScopeDispose, shallowReactive, toRaw, watch } from 'vue'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import type { LGraph } from '@/lib/litegraph/src/LGraph'
import {
  lenientJsonSerializer,
  useSafeLocalStorage,
} from '@/platform/storage/useSafeStorage'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { WorkflowSavedAsEvent } from '@/platform/workflow/management/stores/workflowStoreTypes'
import { clearLegacyAgentStorage } from '@/platform/workflow/persistence/base/storageIO'
import {
  getAccountStorageScope,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'
import { lastPersistedDraft } from '@/platform/workflow/persistence/lastPersistedDraft'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import { getProjectWorkflowMeta } from '@/platform/workspace/projects/projectWorkflowRegistry'
import { api } from '@/scripts/api'

const BINDING_TTL_MS = 30 * 24 * 60 * 60 * 1000

interface PersistedBinding {
  tabPath: string
  graphId: string | null
  confirmedAt: number
  legacyFingerprint?: string
  draftFingerprint?: string
  followsSaveAs?: true
  /** The copy's own cloud ID, recorded once a turn or chip has named it. */
  copyId?: string
  /** The original a Save As copy came from, so a reload can find it again. */
  saveAsSource?: SaveAsSource
  closed?: true
  /** The chat a Save As copy kept when its original started another one. */
  carriedChat?: string
}

interface SaveAsSource {
  tabPath: string
  graphId: string | null
}

type PersistedBindings = Record<string, PersistedBinding>

/** An open original, with the document it must still hold to stand for it. */
interface HeldSaveAsSource {
  tab: ComfyWorkflow
  graphId: string | null
}

/** A failed read is retried; a read that answered is kept. */
type StoredGraphIdRead =
  | { answered: true; graphId: string | undefined; fingerprint?: string }
  | {
      answered: false
    }

type FileGraphIdRead =
  | { outcome: 'read'; graphId: string | undefined }
  | { outcome: 'failed'; cause: unknown }

type ClosedFileLookup =
  | { outcome: 'found'; file: ComfyWorkflow }
  | { outcome: 'none' }
  | { outcome: 'failed'; cause: unknown }

const NO_CLOSED_FILE: ClosedFileLookup = { outcome: 'none' }

/** Delays before re-reading an original whose identity read failed. */
const STORED_GRAPH_ID_RETRY_MS = [500, 2000, 5000]

interface OpenTab {
  tab: ComfyWorkflow
  path: string
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || isNonEmptyString(value)
}

function isOptionalTrue(value: unknown): value is true | undefined {
  return value === undefined || value === true
}

function isSaveAsSource(value: unknown): value is SaveAsSource {
  if (typeof value !== 'object' || value === null) return false
  const { tabPath, graphId } = value as Record<string, unknown>
  return (
    isNonEmptyString(tabPath) && (graphId === null || isNonEmptyString(graphId))
  )
}

function isPersistedBinding(value: unknown): value is PersistedBinding {
  if (typeof value !== 'object' || value === null) return false
  const {
    tabPath,
    graphId,
    confirmedAt,
    followsSaveAs,
    copyId,
    saveAsSource,
    closed,
    carriedChat,
  } = value as Record<string, unknown>
  return (
    typeof tabPath === 'string' &&
    (graphId === null || isNonEmptyString(graphId)) &&
    typeof confirmedAt === 'number' &&
    (!('draftFingerprint' in value) || isValidUuid(value.draftFingerprint)) &&
    (!('legacyFingerprint' in value) || isValidUuid(value.legacyFingerprint)) &&
    [followsSaveAs, closed].every(isOptionalTrue) &&
    [copyId, carriedChat].every(isOptionalString) &&
    (saveAsSource === undefined ||
      (followsSaveAs === true && isSaveAsSource(saveAsSource)))
  )
}

function liveBindings(
  bindings: Record<string, unknown>,
  now: number,
): PersistedBindings {
  return Object.fromEntries(
    Object.entries(bindings).filter(
      (entry): entry is [string, PersistedBinding] =>
        isPersistedBinding(entry[1]) &&
        entry[1].confirmedAt + BINDING_TTL_MS >= now,
    ),
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readStoredBindings(
  storage: Storage,
  key: string,
): string | null | undefined {
  try {
    return storage.getItem(key)
  } catch {
    return undefined
  }
}

function parseBindings(
  serialized: string | null | undefined,
): Record<string, unknown> | undefined {
  if (serialized === undefined) return undefined
  if (serialized === null) return {}
  try {
    const parsed: unknown = JSON.parse(serialized)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function legacyFingerprint(tab: ComfyWorkflow): string | undefined {
  if (tab.isTemporary || !tab.originalContent) return undefined
  const id = graphIdIn(tab.originalContent)
  return id === zeroUuid || getLegacyWorkflowId(id)
    ? uuidv5(tab.originalContent, uuidv5.URL)
    : undefined
}

function bindingGraphId(
  graphId: string | undefined,
  previous: string | null,
): string | null {
  return isValidUuid(graphId) && graphId !== zeroUuid ? graphId : previous
}

function graphIdOf(tab: ComfyWorkflow): string | undefined {
  const activeId = tab.activeState?.id
  if (activeId !== undefined) return activeId
  return graphIdIn(tab.originalContent)
}

function graphIdIn(content: string | null): string | undefined {
  if (typeof content !== 'string') return undefined
  try {
    const parsed: unknown = JSON.parse(content)
    return typeof parsed === 'object' &&
      parsed !== null &&
      'id' in parsed &&
      isNonEmptyString(parsed.id)
      ? parsed.id
      : undefined
  } catch {
    return undefined
  }
}

async function readFileGraphId(path: string): Promise<FileGraphIdRead> {
  try {
    const response = await api.getUserData(path)
    if (response.status === 200)
      return { outcome: 'read', graphId: graphIdIn(await response.text()) }
    if (response.status === 404) return { outcome: 'read', graphId: undefined }
    return {
      outcome: 'failed',
      cause: new Error(
        `Reading the saved workflow answered ${response.status}`,
      ),
    }
  } catch (cause) {
    return { outcome: 'failed', cause }
  }
}

export const useAgentWorkflowTabBindingStore = defineStore(
  'agentWorkflowTabBinding',
  () => {
    clearLegacyAgentStorage()
    const storageKeyRef = computed(() =>
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
    )
    const bindingsStorage = safeLocalStorage.asStorage()
    const tabByWorkflow = useSafeLocalStorage<PersistedBindings>(
      storageKeyRef,
      {},
      {
        listenToStorageChanges: false,
        serializer: lenientJsonSerializer<PersistedBindings>({}, isRecord),
      },
    )
    tabByWorkflow.value = liveBindings(tabByWorkflow.value, Date.now())
    const workflows = useWorkflowStore()
    const boundInstances = shallowReactive(
      new Map<
        string,
        {
          tab: ComfyWorkflow
          tracker: ComfyWorkflow['changeTracker']
        }
      >(),
    )
    // Chat ownership moves to the copy. Document ownership stays with the
    // original instance, even if it is renamed before the index catches up.
    // The expected document id stays with it, because another window may
    // drop the persisted source while this window still holds the original.
    const saveAsSources = shallowReactive(new Map<string, HeldSaveAsSource>())
    const refusedInstances = shallowReactive(
      new Map<
        string,
        {
          tab: ComfyWorkflow
          reason: 'refused' | 'replaced'
        }
      >(),
    )
    // Document ids read from storage for restored tabs nobody has shown yet.
    // Loading such a tab would mark it as opened, and opening it would then
    // skip its missing node, model and media scans.
    const storedGraphIds = shallowReactive(
      new Map<
        ComfyWorkflow,
        { path: string; graphId: string | undefined; fingerprint?: string }
      >(),
    )
    const readingGraphIds = new Set<ComfyWorkflow>()
    const failedGraphIdReads = new Map<ComfyWorkflow, number>()
    const graphIdRetryTimers = new Set<ReturnType<typeof setTimeout>>()
    onScopeDispose(() => {
      graphIdRetryTimers.forEach(clearTimeout)
      graphIdRetryTimers.clear()
    })

    watch(storageKeyRef, () => {
      saveAsSources.clear()
      storedGraphIds.clear()
      boundInstances.clear()
      refusedInstances.clear()
      tabByWorkflow.value = liveBindings(tabByWorkflow.value, Date.now())
      workflows.openWorkflows
        .map((tab) => ({ tab, path: tab.path }))
        .forEach((open) => adoptOpenTab(open, false))
      workflows.openWorkflows.forEach(restoreSaveAsSource)
    })

    function isStorageEventForBindings(event: StorageEvent): boolean {
      return (
        event.storageArea === bindingsStorage &&
        (event.key === null || event.key === storageKeyRef.value)
      )
    }

    function nextBindingsFrom(
      stored: Record<string, unknown>,
    ): PersistedBindings {
      const now = Date.now()
      const next = liveBindings(stored, now)
      for (const [workflowId, current] of Object.entries(tabByWorkflow.value)) {
        if (Object.hasOwn(next, workflowId) || !boundInstances.has(workflowId))
          continue
        const incoming = stored[workflowId]
        if (
          isPersistedBinding(incoming) &&
          incoming.tabPath === current.tabPath &&
          incoming.graphId === current.graphId
        )
          next[workflowId] = {
            ...incoming,
            confirmedAt: Math.max(incoming.confirmedAt, current.confirmedAt),
          }
      }
      return next
    }

    function dropChangedOwners(next: PersistedBindings): void {
      for (const [workflowId, current] of Object.entries(tabByWorkflow.value)) {
        const incoming = Object.hasOwn(next, workflowId)
          ? next[workflowId]
          : undefined
        if (
          incoming?.tabPath === current.tabPath &&
          incoming.graphId === current.graphId &&
          incoming.closed === current.closed
        )
          continue
        boundInstances.delete(workflowId)
        refusedInstances.delete(workflowId)
      }
    }

    // Another tab moved the original. This tab's instance still sits at the
    // old path, so keeping it would write that path back on the next change.
    // A record without a source only means another tab closed its own copy
    // of the original; this tab's original is still open.
    function dropMovedSaveAsSources(next: PersistedBindings): void {
      for (const [workflowId, { tab }] of saveAsSources) {
        const record = Object.hasOwn(next, workflowId)
          ? next[workflowId]
          : undefined
        const source = record?.saveAsSource
        if (
          record?.followsSaveAs !== true ||
          (source !== undefined && source.tabPath !== tab.path)
        )
          saveAsSources.delete(workflowId)
      }
    }

    function syncFromStorage(event: StorageEvent): void {
      if (!isStorageEventForBindings(event)) return
      const serialized = readStoredBindings(
        bindingsStorage,
        storageKeyRef.value,
      )
      if (serialized === JSON.stringify(tabByWorkflow.value)) return
      const stored = parseBindings(serialized)
      if (stored === undefined) return
      const next = nextBindingsFrom(stored)
      dropChangedOwners(next)
      dropMovedSaveAsSources(next)
      tabByWorkflow.value = next
      workflows.openWorkflows
        .map((tab) => ({ tab, path: tab.path }))
        .forEach((open) => adoptOpenTab(open, false))
      workflows.openWorkflows.forEach(restoreSaveAsSource)
    }
    useEventListener(window, 'storage', syncFromStorage)

    function recordFor(workflowId: string): PersistedBinding | undefined {
      const record = anyRecordFor(workflowId)
      return record?.closed ? undefined : record
    }

    function anyRecordFor(workflowId: string): PersistedBinding | undefined {
      return Object.hasOwn(tabByWorkflow.value, workflowId)
        ? tabByWorkflow.value[workflowId]
        : undefined
    }

    function recordIdFor(tabPath: string): string | undefined {
      for (const [workflowId, record] of Object.entries(tabByWorkflow.value)) {
        if (record.tabPath === tabPath && !record.closed) return workflowId
      }
      return undefined
    }

    function isSameFile(
      record: PersistedBinding,
      graphId: string | undefined,
    ): boolean {
      return (
        isValidUuid(graphId) &&
        graphId !== zeroUuid &&
        graphId === record.graphId
      )
    }

    function showsSameFile(
      record: PersistedBinding,
      tab: ComfyWorkflow,
    ): boolean {
      const shownId = tab.activeState?.id
      return (
        isSameFile(record, documentIdOf(tab)) &&
        (shownId === undefined || isSameFile(record, shownId))
      )
    }

    function dropClosedRecordsAt(tabPath: string): void {
      for (const [workflowId, record] of Object.entries(tabByWorkflow.value)) {
        if (record.closed && record.tabPath === tabPath)
          delete tabByWorkflow.value[workflowId]
      }
    }

    function closeRecord(workflowId: string, tab: ComfyWorkflow): void {
      const record = tabByWorkflow.value[workflowId]
      if (
        tab.isTemporary ||
        record.followsSaveAs ||
        record.legacyFingerprint !== undefined ||
        !isValidUuid(record.graphId) ||
        record.graphId === zeroUuid
      ) {
        unbind(record.tabPath)
        return
      }
      boundInstances.delete(workflowId)
      refusedInstances.delete(workflowId)
      tabByWorkflow.value = {
        ...tabByWorkflow.value,
        [workflowId]: {
          tabPath: record.tabPath,
          graphId: record.graphId,
          confirmedAt: Date.now(),
          closed: true,
        },
      }
    }

    function reclaimClosedRecord(tab: ComfyWorkflow): void {
      if (tab.isTemporary || recordIdFor(tab.path) !== undefined) return
      const closed = Object.entries(tabByWorkflow.value).find(
        ([, record]) =>
          record.closed &&
          record.tabPath === tab.path &&
          showsSameFile(record, tab),
      )
      if (closed !== undefined) bind(closed[0], tab.path)
    }

    /** Whether the loaded tab still holds the document recorded for the workflow. */
    function holdsRecordedDocument(
      workflowId: string,
      tab: ComfyWorkflow,
    ): boolean {
      const record = anyRecordFor(workflowId)
      return record?.tabPath === tab.path && showsSameFile(record, tab)
    }

    function stillClosedAt(
      workflowId: string,
      { tabPath, graphId }: PersistedBinding,
      file: ComfyWorkflow,
    ): boolean {
      const record = anyRecordFor(workflowId)
      return (
        record?.closed === true &&
        record.tabPath === tabPath &&
        record.graphId === graphId &&
        recordIdFor(tabPath) === undefined &&
        workflows.getWorkflowByPath(tabPath) === file
      )
    }

    /** The saved file whose closed tab held the workflow, while it still holds that document. */
    async function closedFileFor(
      workflowId: string,
    ): Promise<ClosedFileLookup> {
      const record = anyRecordFor(workflowId)
      if (!record?.closed) return NO_CLOSED_FILE
      const file = workflows.getWorkflowByPath(record.tabPath)
      if (
        file === null ||
        file.isTemporary ||
        getProjectWorkflowMeta(file.instanceId) !== undefined
      )
        return NO_CLOSED_FILE
      const read = await readFileGraphId(file.path)
      if (read.outcome === 'failed') return read
      return isSameFile(record, read.graphId) &&
        stillClosedAt(workflowId, record, file)
        ? { outcome: 'found', file }
        : NO_CLOSED_FILE
    }

    function rememberOwner(workflowId: string, tab: ComfyWorkflow): void {
      const record = recordFor(workflowId)
      const fingerprint = legacyFingerprint(tab)
      const graphId = graphIdOf(tab)
      if (record && fingerprint) {
        const persisted =
          tab.changeTracker && lastPersistedDraft.get(tab.changeTracker)
        tabByWorkflow.value[workflowId] = {
          ...record,
          ...(persisted &&
            useWorkflowDraftStoreV2().getDraft(tab.path)?.data ===
              persisted && {
              draftFingerprint: uuidv5(persisted, uuidv5.URL),
            }),
          legacyFingerprint: fingerprint,
          graphId: bindingGraphId(graphId, record.graphId),
        }
      }
      refusedInstances.delete(workflowId)
      boundInstances.set(workflowId, {
        tab: toRaw(tab),
        tracker: toRaw(tab.changeTracker),
      })
    }

    function ownsLoadedGraph(workflowId: string, tab: ComfyWorkflow): boolean {
      const owner = boundInstances.get(workflowId)
      return (
        tab.changeTracker !== null &&
        owner?.tab === toRaw(tab) &&
        owner.tracker === toRaw(tab.changeTracker)
      )
    }

    useWorkflowDraftStoreV2().$onAction(({ name, args, after }) => {
      if (name !== 'saveDraft') return
      const [path, data] = args
      const id = recordIdFor(path)
      const tab = workflows.getWorkflowByPath(path)
      if (!id || !tab || !ownsLoadedGraph(id, tab)) return
      const record = recordFor(id)
      if (!record?.legacyFingerprint) return
      after((saved) => {
        if (saved && recordFor(id) === record)
          record.draftFingerprint = uuidv5(data, uuidv5.URL)
      })
    })

    function isVerifiedOwner(workflowId: string, tab: ComfyWorkflow): boolean {
      return boundInstances.get(workflowId)?.tab === toRaw(tab)
    }

    // The document id is the proof. A saved workflow may still claim a record
    // that predates ids, and a tab refused as a draft does not become the owner
    // by being saved in place at the record's path.
    function isUnreadUnfingerprinted(record: PersistedBinding): boolean {
      return record.graphId === null && record.legacyFingerprint === undefined
    }

    function claimable(
      workflowId: string,
      record: PersistedBinding,
      tab: ComfyWorkflow,
    ): boolean {
      const graphId = graphIdOf(tab)
      const refusal = refusedInstances.get(workflowId)
      if (
        refusal?.tab === toRaw(tab) &&
        (refusal.reason === 'refused' ||
          !tab.isLoaded ||
          isUnreadUnfingerprinted(record) ||
          graphId === undefined)
      )
        return false
      if (graphId === undefined) return !tab.isTemporary
      return matchesDocument(record, tab, graphId)
    }

    function matchesDocument(
      record: PersistedBinding,
      tab: ComfyWorkflow,
      graphId: string,
    ): boolean {
      if (isUnreadUnfingerprinted(record)) return !tab.isTemporary
      const fingerprint = record.legacyFingerprint
      if (fingerprint && tab.isLoaded && legacyFingerprint(tab) !== fingerprint)
        return (
          record.graphId !== null &&
          isValidUuid(record.graphId) &&
          record.graphId !== zeroUuid &&
          graphIdIn(tab.originalContent) === record.graphId &&
          graphId === record.graphId
        )
      if (
        record.graphId !== null &&
        areWorkflowIdsEquivalent(graphId, record.graphId, tab.legacyId)
      )
        return true
      return (
        fingerprint !== undefined && matchesLegacyState(record, tab, graphId)
      )
    }

    function matchesLegacyState(
      record: PersistedBinding,
      tab: ComfyWorkflow,
      graphId: string,
    ): boolean {
      return (
        !tab.isTemporary &&
        tab.isLoaded &&
        ((tab.content === tab.originalContent &&
          tab.initialState?.id === graphId) ||
          (tab.loadedDraftBaseFingerprint !== undefined &&
            tab.loadedDraftBaseFingerprint === record.legacyFingerprint) ||
          (record.draftFingerprint !== undefined &&
            tab.content !== null &&
            uuidv5(tab.content, uuidv5.URL) === record.draftFingerprint))
      )
    }

    function blockedByOccupant(
      workflowId: string,
      record: PersistedBinding,
    ): boolean {
      const occupant = workflows.openWorkflows.find(
        (tab) => tab.path === record.tabPath,
      )
      return (
        occupant !== undefined &&
        !ownsLoadedGraph(workflowId, occupant) &&
        !claimable(workflowId, record, occupant)
      )
    }

    function unbind(tabPath: string): void {
      for (const [workflowId, record] of Object.entries(tabByWorkflow.value)) {
        if (record.tabPath === tabPath) {
          delete tabByWorkflow.value[workflowId]
          boundInstances.delete(workflowId)
          refusedInstances.delete(workflowId)
        }
      }
    }

    /**
     * Drops one workflow's record wherever it sits. Path-keyed `unbind` would
     * take whichever workflow occupies the path now, which is the wrong one
     * once the tab has been rebound.
     */
    function unbindWorkflow(workflowId: string): void {
      if (!Object.hasOwn(tabByWorkflow.value, workflowId)) return
      delete tabByWorkflow.value[workflowId]
      boundInstances.delete(workflowId)
      refusedInstances.delete(workflowId)
    }

    workflows.$onAction(({ name, args }) => {
      if (name !== 'closeWorkflow') return
      const [tab] = args
      const id = recordIdFor(tab.path)
      if (!id || !isVerifiedOwner(id, tab) || ownsLoadedGraph(id, tab)) return
      if (tab.isLoaded) verifyLoadedOwner(tab)
      else if (
        holdsOtherDocument(tab, tabByWorkflow.value[id].graphId) &&
        !storedFingerprintMatches(tab, tabByWorkflow.value[id])
      )
        boundInstances.delete(id)
    })

    function releaseClosedTab({ tab, path }: OpenTab): void {
      for (const [id, source] of saveAsSources) {
        if (source.tab !== toRaw(tab)) continue
        saveAsSources.delete(id)
        forgetSaveAsSource(id)
      }
      // The original may close before its document was read. Only a tab that
      // proved to hold another document leaves the record in place.
      for (const [id, record] of Object.entries(tabByWorkflow.value)) {
        const source = record.saveAsSource
        if (
          record.followsSaveAs &&
          source?.tabPath === path &&
          record.tabPath !== path &&
          !saveAsSources.has(id) &&
          !holdsOtherDocument(tab, source.graphId)
        )
          forgetSaveAsSource(id)
      }
      storedGraphIds.delete(toRaw(tab))
      failedGraphIdReads.delete(toRaw(tab))
      const workflowId = recordIdFor(path)
      if (workflowId === undefined) return
      if (refusedInstances.get(workflowId)?.tab === toRaw(tab))
        refusedInstances.delete(workflowId)
      if (isVerifiedOwner(workflowId, tab)) closeRecord(workflowId, tab)
    }

    function adoptOpenTab({ tab, path }: OpenTab, restamp = true): void {
      reclaimClosedRecord(tab)
      const workflowId = recordIdFor(path)
      if (workflowId === undefined || boundInstances.has(workflowId)) return
      const record = tabByWorkflow.value[workflowId]
      if (!claimable(workflowId, record, tab)) {
        if (refusedInstances.get(workflowId)?.tab === toRaw(tab)) return
        refusedInstances.set(workflowId, {
          tab: toRaw(tab),
          reason: 'refused',
        })
        return
      }
      if (restamp)
        tabByWorkflow.value[workflowId] = {
          ...record,
          confirmedAt: Date.now(),
        }
      rememberOwner(workflowId, tab)
    }

    function forgetSaveAsSource(workflowId: string): void {
      const record = recordFor(workflowId)
      if (record?.saveAsSource === undefined) return
      const { saveAsSource: _dropped, ...rest } = record
      tabByWorkflow.value = { ...tabByWorkflow.value, [workflowId]: rest }
    }

    // After a reload only the persisted path and graph id remain, so the
    // original is matched the way a chat binding is: same path, same document,
    // and never the copy that now holds the chat.
    function restoreSaveAsSource(tab: ComfyWorkflow): void {
      for (const [workflowId, record] of Object.entries(tabByWorkflow.value)) {
        const source = record.saveAsSource
        if (
          !record.followsSaveAs ||
          source === undefined ||
          saveAsSources.has(workflowId) ||
          source.tabPath !== tab.path ||
          record.tabPath === tab.path ||
          tab.isTemporary
        )
          continue
        // An unloaded tab only proves the path. Read its document first, so a
        // file that replaced the original there is never taken for it.
        if (source.graphId !== null && documentIdOf(tab) === undefined) {
          readStoredGraphId(tab)
          continue
        }
        if (holdsOtherDocument(tab, source.graphId)) continue
        saveAsSources.set(workflowId, {
          tab: toRaw(tab),
          graphId: source.graphId,
        })
      }
    }

    // The file at the tab's path is the document. The live graph can be
    // re-identified on load while the file keeps its id, so it only counts
    // when no file id is known.
    function documentIdOf(tab: ComfyWorkflow): string | undefined {
      const fileId = graphIdIn(tab.originalContent)
      if (fileId !== undefined) return fileId
      const stored = storedGraphIds.get(toRaw(tab))
      if (stored?.path === tab.path && stored.graphId !== undefined)
        return stored.graphId
      return tab.activeState?.id
    }

    function storedFingerprintMatches(
      tab: ComfyWorkflow,
      record: PersistedBinding,
    ): boolean {
      const stored = storedGraphIds.get(toRaw(tab))
      return (
        record.legacyFingerprint !== undefined &&
        stored?.path === tab.path &&
        stored.fingerprint === record.legacyFingerprint
      )
    }

    function holdsOtherDocument(
      tab: ComfyWorkflow,
      expectedGraphId: string | null,
    ): boolean {
      const graphId = documentIdOf(tab)
      return (
        expectedGraphId !== null &&
        graphId !== undefined &&
        !areWorkflowIdsEquivalent(graphId, expectedGraphId, tab.legacyId)
      )
    }

    // Reads the stored file without loading the tab. A project workflow's
    // content comes from another API, so it stays unconfirmed until shown.
    function readStoredGraphId(tab: ComfyWorkflow): void {
      const raw = toRaw(tab)
      const path = tab.path
      if (
        readingGraphIds.has(raw) ||
        storedGraphIds.get(raw)?.path === path ||
        getProjectWorkflowMeta(tab.instanceId) !== undefined
      )
        return
      readingGraphIds.add(raw)
      void api
        .getUserData(path)
        .then(async (response): Promise<StoredGraphIdRead> => {
          if (response.status === 200) {
            const text = await response.text()
            return {
              answered: true,
              graphId: graphIdIn(text),
              fingerprint: uuidv5(text, uuidv5.URL),
            }
          }
          // A missing file is an answer. Any other status may clear up.
          return response.status === 404
            ? { answered: true, graphId: undefined }
            : { answered: false }
        })
        .catch((): StoredGraphIdRead => ({ answered: false }))
        .then((read) => {
          readingGraphIds.delete(raw)
          if (!workflows.openWorkflows.some((open) => toRaw(open) === raw)) {
            failedGraphIdReads.delete(raw)
            return
          }
          // Renamed while the read was in flight: the answer is for a path the
          // tab no longer has, so check the tab again where it is now.
          if (tab.path !== path) {
            restoreSaveAsSource(tab)
            return
          }
          if (!read.answered) {
            retryStoredGraphId(tab)
            return
          }
          failedGraphIdReads.delete(raw)
          storedGraphIds.set(raw, {
            path,
            graphId: read.graphId,
            fingerprint: read.fingerprint,
          })
          restoreSaveAsSource(tab)
        })
    }

    // A few delayed retries, then only later restoration events read again.
    function retryStoredGraphId(tab: ComfyWorkflow): void {
      const raw = toRaw(tab)
      const failures = failedGraphIdReads.get(raw) ?? 0
      failedGraphIdReads.set(raw, failures + 1)
      if (failures >= STORED_GRAPH_ID_RETRY_MS.length) return
      const timer = setTimeout(() => {
        graphIdRetryTimers.delete(timer)
        restoreSaveAsSource(tab)
      }, STORED_GRAPH_ID_RETRY_MS[failures])
      graphIdRetryTimers.add(timer)
    }

    // An original renamed before its document was read has no instance to
    // follow yet, so its persisted path moves with the tab instead.
    function followRenamedUnreadSaveAsSources(
      open: OpenTab[],
      previous: OpenTab[],
    ): void {
      let next: PersistedBindings | undefined
      for (const { tab, path } of open) {
        const before = previous.find((entry) => entry.tab === tab)
        if (before === undefined || before.path === path) continue
        for (const [workflowId, record] of Object.entries(
          next ?? tabByWorkflow.value,
        )) {
          const source = record.saveAsSource
          if (
            !record.followsSaveAs ||
            source?.tabPath !== before.path ||
            record.tabPath === path ||
            saveAsSources.has(workflowId) ||
            holdsOtherDocument(tab, source.graphId)
          )
            continue
          next ??= { ...tabByWorkflow.value }
          next[workflowId] = {
            ...record,
            saveAsSource: { ...source, tabPath: path },
          }
        }
      }
      if (next !== undefined) tabByWorkflow.value = next
    }

    // A cached original can be force-reloaded with another document at the
    // same path. It no longer stands for the original.
    function dropReplacedSaveAsSources(): void {
      for (const [workflowId, { tab, graphId }] of saveAsSources) {
        if (holdsOtherDocument(tab, graphId)) saveAsSources.delete(workflowId)
      }
    }

    function persistSaveAsSourcePaths(): void {
      let next: PersistedBindings | undefined
      for (const [workflowId, { tab }] of saveAsSources) {
        const record = recordFor(workflowId)
        if (
          record?.saveAsSource === undefined ||
          record.saveAsSource.tabPath === tab.path
        )
          continue
        next ??= { ...tabByWorkflow.value }
        next[workflowId] = {
          ...record,
          saveAsSource: { ...record.saveAsSource, tabPath: tab.path },
        }
      }
      if (next !== undefined) tabByWorkflow.value = next
    }

    function followRenamedTabs(open: OpenTab[], previous: OpenTab[]): void {
      const moves = open.flatMap(({ tab, path }) => {
        const before = previous.find((entry) => entry.tab === tab)
        if (before === undefined || before.path === path) return []
        const workflowId = recordIdFor(before.path)
        if (workflowId === undefined || !isVerifiedOwner(workflowId, tab))
          return []
        const record = tabByWorkflow.value[workflowId]
        const graphId = graphIdOf(tab)
        const sameDocument =
          graphId === undefined ||
          isUnreadUnfingerprinted(record) ||
          matchesDocument(record, tab, graphId)
        if (sameDocument) return [{ workflowId, tab, path, record }]
        boundInstances.delete(workflowId)
        refusedInstances.set(workflowId, {
          tab: toRaw(tab),
          reason: 'refused',
        })
        return []
      })
      if (moves.length === 0) return
      const moving = new Set(moves.map(({ workflowId }) => workflowId))
      const next = Object.fromEntries(
        Object.entries(tabByWorkflow.value).filter(
          ([workflowId, record]) =>
            moving.has(workflowId) ||
            !moves.some(({ path }) => path === record.tabPath),
        ),
      )
      for (const workflowId of Object.keys(tabByWorkflow.value)) {
        if (Object.hasOwn(next, workflowId)) continue
        boundInstances.delete(workflowId)
        refusedInstances.delete(workflowId)
      }
      for (const { workflowId, tab, path, record } of moves) {
        rememberOwner(workflowId, tab)
        next[workflowId] = {
          tabPath: path,
          graphId: record.legacyFingerprint
            ? bindingGraphId(graphIdOf(tab), record.graphId)
            : (graphIdOf(tab) ?? record.graphId),
          confirmedAt: Date.now(),
          ...(record.legacyFingerprint !== undefined && {
            legacyFingerprint: record.legacyFingerprint,
          }),
          ...(record.draftFingerprint !== undefined && {
            draftFingerprint: record.draftFingerprint,
          }),
          ...(record.followsSaveAs && { followsSaveAs: true }),
          ...(record.copyId !== undefined && { copyId: record.copyId }),
          ...(record.saveAsSource && { saveAsSource: record.saveAsSource }),
          ...(record.carriedChat !== undefined && {
            carriedChat: record.carriedChat,
          }),
        }
      }
      tabByWorkflow.value = next
    }

    function refuseDestinationRecord(
      open: OpenTab[],
      previous: OpenTab[],
    ): void {
      for (const { tab, path } of open) {
        const before = previous.find((entry) => entry.tab === tab)
        if (before === undefined || before.path === path) continue
        dropClosedRecordsAt(path)
        const workflowId = recordIdFor(path)
        if (workflowId === undefined || isVerifiedOwner(workflowId, tab))
          continue
        if (open.some((entry) => isVerifiedOwner(workflowId, entry.tab)))
          refusedInstances.set(workflowId, {
            tab: toRaw(tab),
            reason: 'refused',
          })
        else unbindWorkflow(workflowId)
      }
    }

    watch(
      (): OpenTab[] =>
        workflows.openWorkflows.map((tab) => ({ tab, path: tab.path })),
      (open, previous = []) => {
        previous
          .filter(({ tab }) => !open.some((entry) => entry.tab === tab))
          .forEach(releaseClosedTab)
        followRenamedTabs(open, previous)
        refuseDestinationRecord(open, previous)
        followRenamedUnreadSaveAsSources(open, previous)
        open.forEach((entry) => adoptOpenTab(entry))
        open.forEach(({ tab }) => restoreSaveAsSource(tab))
        persistSaveAsSourcePaths()
      },
      { immediate: true },
    )

    function refreshSavedGraphId(workflowId: string, tab: ComfyWorkflow): void {
      const record = tabByWorkflow.value[workflowId]
      const graphId = graphIdOf(tab)
      if (
        record.legacyFingerprint !== undefined &&
        graphId !== undefined &&
        graphIdIn(tab.originalContent) === graphId &&
        (graphId === zeroUuid || !isValidUuid(graphId))
      ) {
        const fingerprint = legacyFingerprint(tab)
        if (
          fingerprint !== undefined &&
          fingerprint !== record.legacyFingerprint
        ) {
          const { draftFingerprint: _stale, ...rest } = record
          tabByWorkflow.value[workflowId] = {
            ...rest,
            legacyFingerprint: fingerprint,
          }
        }
        return
      }
      if (
        !isValidUuid(graphId) ||
        graphId === zeroUuid ||
        isUnreadUnfingerprinted(record)
      )
        return
      if (graphIdIn(tab.originalContent) === graphId) {
        if (record.graphId === graphId && !record.legacyFingerprint) return
        const next = { ...record, graphId }
        delete next.legacyFingerprint
        delete next.draftFingerprint
        tabByWorkflow.value[workflowId] = next
      } else if (hasNewRuntimeId(record, tab, graphId)) {
        tabByWorkflow.value[workflowId] = { ...record, graphId }
      }
    }

    function hasNewRuntimeId(
      record: PersistedBinding,
      tab: ComfyWorkflow,
      graphId: string,
    ): boolean {
      return (
        record.legacyFingerprint !== undefined &&
        graphId !== record.graphId &&
        tab.initialState?.id === graphId &&
        legacyFingerprint(tab) === record.legacyFingerprint
      )
    }

    function verifyLoadedOwner(tab: ComfyWorkflow): void {
      if (!tab.isLoaded) return
      reclaimClosedRecord(tab)
      const id = recordIdFor(tab.path)
      if (id === undefined) return
      if (ownsLoadedGraph(id, tab)) {
        refreshSavedGraphId(id, tab)
        return
      }
      if (claimable(id, tabByWorkflow.value[id], tab)) rememberOwner(id, tab)
      else if (isVerifiedOwner(id, tab)) {
        boundInstances.delete(id)
        refusedInstances.set(id, {
          tab: toRaw(tab),
          reason: 'replaced',
        })
      }
    }

    watch(
      () =>
        workflows.openWorkflows.map((tab) => [
          tab.path,
          tab.changeTracker,
          tab.isLoaded,
          tab.isModified,
          tab.legacyId,
          graphIdOf(tab),
          documentIdOf(tab),
        ]),
      () => {
        workflows.openWorkflows.forEach(verifyLoadedOwner)
        dropReplacedSaveAsSources()
        workflows.openWorkflows.forEach(restoreSaveAsSource)
      },
    )

    function followSavedAs({ source, target }: WorkflowSavedAsEvent): void {
      const workflowId = recordIdFor(source.path)
      if (workflowId === undefined || !isVerifiedOwner(workflowId, source))
        return
      const record = tabByWorkflow.value[workflowId]
      const sourceGraphId = graphIdOf(source)
      if (
        sourceGraphId !== undefined &&
        record.graphId !== null &&
        !areWorkflowIdsEquivalent(
          sourceGraphId,
          record.graphId,
          source.legacyId,
        )
      )
        return
      dropClosedRecordsAt(target.path)
      const occupant = recordIdFor(target.path)
      if (occupant !== undefined && occupant !== workflowId)
        unbindWorkflow(occupant)
      refusedInstances.delete(workflowId)
      // Record the id the original is checked against later: its file's.
      const saveAsSource: SaveAsSource | undefined = record.followsSaveAs
        ? record.saveAsSource
        : {
            tabPath: source.path,
            graphId: documentIdOf(source) ?? record.graphId,
          }
      if (!record.followsSaveAs && saveAsSource)
        saveAsSources.set(workflowId, {
          tab: toRaw(source),
          graphId: saveAsSource.graphId,
        })
      rememberOwner(workflowId, target)
      tabByWorkflow.value = {
        ...tabByWorkflow.value,
        [workflowId]: {
          tabPath: target.path,
          graphId: graphIdOf(target) ?? null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
          ...(saveAsSource && { saveAsSource }),
        },
      }
      const { copyId } = record
      if (
        copyId === undefined ||
        copyId === workflowId ||
        recordFor(copyId) !== undefined
      )
        return
      rememberOwner(copyId, source)
      refusedInstances.delete(copyId)
      tabByWorkflow.value = {
        ...tabByWorkflow.value,
        [copyId]: {
          tabPath: source.path,
          graphId: graphIdOf(source) ?? null,
          confirmedAt: Date.now(),
        },
      }
    }
    onScopeDispose(workflows.onWorkflowSavedAs(followSavedAs).off)

    function followsSaveAs(workflowId: string): boolean {
      return recordFor(workflowId)?.followsSaveAs === true
    }

    /** The workflow whose Save As record carries its chat on this document. */
    function saveAsCarrierFor(tab: ComfyWorkflow): string | undefined {
      const workflowId = recordIdFor(tab.path)
      if (workflowId === undefined || !isVerifiedOwner(workflowId, tab))
        return undefined
      const record = tabByWorkflow.value[workflowId]
      const graphId = graphIdOf(tab)
      return record.followsSaveAs === true &&
        record.graphId !== null &&
        graphId !== undefined &&
        areWorkflowIdsEquivalent(graphId, record.graphId, tab.legacyId)
        ? workflowId
        : undefined
    }

    /** Gives a Save As copy its own record and chat, and the original its id back. */
    function settleSaveAs(
      workflowId: string,
      copyId: string,
      chatId: string,
    ): void {
      const source = saveAsSources.get(workflowId)?.tab
      const copyPath = recordFor(workflowId)?.tabPath
      if (source === undefined || copyPath === undefined) return
      saveAsSources.delete(workflowId)
      bind(copyId, copyPath)
      tabByWorkflow.value = {
        ...tabByWorkflow.value,
        [copyId]: { ...tabByWorkflow.value[copyId], carriedChat: chatId },
      }
      bind(workflowId, source.path)
    }

    function carriedChatFor(workflowId: string): string | undefined {
      return recordFor(workflowId)?.carriedChat
    }

    /** The Save As copy that kept this chat, whose server row still names the original. */
    function workflowCarrying(chatId: string): string | undefined {
      return Object.keys(tabByWorkflow.value).find(
        (workflowId) => carriedChatFor(workflowId) === chatId,
      )
    }

    /** Routes the copy's own id to its tab without moving the chat. */
    function routeSaveAsCopy(tab: ComfyWorkflow, copyId: string): void {
      const carrier = saveAsCarrierFor(tab)
      if (carrier === undefined || carrier === copyId) return
      const record = tabByWorkflow.value[carrier]
      if (record.copyId === copyId) return
      tabByWorkflow.value = {
        ...tabByWorkflow.value,
        [carrier]: { ...record, copyId },
      }
    }

    /** The open copy tab a verified Save As record routes `copyId` to. */
    function saveAsCopyTabFor(copyId: string): ComfyWorkflow | undefined {
      for (const [workflowId, record] of Object.entries(tabByWorkflow.value)) {
        if (record.copyId !== copyId) continue
        const tab = workflows.getWorkflowByPath(record.tabPath)
        if (tab !== null && saveAsCarrierFor(tab) === workflowId) return tab
      }
      return undefined
    }

    function matchesWorkflow(
      workflowId: string,
      workflow: ComfyWorkflow,
    ): boolean {
      return !workflow.isTemporary || isVerifiedOwner(workflowId, workflow)
    }

    function savedDraftFingerprint(tab: ComfyWorkflow): string | undefined {
      const draft = useWorkflowDraftStoreV2().getDraft(tab.path)
      if (!draft || tab.content === null || draft.data !== tab.content)
        return undefined
      return uuidv5(draft.data, uuidv5.URL)
    }

    function carriedFingerprints(
      workflowId: string,
      tabPath: string,
      workflow: ComfyWorkflow | null,
    ): Pick<PersistedBinding, 'legacyFingerprint' | 'draftFingerprint'> {
      if (!workflow) return {}
      const current = recordFor(workflowId)
      if (current?.tabPath === tabPath && isVerifiedOwner(workflowId, workflow))
        return {
          ...(current.legacyFingerprint !== undefined && {
            legacyFingerprint: current.legacyFingerprint,
          }),
          ...(current.draftFingerprint !== undefined && {
            draftFingerprint: current.draftFingerprint,
          }),
        }
      const draft =
        legacyFingerprint(workflow) !== undefined
          ? savedDraftFingerprint(workflow)
          : undefined
      return draft !== undefined ? { draftFingerprint: draft } : {}
    }

    function bind(workflowId: string, tabPath: string): void {
      const current = recordFor(workflowId)
      const keepsSaveAs =
        current?.followsSaveAs === true && current.tabPath === tabPath
      const workflow = workflows.getWorkflowByPath(tabPath)
      const graphId = workflow ? graphIdOf(workflow) : undefined
      const copyId =
        keepsSaveAs &&
        workflow !== null &&
        current.graphId !== null &&
        graphId !== undefined &&
        areWorkflowIdsEquivalent(graphId, current.graphId, workflow.legacyId)
          ? current.copyId
          : undefined
      const fingerprints = carriedFingerprints(workflowId, tabPath, workflow)
      unbind(tabPath)
      refusedInstances.delete(workflowId)
      tabByWorkflow.value = {
        ...tabByWorkflow.value,
        [workflowId]: {
          tabPath,
          graphId:
            fingerprints.legacyFingerprint && current
              ? bindingGraphId(graphId, current.graphId)
              : (graphId ?? null),
          confirmedAt: Date.now(),
          ...fingerprints,
          ...(keepsSaveAs && { followsSaveAs: true }),
          ...(copyId !== undefined && { copyId }),
          ...(current?.tabPath === tabPath &&
            current.carriedChat !== undefined && {
              carriedChat: current.carriedChat,
            }),
          ...(keepsSaveAs &&
            current.saveAsSource && { saveAsSource: current.saveAsSource }),
        },
      }
      if (workflow) rememberOwner(workflowId, workflow)
      else boundInstances.delete(workflowId)
    }

    function tabPathFor(
      workflowId: string,
      owner: 'chat' | 'document' = 'chat',
    ): string | undefined {
      if (owner === 'document' && followsSaveAs(workflowId)) {
        const source = saveAsSources.get(workflowId)
        const open = workflows.openWorkflows.find(
          (tab) => toRaw(tab) === source?.tab,
        )
        return open !== undefined &&
          source !== undefined &&
          !holdsOtherDocument(open, source.graphId)
          ? open.path
          : undefined
      }
      const record = recordFor(workflowId)
      return record !== undefined && !blockedByOccupant(workflowId, record)
        ? record.tabPath
        : undefined
    }

    function workflowIdFor(tabPath: string): string | undefined {
      const workflowId = recordIdFor(tabPath)
      return workflowId !== undefined &&
        !blockedByOccupant(workflowId, tabByWorkflow.value[workflowId])
        ? workflowId
        : undefined
    }

    /** The workflow id whose edits live in `tabPath`'s document, not merely its chat. */
    function documentWorkflowIdFor(tabPath: string): string | undefined {
      const chatId = workflowIdFor(tabPath)
      if (chatId !== undefined)
        return followsSaveAs(chatId) ? undefined : chatId
      return Object.keys(tabByWorkflow.value).find(
        (id) => followsSaveAs(id) && tabPathFor(id, 'document') === tabPath,
      )
    }

    function workflowIdForGraph(rootGraph: LGraph): string | undefined {
      const exactOwners = workflows.openWorkflows.filter(
        (tab) => tab.graph === rootGraph,
      )
      if (exactOwners.length !== 0)
        return exactOwners.length === 1
          ? workflowIdFor(exactOwners[0].path)
          : undefined
      const identityOwners = workflows.openWorkflows.filter((tab) => {
        const graphId = graphIdOf(tab)
        return (
          graphId !== undefined &&
          areWorkflowIdsEquivalent(graphId, rootGraph.id, tab.legacyId)
        )
      })
      return identityOwners.length === 1
        ? workflowIdFor(identityOwners[0].path)
        : undefined
    }

    return {
      bind,
      followsSaveAs,
      saveAsCarrierFor,
      settleSaveAs,
      carriedChatFor,
      workflowCarrying,
      routeSaveAsCopy,
      saveAsCopyTabFor,
      unbind,
      unbindWorkflow,
      closedFileFor,
      holdsRecordedDocument,
      matchesWorkflow,
      tabPathFor,
      workflowIdFor,
      documentWorkflowIdFor,
      workflowIdForGraph,
    }
  },
)
