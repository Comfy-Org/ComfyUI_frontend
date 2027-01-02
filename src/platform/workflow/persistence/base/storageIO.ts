import { reportError } from '@comfyorg/telemetry/reportError'

import type {
  SafeStorage,
  StorageWriteOutcome,
} from '@/base/storage/safeStorage'
import {
  safeLocalStorage,
  safeSessionStorage,
} from '@/base/storage/safeStorage'
import { KEPT_BUILD_KEY } from '@/platform/workspace/platformFrame/platformFrameBuild'

import {
  clearMirroredPayloads,
  deleteMirroredPayload,
  deleteMirroredPayloads,
  decodeDraftPayload,
  draftIndexKey,
  draftPayloadStorage,
  encodeDraftPayload,
  isDraftPayloadStoreReady,
  localDraftPayloadPrefix,
  mirroredPayloadIds,
  readMirroredPayload,
  rollbackMirroredPayload,
  writeMirroredPayload,
} from './draftPayloadStore'
import type {
  ActivePathPointer,
  DraftEntryMeta,
  DraftIndexV2,
  DraftPayloadV2,
  OpenPathsPointer,
} from './draftTypes'
import { isDraftIndexV2 } from './draftTypes'
import { StorageKeys } from './storageKeys'

type StorageAvailability = 'available' | 'unavailable'
type WorkflowStorageFencePolicy = 'identity' | 'workspace'
export interface WorkflowStorageFence {
  release(): void
  releaseAndResumePersistence(): boolean
}
const workflowStorageAuthFenceToken = Symbol('workflow-storage-auth-fence')
export interface WorkflowStorageAuthFence {
  readonly [workflowStorageAuthFenceToken]: true
}
type WorkflowStorageState =
  | { status: 'ready'; availability: StorageAvailability }
  | {
      status: 'transitioning'
      resumeAvailability: StorageAvailability
      transitions: ReadonlyMap<symbol, WorkflowStorageFencePolicy>
    }

let workflowStorageState: WorkflowStorageState = {
  status: 'ready',
  availability: 'available',
}
interface PendingWorkflowPersistence {
  flush: () => void
  cancel: () => void
  resumeAfterAbort: () => void
}

let authStateFence:
  | {
      fence: WorkflowStorageFence
      owner: WorkflowStorageAuthFence
    }
  | undefined

const pendingWorkflowPersistence = new Set<PendingWorkflowPersistence>()

export function registerWorkflowPersistence(
  pending: PendingWorkflowPersistence,
): () => void {
  pendingWorkflowPersistence.add(pending)
  return () => pendingWorkflowPersistence.delete(pending)
}

const workflowPersistenceErrorTypes = {
  flush: 'failure_flushing_workflow_persistence',
  cancel: 'failure_cancelling_workflow_persistence',
  resumeAfterAbort: 'failure_resuming_workflow_persistence',
} satisfies Record<keyof PendingWorkflowPersistence, string>

function runPendingWorkflowPersistence(
  operation: keyof PendingWorkflowPersistence,
): void {
  for (const pending of pendingWorkflowPersistence) {
    try {
      pending[operation]()
    } catch (error) {
      reportError(error, {
        surface: 'workspace',
        errorType: workflowPersistenceErrorTypes[operation],
        level: 'error',
      })
    }
  }
}

export function isStorageAvailable(): boolean {
  return (
    safeLocalStorage.isPersistent &&
    workflowStorageState.status === 'ready' &&
    workflowStorageState.availability === 'available'
  )
}

export function isWorkflowStorageTransitioning(): boolean {
  return workflowStorageState.status === 'transitioning'
}

export function markStorageUnavailable(): void {
  workflowStorageState =
    workflowStorageState.status === 'transitioning'
      ? { ...workflowStorageState, resumeAvailability: 'unavailable' }
      : { status: 'ready', availability: 'unavailable' }
}

export function isStorageReadable(): boolean {
  if (workflowStorageState.status === 'ready') {
    return workflowStorageState.availability === 'available'
  }
  return (
    [...workflowStorageState.transitions.values()].every(
      (policy) => policy === 'workspace',
    ) && workflowStorageState.resumeAvailability === 'available'
  )
}

/** @internal Test-only: do not call from production code paths. */
export function resetStorageAvailable(): void {
  workflowStorageState = { status: 'ready', availability: 'available' }
  authStateFence = undefined
  allowNextSignOutDraftCleanup()
}

function isDraftWritten(outcome: StorageWriteOutcome): boolean {
  if (outcome.result === 'failed') throw outcome.error
  return outcome.result === 'ok'
}

function isValidPersistedIndexEntry(
  entry: unknown,
): entry is Record<string, unknown> {
  if (typeof entry !== 'object' || entry === null) return false
  const value = entry as Record<string, unknown>
  return (
    typeof value.path === 'string' &&
    value.path.length > 0 &&
    typeof value.name === 'string' &&
    typeof value.isTemporary === 'boolean' &&
    typeof value.updatedAt === 'number' &&
    Number.isFinite(value.updatedAt)
  )
}

function normalizeIndexEntry(
  entry: unknown,
): DraftIndexV2['entries'][string] | null {
  if (!isValidPersistedIndexEntry(entry)) return null

  const normalized = { ...entry }
  if (typeof normalized.generation !== 'string') delete normalized.generation
  if (!Number.isFinite(normalized.payloadUpdatedAt))
    delete normalized.payloadUpdatedAt
  if (
    'isModified' in normalized &&
    typeof normalized.isModified !== 'boolean'
  ) {
    delete normalized.isModified
  }
  return normalized as unknown as DraftIndexV2['entries'][string]
}

function sanitizeIndexOrder(
  order: unknown[],
  entries: DraftIndexV2['entries'],
): string[] {
  const seen = new Set<string>()
  return order.filter((draftKey): draftKey is string => {
    if (
      typeof draftKey !== 'string' ||
      !Object.hasOwn(entries, draftKey) ||
      seen.has(draftKey)
    ) {
      return false
    }
    seen.add(draftKey)
    return true
  })
}

function sanitizeIndexEntries(index: DraftIndexV2): DraftIndexV2 {
  const entries = Object.fromEntries(
    Object.entries(index.entries).flatMap(([draftKey, entry]) => {
      const normalized = normalizeIndexEntry(entry)
      return normalized ? [[draftKey, normalized] as const] : []
    }),
  )

  return {
    ...index,
    order: sanitizeIndexOrder(index.order, entries),
    entries,
  }
}

/**
 * Reads and parses the draft index from localStorage.
 */
export function readIndex(workspaceId: string): DraftIndexV2 | null {
  return readIndexSnapshot(workspaceId) ?? null
}

/** Only an absent key (undefined) permits creating a new index. */
export function readIndexSnapshot(
  workspaceId: string,
): DraftIndexV2 | null | undefined {
  if (!isStorageReadable() || !isDraftPayloadStoreReady()) return null

  try {
    const key = draftIndexKey(workspaceId)
    const result = safeLocalStorage.read(key)
    if (!result.ok) return null
    if (result.value === null) return undefined

    return parseDraftIndex(result.value)
  } catch {
    return null
  }
}

export interface DraftIndexRegressions {
  /** Entries the write dropped; their payloads decide re-registration. */
  removed: Array<[string, DraftEntryMeta]>
  /** Surviving entries the write rewound to an older `updatedAt`. */
  reverted: Array<[string, DraftEntryMeta]>
}

/**
 * Reports the state a concurrent index write regressed: slots it dropped and
 * surviving entries it rewound to an older revision. Any synchronous writer
 * (save, rename, touch or delete built from a stale snapshot) can regress both
 * classes; a reader that repairs both converges without a cross-tab mutex.
 * An equal `updatedAt` keeps the committed document: same-millisecond writers
 * resolve in commit-arrival order.
 */
export function draftIndexRegressions(
  workspaceId: string,
  event: StorageEvent,
): DraftIndexRegressions {
  const removed: Array<[string, DraftEntryMeta]> = []
  const reverted: Array<[string, DraftEntryMeta]> = []
  if (
    event.key !== draftIndexKey(workspaceId) ||
    !event.oldValue ||
    !event.newValue
  )
    return { removed, reverted }
  const before = parseDraftIndex(event.oldValue)
  const after = parseDraftIndex(event.newValue)
  if (!before || !after) return { removed, reverted }
  for (const [key, entry] of Object.entries(before.entries)) {
    const written = Object.hasOwn(after.entries, key)
      ? after.entries[key]
      : undefined
    if (!written) removed.push([key, entry])
    else if (entry.updatedAt > written.updatedAt) reverted.push([key, entry])
  }
  return { removed, reverted }
}

function parseDraftIndex(raw: string) {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isDraftIndexV2(parsed)) return null

    return sanitizeIndexEntries(parsed)
  } catch {
    return null
  }
}

/**
 * Writes the draft index to localStorage.
 */
export function writeIndex(workspaceId: string, index: DraftIndexV2): boolean {
  if (!isStorageAvailable() || !isDraftPayloadStoreReady()) return false

  const key = draftIndexKey(workspaceId)
  return isDraftWritten(safeLocalStorage.write(key, JSON.stringify(index)))
}

function payloadId(workspaceId: string, draftKey: string): string {
  return `${workspaceId}:${draftKey}`
}

/** Reads the exact serialized draft payload without parsing workflow data. */
export function readPayloadRaw(
  workspaceId: string,
  draftKey: string,
): string | null | undefined {
  if (!isStorageReadable()) return undefined
  const prefix = localDraftPayloadPrefix(workspaceId)
  if (prefix === null) return undefined
  const result = safeLocalStorage.read(`${prefix}${draftKey}`)
  return result.ok ? result.value : undefined
}

/** Writes an exact serialized draft payload. Used for lossless rollback. */
export function writePayloadRaw(
  workspaceId: string,
  draftKey: string,
  serializedPayload: string,
): boolean {
  if (!isStorageAvailable()) return false
  const prefix = localDraftPayloadPrefix(workspaceId)
  if (prefix === null) return false
  localPayloadRevision++
  return isDraftWritten(
    safeLocalStorage.write(`${prefix}${draftKey}`, serializedPayload),
  )
}

export function readPayload(
  workspaceId: string,
  draftKey: string,
): DraftPayloadV2 | null {
  if (!isStorageReadable()) return null
  const storage = draftPayloadStorage()
  if (storage === 'pending') return null
  if (storage === 'indexedDB')
    return readMirroredPayload(payloadId(workspaceId, draftKey))

  try {
    const prefix = localDraftPayloadPrefix(workspaceId)
    if (prefix === null) return null
    const key = `${prefix}${draftKey}`
    const json = safeLocalStorage.getItem(key)
    if (!json) return null

    return decodeDraftPayload(json)
  } catch {
    return null
  }
}

// Same-document writes do not dispatch a storage event.
let localPayloadRevision = 0

export function getLocalPayloadRevision(): number {
  return localPayloadRevision
}

export function writePayload(
  workspaceId: string,
  draftKey: string,
  payload: DraftPayloadV2,
): boolean {
  if (!isStorageAvailable()) return false
  const storage = draftPayloadStorage()
  if (storage === 'pending') return false
  if (storage === 'indexedDB')
    return writeMirroredPayload(payloadId(workspaceId, draftKey), payload)

  localPayloadRevision++
  const raw = encodeDraftPayload(payload)
  if (raw === null) return false
  const prefix = localDraftPayloadPrefix(workspaceId, payload)
  if (prefix === null) return false
  const key = `${prefix}${draftKey}`
  if (!isDraftWritten(safeLocalStorage.write(key, raw))) return false
  if (decodeDraftPayload(raw) !== null) return true
  safeLocalStorage.removeItem(key)
  return false
}

/**
 * Undoes `failed` after its index write failed, restoring `previous` (or
 * removing the payload) unless a newer write replaced it.
 */
export function rollbackPayload(
  workspaceId: string,
  draftKey: string,
  failed: DraftPayloadV2,
  previous: DraftPayloadV2 | null,
): void {
  if (draftPayloadStorage() === 'indexedDB') {
    rollbackMirroredPayload(payloadId(workspaceId, draftKey), failed, previous)
    return
  }
  if (previous) writePayload(workspaceId, draftKey, previous)
  else deletePayload(workspaceId, draftKey)
}

export function deletePayload(workspaceId: string, draftKey: string): boolean {
  if (!isStorageAvailable()) return false
  const storage = draftPayloadStorage()
  if (storage === 'pending') return false
  if (storage === 'indexedDB') {
    deleteMirroredPayload(payloadId(workspaceId, draftKey))
    return true
  }
  const prefix = localDraftPayloadPrefix(workspaceId)
  localPayloadRevision++
  return prefix !== null && safeLocalStorage.remove(`${prefix}${draftKey}`).ok
}

/**
 * Deletes multiple draft payloads from localStorage.
 */
export function deletePayloads(workspaceId: string, draftKeys: string[]): void {
  for (const draftKey of draftKeys) {
    deletePayload(workspaceId, draftKey)
  }
}

export function getPayloadKeys(workspaceId: string): string[] {
  if (!isStorageReadable()) return []
  const storage = draftPayloadStorage()
  if (storage === 'pending') return []
  if (storage === 'indexedDB') {
    const idPrefix = `${workspaceId}:`
    return mirroredPayloadIds(idPrefix).map((id) => id.slice(idPrefix.length))
  }

  const prefix = localDraftPayloadPrefix(workspaceId)
  if (prefix === null) return []
  return safeLocalStorage
    .keys()
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
}

export interface LocalStorageUsage {
  storageTotalBytes: number
  storageDraftBytes: number
  storageKeyCount: number
  largestOtherStorageKey: string | null
  largestOtherStorageKeyBytes: number
}

/** Returns aggregate usage with draft bytes, or null when storage is unreadable. */
export function measureLocalStorage(): LocalStorageUsage | null {
  const draftPrefixes = [
    StorageKeys.prefixes.draftIndex,
    StorageKeys.prefixes.draftOwner,
    StorageKeys.prefixes.draftPayload,
    StorageKeys.prefixes.draftIndexV3,
    StorageKeys.prefixes.draftPayloadRescue,
  ]
  const usage: LocalStorageUsage = {
    storageTotalBytes: 0,
    storageDraftBytes: 0,
    storageKeyCount: 0,
    largestOtherStorageKey: null,
    largestOtherStorageKeyBytes: 0,
  }

  try {
    const store = safeLocalStorage.asStorage()
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i)
      if (key === null) return null
      const bytes = (key.length + (store.getItem(key)?.length ?? 0)) * 2
      usage.storageTotalBytes += bytes
      usage.storageKeyCount++
      if (draftPrefixes.some((prefix) => key.startsWith(prefix))) {
        usage.storageDraftBytes += bytes
      } else if (bytes > usage.largestOtherStorageKeyBytes) {
        usage.largestOtherStorageKeyBytes = bytes
        usage.largestOtherStorageKey = key.split(':')[0].slice(0, 64)
      }
    }
  } catch {
    return null
  }

  return usage
}

/**
 * Deletes orphan payloads that are not in the index.
 */
export function deleteOrphanPayloads(
  workspaceId: string,
  indexKeys: Set<string>,
  { preserveValid = false } = {},
): number {
  const payloadKeys = getPayloadKeys(workspaceId)
  let deleted = 0

  for (const key of payloadKeys) {
    // A valid unindexed payload may be between the two writes of a new
    // draft. A cold reader cannot prove it was abandoned.
    if (indexKeys.has(key)) continue
    if (preserveValid) {
      const raw = readPayloadRaw(workspaceId, key)
      if (!raw || decodeDraftPayload(raw)) continue
    }
    const latest = readIndexSnapshot(workspaceId)
    if (latest === null || (latest && Object.hasOwn(latest.entries, key)))
      continue
    if (deletePayload(workspaceId, key)) {
      deleted++
    }
  }

  return deleted
}

function findAndMigratePointer<T extends { workspaceId: string }>(
  newKey: string,
  prefix: string,
  targetWorkspaceId: string,
  isValid: (value: unknown) => value is T,
  previousKey: string | null,
): T | null {
  const candidateKeys = previousKey ? [previousKey] : []
  for (const storageKey of safeSessionStorage.keys()) {
    if (storageKey.startsWith(prefix) && storageKey !== previousKey) {
      candidateKeys.push(storageKey)
    }
  }

  for (const storageKey of candidateKeys) {
    if (storageKey === newKey) continue
    const pointer = readSessionValue(storageKey, isValid)
    if (pointer?.workspaceId !== targetWorkspaceId) continue
    if (!isStorageAvailable()) return pointer
    if (safeSessionStorage.setItem(newKey, JSON.stringify(pointer)) !== 'ok')
      return null
    safeSessionStorage.removeItem(storageKey)
    return pointer
  }
  return null
}

function readSessionPointer<T extends { workspaceId: string }>(
  key: string,
  prefix: string,
  targetWorkspaceId: string | undefined,
  isValid: (value: unknown) => value is T,
  previousKey: string | null,
): T | null {
  try {
    const json = safeSessionStorage.getItem(key)
    if (json) {
      const pointer: unknown = JSON.parse(json)
      if (!isValid(pointer)) {
        if (isStorageAvailable()) safeSessionStorage.removeItem(key)
      } else if (
        targetWorkspaceId &&
        pointer.workspaceId !== targetWorkspaceId
      ) {
        if (isStorageAvailable()) safeSessionStorage.removeItem(key)
      } else {
        return pointer
      }
    }

    if (targetWorkspaceId) {
      return findAndMigratePointer(
        key,
        prefix,
        targetWorkspaceId,
        isValid,
        previousKey,
      )
    }

    return null
  } catch {
    return null
  }
}

function writeSessionPointer<T extends { workspaceId: string }>(
  key: string,
  prefix: string,
  pointer: T,
  isValid: (value: unknown) => value is T,
): void {
  if (!isStorageAvailable()) return

  const saved =
    safeSessionStorage.setItem(key, JSON.stringify(pointer)) === 'ok'
  removeSessionPointers(
    prefix,
    pointer.workspaceId,
    isValid,
    saved ? key : null,
  )
}

function removeSessionPointers(
  prefix: string,
  workspaceId: string,
  isValid: (value: unknown) => value is { workspaceId: string },
  keepKey: string | null,
): void {
  const staleKeys: string[] = []
  for (const storageKey of safeSessionStorage.keys()) {
    if (!storageKey.startsWith(prefix) || storageKey === keepKey) continue
    if (readSessionValue(storageKey, isValid)?.workspaceId === workspaceId) {
      staleKeys.push(storageKey)
    }
  }
  for (const storageKey of staleKeys) safeSessionStorage.removeItem(storageKey)
}

function readSessionValue<T>(
  key: string,
  isValid: (value: unknown) => value is T,
): T | null {
  const json = safeSessionStorage.getItem(key)
  if (!json) return null
  try {
    const value: unknown = JSON.parse(json)
    return isValid(value) ? value : null
  } catch {
    return null
  }
}

/**
 * Reads the active path pointer from sessionStorage.
 * Falls back to workspace-based search when clientId changes after reload,
 * then to localStorage when sessionStorage is empty (browser restart).
 */
export function readActivePath(
  clientId: string | null,
  targetWorkspaceId?: string,
  previousClientId: string | null = null,
): ActivePathPointer | null {
  if (!isStorageReadable()) return null
  return (
    (clientId
      ? readSessionPointer<ActivePathPointer>(
          StorageKeys.activePath(clientId),
          StorageKeys.prefixes.activePath,
          targetWorkspaceId,
          isValidActivePathPointer,
          previousClientId ? StorageKeys.activePath(previousClientId) : null,
        )
      : null) ??
    (targetWorkspaceId
      ? readLocalPointer<ActivePathPointer>(
          StorageKeys.lastActivePath(targetWorkspaceId),
          isValidActivePathPointer,
        )
      : null)
  )
}

/**
 * Writes the active path pointer to both sessionStorage (tab-scoped)
 * and localStorage (survives browser restart).
 */
export function writeActivePath(
  clientId: string,
  pointer: ActivePathPointer,
): void {
  const json = JSON.stringify(pointer)
  writeSessionPointer(
    StorageKeys.activePath(clientId),
    StorageKeys.prefixes.activePath,
    pointer,
    isValidActivePathPointer,
  )
  writeStorage(
    safeLocalStorage,
    StorageKeys.lastActivePath(pointer.workspaceId),
    json,
  )
}

/** Inverse of {@link writeActivePath}: drops both pointers it writes. */
export function clearActivePath(clientId: string, workspaceId: string): void {
  if (!isStorageAvailable()) return
  safeSessionStorage.removeItem(StorageKeys.activePath(clientId))
  safeLocalStorage.removeItem(StorageKeys.lastActivePath(workspaceId))
  removeSessionPointers(
    StorageKeys.prefixes.activePath,
    workspaceId,
    isValidActivePathPointer,
    null,
  )
}

/** Reads the durable open-path pointer used for browser-restart recovery. */
export function readPersistentOpenPaths(
  workspaceId: string,
): OpenPathsPointer | null {
  if (!isStorageReadable()) return null
  const pointer = readLocalPointer<OpenPathsPointer>(
    StorageKeys.lastOpenPaths(workspaceId),
    isValidOpenPathsPointer,
  )
  return pointer?.workspaceId === workspaceId ? pointer : null
}

/**
 * Reads the open paths pointer from sessionStorage.
 * Falls back to workspace-based search when clientId changes after reload,
 * then to localStorage when sessionStorage is empty (browser restart).
 */
export function readOpenPaths(
  clientId: string | null,
  targetWorkspaceId?: string,
  previousClientId: string | null = null,
): OpenPathsPointer | null {
  if (!isStorageReadable()) return null
  return (
    (clientId
      ? readSessionPointer<OpenPathsPointer>(
          StorageKeys.openPaths(clientId),
          StorageKeys.prefixes.openPaths,
          targetWorkspaceId,
          isValidOpenPathsPointer,
          previousClientId ? StorageKeys.openPaths(previousClientId) : null,
        )
      : null) ??
    (targetWorkspaceId ? readPersistentOpenPaths(targetWorkspaceId) : null)
  )
}

/**
 * Writes the open paths pointer to both sessionStorage (tab-scoped)
 * and localStorage (survives browser restart).
 */
export function writeOpenPaths(
  clientId: string,
  pointer: OpenPathsPointer,
): void {
  const json = JSON.stringify(pointer)
  writeSessionPointer(
    StorageKeys.openPaths(clientId),
    StorageKeys.prefixes.openPaths,
    pointer,
    isValidOpenPathsPointer,
  )
  writeStorage(
    safeLocalStorage,
    StorageKeys.lastOpenPaths(pointer.workspaceId),
    json,
  )
}

function hasWorkspaceId(obj: Record<string, unknown>): boolean {
  return typeof obj.workspaceId === 'string'
}

function isValidActivePathPointer(value: unknown): value is ActivePathPointer {
  if (typeof value !== 'object' || value === null) return false
  const obj = value as Record<string, unknown>
  return hasWorkspaceId(obj) && typeof obj.path === 'string'
}

function isValidDraftKeys(value: unknown): value is Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  return Object.values(value).every((entry) => typeof entry === 'string')
}

function isValidOpenPathsPointer(value: unknown): value is OpenPathsPointer {
  if (typeof value !== 'object' || value === null) return false
  const obj = value as Record<string, unknown>
  return (
    hasWorkspaceId(obj) &&
    Array.isArray(obj.paths) &&
    typeof obj.activeIndex === 'number' &&
    (obj.draftKeys === undefined || isValidDraftKeys(obj.draftKeys))
  )
}

function readLocalPointer<T>(
  key: string,
  validate: (value: unknown) => value is T,
): T | null {
  try {
    const json = safeLocalStorage.getItem(key)
    if (!json) return null
    const parsed = JSON.parse(json)
    return validate(parsed) ? parsed : null
  } catch {
    return null
  }
}

function writeStorage(storage: SafeStorage, key: string, value: string): void {
  if (!isStorageAvailable()) return

  storage.setItem(key, value)
}

const legacyLocalRestoreKeys = [
  'Comfy.Workflow.Drafts',
  'Comfy.Workflow.DraftOrder',
  'Comfy.OpenWorkflowsPaths',
  'Comfy.ActiveWorkflowIndex',
  'Comfy.PreviousWorkflow',
  'workflow',
]

const legacyAgentKeys = [
  'Comfy.Agent.ThreadId',
  'Comfy.Agent.WorkflowTabBindings',
  'Comfy.Agent.WorkflowTabBindings.v2',
  'Comfy.Agent.ChatTitles',
  'Comfy.Agent.DeletedThreads',
  'Comfy.AgentPanel.onboarded',
  'Comfy.Agent.RunModePreference',
  'Comfy.Agent.RunMode',
  'Comfy.Agent.RunCreditLimit',
  'Comfy.AgentPanel.discovered',
  'Comfy.AgentPanel.runNoticeDismissed',
  'Comfy.AgentPanel.freeUseNoticeDismissed',
  'Comfy.Agent.CrdtDevPanel.note',
]

const sessionRestorePrefixes = [
  StorageKeys.prefixes.activePath,
  StorageKeys.prefixes.openPaths,
  'Comfy.PreviousWorkflow:',
  'Comfy.OpenWorkflowsPaths:',
  'Comfy.ActiveWorkflowIndex:',
  'workflow:',
]

const sessionRestoreKeys = [
  'Comfy.PreviousWorkflow',
  'Comfy.OpenWorkflowsPaths',
  'Comfy.ActiveWorkflowIndex',
]

function removeStorageKeys(
  storage: SafeStorage,
  keys: string[],
  prefixes: string[] = [],
): boolean {
  try {
    const backend = storage.asStorage()
    const storedKeys = Array.from({ length: backend.length }, (_, i) =>
      backend.key(i),
    )
    let removed = true
    for (const key of storedKeys) {
      if (key === null) return false
      if (
        (keys.includes(key) ||
          prefixes.some((prefix) => key.startsWith(prefix))) &&
        !storage.remove(key).ok
      )
        removed = false
    }
    return removed
  } catch {
    return false
  }
}

export function clearLegacyAgentStorage(): void {
  removeStorageKeys(safeLocalStorage, legacyAgentKeys)
}

function moveLegacyAgentValue(legacyKey: string, scopedKey: string): void {
  const legacy = safeLocalStorage.getItem(legacyKey)
  if (legacy === null) return
  if (
    safeLocalStorage.getItem(scopedKey) === null &&
    safeLocalStorage.setItem(scopedKey, legacy) !== 'ok'
  )
    return
  safeLocalStorage.removeItem(legacyKey)
}

/** The onboarding key kept per user and workspace before agent storage was account scoped. */
export function legacyUserScopedOnboardedKey(
  userId: string,
  workspaceId: string,
): string {
  return `Comfy.AgentPanel.onboarded.${userId}.${workspaceId}`
}

/** Moves agent flags kept per user and workspace before agent storage was account scoped into the given scope. */
export function adoptUserScopedAgentFlags(
  userId: string,
  workspaceId: string,
  scope: string,
): void {
  moveLegacyAgentValue(
    legacyUserScopedOnboardedKey(userId, workspaceId),
    StorageKeys.agentOnboarded(scope),
  )
  moveLegacyAgentValue(
    `Comfy.AgentPanel.freeUseNoticeDismissed.${userId}`,
    StorageKeys.agentFreeUseNoticeDismissed(scope),
  )
}

export function clearWorkflowRestoreState(): void {
  removeStorageKeys(safeLocalStorage, legacyLocalRestoreKeys)
  removeStorageKeys(
    safeSessionStorage,
    sessionRestoreKeys,
    sessionRestorePrefixes,
  )
}

export function prepareWorkflowWorkspaceTransition(): WorkflowStorageFence {
  runPendingWorkflowPersistence('flush')
  const fence = acquireWorkflowStorageFence('workspace')
  clearWorkflowRestoreState()

  return fence
}

export function prepareWorkflowLogoutTransition(): WorkflowStorageFence {
  allowNextSignOutDraftCleanup()
  const fence = acquireWorkflowStorageFence('identity')
  runPendingWorkflowPersistence('cancel')
  return fence
}

export function fenceWorkflowStorageForAuthState(): WorkflowStorageAuthFence {
  if (authStateFence) return authStateFence.owner
  authStateFence = {
    fence: acquireWorkflowStorageFence('identity'),
    owner: { [workflowStorageAuthFenceToken]: true },
  }
  runPendingWorkflowPersistence('cancel')
  return authStateFence.owner
}

export function releaseWorkflowStorageAuthFence(
  owner?: WorkflowStorageAuthFence,
): void {
  if (!authStateFence) return
  if (owner && owner !== authStateFence.owner) return
  const fence = authStateFence
  authStateFence = undefined
  fence.fence.release()
}

export function abortWorkflowStorageAuthFence(
  owner: WorkflowStorageAuthFence,
): boolean {
  if (!authStateFence || owner !== authStateFence.owner) return false
  const fence = authStateFence
  authStateFence = undefined
  return fence.fence.releaseAndResumePersistence()
}

function acquireWorkflowStorageFence(
  policy: WorkflowStorageFencePolicy,
): WorkflowStorageFence {
  const transition = Symbol(policy)
  const resumeAvailability =
    workflowStorageState.status === 'ready'
      ? workflowStorageState.availability
      : workflowStorageState.resumeAvailability
  const transitions =
    workflowStorageState.status === 'ready'
      ? new Map<symbol, WorkflowStorageFencePolicy>()
      : new Map(workflowStorageState.transitions)
  transitions.set(transition, policy)
  workflowStorageState = {
    status: 'transitioning',
    resumeAvailability,
    transitions,
  }
  const settle = (resumeAfterAbort: boolean): boolean => {
    const resumed = removeWorkflowStorageTransition(transition)
    if (resumed && resumeAfterAbort) {
      runPendingWorkflowPersistence('resumeAfterAbort')
    }
    return resumed
  }
  return {
    release: () => {
      settle(false)
    },
    releaseAndResumePersistence: () => settle(true),
  }
}

function removeWorkflowStorageTransition(transition: symbol): boolean {
  if (
    workflowStorageState.status !== 'transitioning' ||
    !workflowStorageState.transitions.has(transition)
  )
    return false

  const transitions = new Map(workflowStorageState.transitions)
  transitions.delete(transition)
  if (transitions.size > 0) {
    workflowStorageState = { ...workflowStorageState, transitions }
    return false
  }

  workflowStorageState = {
    status: 'ready',
    availability: workflowStorageState.resumeAvailability,
  }
  return true
}

export function isIdentityTransition(): boolean {
  return (
    workflowStorageState.status === 'transitioning' &&
    [...workflowStorageState.transitions.values()].includes('identity')
  )
}

function isV1DraftKey(key: string): boolean {
  return (
    key === 'Comfy.Workflow.Drafts' ||
    key === 'Comfy.Workflow.DraftOrder' ||
    key.startsWith('Comfy.Workflow.Drafts:') ||
    key.startsWith('Comfy.Workflow.DraftOrder:')
  )
}

/** Removes V1 draft keys, which no code path reads since V2 drafts replaced them. */
export function clearV1DraftStorage(): void {
  for (const key of safeLocalStorage.keys()) {
    if (isV1DraftKey(key)) safeLocalStorage.removeItem(key)
  }
}

/** Removes V1 and pre-account-scope draft keys, which cloud never reads. */
export function clearUnscopedDraftStorage(): void {
  const { draftIndex, draftPayload, draftIndexV3, draftPayloadRescue } =
    StorageKeys.prefixes
  const scopedSegments = [
    [draftIndex, 2],
    [StorageKeys.prefixes.draftOwner, 3],
    [draftPayload, 3],
    [draftIndexV3, 2],
    [draftPayloadRescue, 3],
  ] as const
  for (const key of safeLocalStorage.keys()) {
    const unscoped =
      isV1DraftKey(key) ||
      scopedSegments.some(
        ([prefix, segments]) =>
          key.startsWith(prefix) &&
          key.slice(prefix.length).split(':').length < segments,
      )
    if (unscoped) safeLocalStorage.removeItem(key)
  }
  deleteMirroredPayloads((id) => id.split(':').length < 3)
}

/** Removes agent keys from before Cloud scoped them to the account, which nothing reads. */
export function clearUnscopedAgentStorage(): void {
  const prefixes = [
    StorageKeys.prefixes.agentThread,
    StorageKeys.prefixes.agentWorkflowTabBindings,
    StorageKeys.prefixes.agentChatTitles,
    StorageKeys.prefixes.agentDeletedThreads,
    StorageKeys.prefixes.agentComposerDraft,
    StorageKeys.prefixes.agentPendingSendDraft,
    StorageKeys.prefixes.agentOnboarded,
    StorageKeys.prefixes.agentRunModePreference,
    StorageKeys.prefixes.agentPanelDiscovered,
    StorageKeys.prefixes.agentRunNoticeDismissed,
    StorageKeys.prefixes.agentFreeUseNoticeDismissed,
    StorageKeys.prefixes.agentCrdtNote,
  ]
  for (const key of safeLocalStorage.keys()) {
    const prefix = prefixes.find((candidate) => key.startsWith(candidate))
    if (prefix && !key.slice(prefix.length).includes(':'))
      safeLocalStorage.removeItem(key)
  }
}

let signOutDraftCleanup: Promise<boolean> | undefined

/** Lets the next sign-out clear drafts again instead of joining the last one. */
export function allowNextSignOutDraftCleanup(): void {
  signOutDraftCleanup = undefined
}

function clearDraftsOncePerSignOut(): Promise<boolean> {
  if (signOutDraftCleanup) return signOutDraftCleanup
  const cleanup = clearDrafts().then((cleared) => {
    if (!cleared && signOutDraftCleanup === cleanup)
      allowNextSignOutDraftCleanup()
    return cleared
  })
  signOutDraftCleanup = cleanup
  return cleanup
}

function clearDrafts(): Promise<boolean> {
  const indexesCleared = removeStorageKeys(
    safeLocalStorage,
    [],
    [
      StorageKeys.prefixes.draftIndex,
      StorageKeys.prefixes.draftOwner,
      StorageKeys.prefixes.draftIndexV3,
    ],
  )
  return clearMirroredPayloads().then(
    (payloadsCleared) => indexesCleared && payloadsCleared,
  )
}

export function clearAllWorkflowStorage(
  clearStoredDrafts: () => Promise<boolean> = clearDrafts,
): Promise<boolean> {
  const localPrefixes = [
    StorageKeys.prefixes.lastActivePath,
    StorageKeys.prefixes.lastOpenPaths,
    'Comfy.Workflow.Drafts:',
    'Comfy.Workflow.DraftOrder:',
  ]

  const localCleared = removeStorageKeys(
    safeLocalStorage,
    legacyLocalRestoreKeys,
    localPrefixes,
  )
  const sessionCleared = removeStorageKeys(
    safeSessionStorage,
    sessionRestoreKeys,
    sessionRestorePrefixes,
  )
  return clearStoredDrafts().then(
    (draftsCleared) => localCleared && sessionCleared && draftsCleared,
  )
}

export function clearAllWorkspaceStorage(): Promise<boolean> {
  const cleared = clearAllWorkflowStorage(clearDraftsOncePerSignOut)
  clearLegacyAgentStorage()
  removeStorageKeys(safeSessionStorage, [KEPT_BUILD_KEY])
  removeStorageKeys(
    safeLocalStorage,
    [],
    [
      StorageKeys.prefixes.agentThread,
      StorageKeys.prefixes.agentWorkflowTabBindings,
      StorageKeys.prefixes.agentChatTitles,
      StorageKeys.prefixes.agentDeletedThreads,
      StorageKeys.prefixes.agentComposerDraft,
      StorageKeys.prefixes.agentPendingSendDraft,
      StorageKeys.prefixes.agentSkillDrafts,
    ],
  )
  return cleared
}
