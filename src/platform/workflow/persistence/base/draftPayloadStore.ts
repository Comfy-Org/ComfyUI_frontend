import { isEqual } from 'es-toolkit/compat'

import { reportError } from '@comfyorg/telemetry/reportError'

import type { StorageWriteOutcome } from '@/base/storage/safeStorage'
import { safeLocalStorage } from '@/base/storage/safeStorage'

import { resolveDraftKey } from './draftCacheV2'
import type { DraftEntryMeta, DraftIndexV2, DraftPayloadV2 } from './draftTypes'
import { isDraftIndexV2 } from './draftTypes'
import { StorageKeys } from './storageKeys'

export type DraftPayloadStorage = 'pending' | 'indexedDB' | 'localStorage'

type DraftPayloadDecision = (
  stored: DraftPayloadV2 | undefined
) => DraftPayloadV2 | null | undefined

export interface DraftPayloadBackend {
  loadAll(): Promise<Map<string, DraftPayloadV2>>
  /**
   * Atomically replaces the stored record with what `decide` returns: a
   * payload to store, null to delete, undefined to keep. Resolves to the
   * record stored afterwards.
   */
  update(
    id: string,
    decide: DraftPayloadDecision,
    epoch?: string | null
  ): Promise<DraftPayloadV2 | undefined>
  clear(): Promise<void>
  close(): void
}

type DraftPayloadMessage = { epoch?: string | null } & (
  | {
      type: 'put'
      id: string
      payload: DraftPayloadV2
      writer?: string
      durable?: boolean
    }
  | { type: 'settled'; id: string; updatedAt: number; writer: string }
  | { type: 'delete'; id: string; updatedAt: number }
  | { type: 'evict'; id: string; payload: DraftPayloadV2 }
  | { type: 'clear' }
)

const DB_NAME = 'comfy-workflow-drafts'
const DB_STORE = 'payloads'
const CHANNEL_NAME = 'comfy-workflow-drafts'
const MIGRATION_LOCK = 'comfy-workflow-drafts-migration'
const OPEN_TIMEOUT_MS = 5_000
const ORPHAN_GRACE_MS = 60 * 60 * 1000
const CLEAR_EPOCH_KEY = 'Comfy.Workflow.DraftEpoch'

/** Mirrored payload cap (UTF-16 estimate); past it a write fails as quota. */
export const DRAFT_PAYLOAD_BUDGET_BYTES = 64 * 1024 * 1024

type DraftPayloadState =
  | { storage: 'pending' | 'localStorage' }
  | { storage: 'indexedDB'; backend: DraftPayloadBackend }

let state: DraftPayloadState = { storage: initialStorage() }
let hydration: Promise<void> | null = null
let channel: BroadcastChannel | null = null
let reportedPersistFailure = false
let reportedLocalStorageFailure = false
let epoch = safeLocalStorage.getItem(CLEAR_EPOCH_KEY)
let writerId = createWriterId()
let rescueGeneration = 0
const mirror = new Map<string, DraftPayloadV2>()
const unconfirmed = new Map<string, DraftPayloadV2>()
const remoteUnconfirmed = new Map<
  string,
  { payload: DraftPayloadV2; writer?: string }
>()
const pendingWrites = new Map<string, DraftPayloadV2>()
const deletedUpTo = new Map<string, number>()
const ownRescues = new Map<string, { key: string; payload: DraftPayloadV2 }>()
const retainedLegacyCopies = new Map<string, LegacyMove[]>()
const bufferedMessages: DraftPayloadMessage[] = []
let totalBytes = 0

function initialStorage(): 'pending' | 'localStorage' {
  return typeof indexedDB === 'undefined' ? 'localStorage' : 'pending'
}

function createWriterId(): string {
  return Math.random().toString(36).slice(2, 10)
}

export function draftPayloadStorage(): DraftPayloadStorage {
  return state.storage
}

export function isDraftPayloadStoreReady(): boolean {
  return state.storage !== 'pending'
}

export function draftIndexKey(workspaceId: string): string {
  return state.storage === 'indexedDB'
    ? StorageKeys.draftIndexV3(workspaceId)
    : StorageKeys.draftIndex(workspaceId)
}

function estimateBytes(payload: DraftPayloadV2 | undefined): number {
  return payload ? (payload.data.length + 160) * 2 : 0
}

function setMirror(id: string, payload: DraftPayloadV2): void {
  totalBytes += estimateBytes(payload) - estimateBytes(mirror.get(id))
  mirror.set(id, payload)
}

function dropMirror(id: string): void {
  totalBytes -= estimateBytes(mirror.get(id))
  mirror.delete(id)
}

function clearMirror(): void {
  unconfirmed.clear()
  remoteUnconfirmed.clear()
  pendingWrites.clear()
  deletedUpTo.clear()
  retainedLegacyCopies.clear()
  mirror.clear()
  totalBytes = 0
}

function synchronizeEpoch(): boolean {
  const current = safeLocalStorage.read(CLEAR_EPOCH_KEY)
  if (!current.ok) {
    reportLocalStorageFailure(current.error)
    return false
  }
  if (current.value !== epoch) {
    epoch = current.value
    clearMirror()
    ownRescues.clear()
    bufferedMessages.length = 0
  }
  return true
}

function payloadEpoch(payload: DraftPayloadV2): string | null {
  return typeof payload.persistenceEpoch === 'string'
    ? payload.persistenceEpoch
    : null
}

function isCurrentPayload(payload: DraftPayloadV2): boolean {
  return synchronizeEpoch() && payloadEpoch(payload) === epoch
}

export function localDraftPayloadPrefix(
  workspaceId: string,
  payload?: DraftPayloadV2
): string | null {
  if (!synchronizeEpoch() || (payload && payloadEpoch(payload) !== epoch))
    return null
  return `${StorageKeys.prefixes.draftPayload}${epoch === null ? '' : `${epoch}|`}${workspaceId}:`
}

export function encodeDraftPayload(payload: DraftPayloadV2): string | null {
  if (!synchronizeEpoch()) return null
  if (payload.persistenceEpoch !== undefined && payloadEpoch(payload) !== epoch)
    return null
  payload.persistenceEpoch = epoch
  return JSON.stringify({ ...payload, persistenceEpoch: epoch ?? undefined })
}

function parsePayload(raw: string): DraftPayloadV2 | null {
  try {
    const payload: unknown = JSON.parse(raw)
    return isPayload(payload) ? payload : null
  } catch {
    return null
  }
}

export function decodeDraftPayload(raw: string): DraftPayloadV2 | null {
  const payload = parsePayload(raw)
  if (!payload || !isCurrentPayload(payload)) return null
  payload.persistenceEpoch = epoch
  return payload
}

function isSameVersion(a: DraftPayloadV2, b: DraftPayloadV2): boolean {
  return a.updatedAt === b.updatedAt && a.data === b.data
}

function isSamePayload(a: DraftPayloadV2, b: DraftPayloadV2): boolean {
  return isEqual(
    { ...a, persistenceEpoch: payloadEpoch(a) },
    { ...b, persistenceEpoch: payloadEpoch(b) }
  )
}

function applyEviction(id: string, payload: DraftPayloadV2): boolean {
  const current = mirror.get(id)
  if (
    !current ||
    !isSamePayload(current, payload) ||
    unconfirmed.has(id) ||
    remoteUnconfirmed.has(id) ||
    retainedLegacyCopies.has(id) ||
    ownRescues.has(id)
  )
    return false
  dropMirror(id)
  return true
}

export async function reclaimMirroredPayload(
  id: string,
  payload: DraftPayloadV2,
  canReclaim: () => boolean
): Promise<boolean> {
  if (state.storage !== 'indexedDB' || !isCurrentPayload(payload)) return false
  const operationEpoch = epoch
  const decision = { deleted: false }
  try {
    await state.backend.update(
      id,
      (stored) => {
        if (
          !stored ||
          stored.protectedFromEviction ||
          !isSamePayload(stored, payload) ||
          unconfirmed.has(id) ||
          remoteUnconfirmed.has(id) ||
          retainedLegacyCopies.has(id) ||
          ownRescues.has(id) ||
          !canReclaim()
        )
          return undefined
        decision.deleted = true
        return null
      },
      operationEpoch
    )
  } catch (error) {
    reportPersistFailure(error)
    return false
  }
  if (!decision.deleted || !isCurrentPayload(payload)) return false
  const reclaimed = applyEviction(id, payload)
  post({ type: 'evict', id, payload, epoch: operationEpoch })
  return reclaimed
}

function dropRemoteCoveredBy(id: string, stored: DraftPayloadV2): void {
  const current = remoteUnconfirmed.get(id)?.payload
  if (
    current &&
    (current.updatedAt < stored.updatedAt || isSameVersion(current, stored))
  )
    remoteUnconfirmed.delete(id)
}

function isNewerOrSame(
  payload: DraftPayloadV2,
  than: DraftPayloadV2 | undefined
): boolean {
  return !than || payload.updatedAt >= than.updatedAt
}

function acceptPayload(id: string, payload: DraftPayloadV2): boolean {
  if (!isCurrentPayload(payload)) return false
  payload.persistenceEpoch = epoch
  if (payload.updatedAt <= (deletedUpTo.get(id) ?? -Infinity)) return false
  if (!isNewerOrSame(payload, mirror.get(id))) return false
  setMirror(id, payload)
  return true
}

function acceptDelete(id: string, updatedAt: number): void {
  deletedUpTo.set(id, Math.max(updatedAt, deletedUpTo.get(id) ?? -Infinity))
  const pending = remoteUnconfirmed.get(id)
  if (pending && pending.payload.updatedAt <= updatedAt)
    remoteUnconfirmed.delete(id)
  const current = mirror.get(id)
  if (current && current.updatedAt <= updatedAt) dropMirror(id)
  const copies = retainedLegacyCopies.get(id)
  if (copies) {
    removeCopiesUpTo(copies, updatedAt)
    const remaining = copies.filter(
      (copy) => copy.payload.updatedAt > updatedAt
    )
    if (remaining.length) retainedLegacyCopies.set(id, remaining)
    else retainedLegacyCopies.delete(id)
  }
}

const keepNewest =
  (payload: DraftPayloadV2): DraftPayloadDecision =>
  (stored) =>
    isNewerOrSame(payload, stored) ? payload : undefined

const deleteUpTo =
  (updatedAt: number): DraftPayloadDecision =>
  (stored) =>
    stored && stored.updatedAt <= updatedAt ? null : undefined

export function mirroredPayloadBytes(): number {
  return totalBytes
}

export function readMirroredPayload(id: string): DraftPayloadV2 | null {
  if (!synchronizeEpoch()) return null
  return mirror.get(id) ?? null
}

export function mirroredPayloadIds(prefix: string): string[] {
  if (!synchronizeEpoch()) return []
  return [...mirror.keys()].filter((id) => id.startsWith(prefix))
}

function toReportable(error: unknown, fallback: string): unknown {
  return error ?? new Error(fallback)
}

function reportPersistFailure(error: unknown): void {
  if (reportedPersistFailure) return
  reportedPersistFailure = true
  reportError(
    toReportable(error, 'IndexedDB draft write failed without an error'),
    {
      surface: 'graph',
      errorType: 'workflow_draft_indexeddb_write_failed',
      level: 'warning',
      tags: { store: 'workflowDraftStoreV2' }
    }
  )
}

function reportLocalStorageFailure(error: unknown): void {
  if (reportedLocalStorageFailure) return
  reportedLocalStorageFailure = true
  reportError(
    toReportable(error, 'localStorage draft write failed without an error'),
    {
      surface: 'graph',
      errorType: 'workflow_draft_localstorage_write_failed',
      level: 'warning',
      tags: { store: 'workflowDraftStoreV2' }
    }
  )
}

function isPayload(value: unknown): value is DraftPayloadV2 {
  if (typeof value !== 'object' || value === null) return false
  const obj = value as Record<string, unknown>
  return typeof obj.data === 'string' && typeof obj.updatedAt === 'number'
}

function parseStored<T>(
  key: string,
  isValid: (value: unknown) => value is T
): T | null {
  const json = safeLocalStorage.getItem(key)
  if (!json) return null
  try {
    const value: unknown = JSON.parse(json)
    return isValid(value) ? value : null
  } catch {
    return null
  }
}

function parseIndex(raw: string): DraftIndexV2 | null {
  try {
    const value: unknown = JSON.parse(raw)
    return isDraftIndexV2(value) ? value : null
  } catch {
    return null
  }
}

function rescueKey(id: string, updatedAt: number): string {
  return `${StorageKeys.prefixes.draftPayloadRescue}${writerId}.${updatedAt}.${++rescueGeneration}|${id}`
}

function rescueIdentityOf(
  key: string
): { id: string; writer: string; generation: number } | null {
  const rest = key.slice(StorageKeys.prefixes.draftPayloadRescue.length)
  const separator = rest.indexOf('|')
  if (separator === -1) return null
  const [writer, , generation = '0'] = rest.slice(0, separator).split('.')
  return {
    id: rest.slice(separator + 1),
    writer,
    generation: Number(generation)
  }
}

function writeRescueCopy(id: string, payload: DraftPayloadV2): boolean {
  if (!synchronizeEpoch()) return false
  if (payloadEpoch(payload) !== epoch) return true
  const previous = ownRescues.get(id)
  if (
    previous &&
    safeLocalStorage.getItem(previous.key) !== null &&
    (previous.payload.updatedAt > payload.updatedAt ||
      isSameVersion(previous.payload, payload))
  )
    return true
  const key = rescueKey(id, payload.updatedAt)
  const raw = encodeDraftPayload(payload)
  if (raw === null) return false
  if (
    safeLocalStorage.write(key, raw).result !== 'ok' ||
    safeLocalStorage.backend !== 'localStorage'
  )
    return false
  if (!synchronizeEpoch()) return false
  if (payloadEpoch(payload) !== epoch) {
    safeLocalStorage.removeItem(key)
    return true
  }
  if (previous) safeLocalStorage.removeItem(previous.key)
  ownRescues.set(id, { key, payload })
  return true
}

function removeOwnRescues(
  id: string,
  isStale: (payload: DraftPayloadV2) => boolean
) {
  const copy = ownRescues.get(id)
  if (!copy || !isStale(copy.payload)) return
  safeLocalStorage.removeItem(copy.key)
  ownRescues.delete(id)
}

function removeOwnRescueUpTo(id: string, updatedAt: number): void {
  removeOwnRescues(id, (version) => version.updatedAt <= updatedAt)
}

function settle(id: string, payload: DraftPayloadV2): void {
  unconfirmed.delete(id)
  post({ type: 'settled', id, updatedAt: payload.updatedAt, writer: writerId })
}

function persist(id: string, payload: DraftPayloadV2): void {
  if (state.storage !== 'indexedDB' || !isCurrentPayload(payload)) return
  const target = state.backend
  unconfirmed.set(id, payload)
  void target.update(id, keepNewest(payload), payloadEpoch(payload)).then(
    (stored) => {
      if (!isCurrentPayload(payload)) return
      if (stored) {
        stored.persistenceEpoch = payloadEpoch(payload)
        acceptPayload(id, stored)
        dropRemoteCoveredBy(id, stored)
      }
      if (unconfirmed.get(id) !== payload) return
      settle(id, payload)
      if (stored)
        removeOwnRescues(
          id,
          (version) =>
            version.updatedAt < stored.updatedAt ||
            isSameVersion(version, stored)
        )
    },
    (error: unknown) => {
      if (!isCurrentPayload(payload)) return
      reportPersistFailure(error)
      if (unconfirmed.get(id) !== payload) return
      if (writeRescueCopy(id, payload)) settle(id, payload)
    }
  )
}

/**
 * Synchronously copies writes IndexedDB has not committed into localStorage
 * (page unload cannot wait for IndexedDB). False when a copy did not fit.
 */
export function secureUnconfirmedPayloads(): boolean {
  if (!synchronizeEpoch()) return false
  let secured = true
  const newest = new Map(
    [...remoteUnconfirmed].map(([id, obligation]) => [id, obligation.payload])
  )
  for (const [id, payload] of unconfirmed) {
    const remote = newest.get(id)
    if (
      !remote ||
      payload.updatedAt > remote.updatedAt ||
      (payload.updatedAt === remote.updatedAt &&
        mirror.get(id)?.data === payload.data)
    )
      newest.set(id, payload)
  }
  for (const [id, payload] of newest) {
    if (!writeRescueCopy(id, payload)) secured = false
  }
  return secured
}

function post(message: DraftPayloadMessage): void {
  const messageEpoch =
    message.type === 'put'
      ? payloadEpoch(message.payload)
      : message.epoch === undefined
        ? epoch
        : message.epoch
  if (!synchronizeEpoch() || messageEpoch !== epoch) return
  try {
    channel?.postMessage({ ...message, epoch: messageEpoch })
  } catch {
    return
  }
}

export function writeMirroredPayload(
  id: string,
  payload: DraftPayloadV2
): boolean {
  if (!synchronizeEpoch()) return false
  if (payload.persistenceEpoch !== undefined && payloadEpoch(payload) !== epoch)
    return false
  if (
    totalBytes - estimateBytes(mirror.get(id)) + estimateBytes(payload) >
    DRAFT_PAYLOAD_BUDGET_BYTES
  )
    return false
  payload.persistenceEpoch = epoch
  deletedUpTo.delete(id)
  setMirror(id, payload)
  queueWrite(id, payload)
  return true
}

function queueWrite(id: string, payload: DraftPayloadV2): void {
  unconfirmed.set(id, payload)
  if (pendingWrites.size === 0) queueMicrotask(flushPendingWrites)
  pendingWrites.set(id, payload)
}

function flushPendingWrites(): void {
  for (const [id, payload] of pendingWrites) {
    if (unconfirmed.get(id) !== payload) continue
    persist(id, payload)
    post({ type: 'put', id, payload, writer: writerId })
  }
  pendingWrites.clear()
}

/**
 * Undoes a write whose index update failed in the same task, before it
 * reached IndexedDB or other tabs: the mirror and pending write go back to
 * `previous`.
 */
export function rollbackMirroredPayload(
  id: string,
  failed: DraftPayloadV2,
  previous: DraftPayloadV2 | null
): void {
  if (pendingWrites.get(id) !== failed) return
  pendingWrites.delete(id)
  if (mirror.get(id) === failed) {
    if (previous) setMirror(id, previous)
    else dropMirror(id)
  }
  if (unconfirmed.get(id) === failed) unconfirmed.delete(id)
  if (previous) queueWrite(id, previous)
}

function deleteEverywhere(id: string, updatedAt: number): void {
  const operationEpoch = epoch
  acceptDelete(id, updatedAt)
  if (state.storage === 'indexedDB')
    void state.backend
      .update(id, deleteUpTo(updatedAt), operationEpoch)
      .catch(reportPersistFailure)
  post({ type: 'delete', id, updatedAt, epoch: operationEpoch })
}

export function deleteMirroredPayload(id: string): void {
  const current = mirror.get(id)
  if (!current) return
  const pending = unconfirmed.get(id)
  if (pending && pending.updatedAt <= current.updatedAt) unconfirmed.delete(id)
  removeOwnRescueUpTo(id, current.updatedAt)
  deleteEverywhere(id, current.updatedAt)
}

export function deleteMirroredPayloads(match: (id: string) => boolean): void {
  for (const id of mirror.keys()) {
    if (match(id)) deleteMirroredPayload(id)
  }
}

interface ClearMirroredPayloadsOptions {
  open?: () => Promise<DraftPayloadBackend>
}

function removeObsoleteLocalPayload(key: string): boolean {
  const raw = safeLocalStorage.read(key)
  const current = safeLocalStorage.read(CLEAR_EPOCH_KEY)
  if (!raw.ok || !current.ok) {
    if (!raw.ok) reportLocalStorageFailure(raw.error)
    if (!current.ok) reportLocalStorageFailure(current.error)
    return false
  }
  if (raw.value === null) return true
  const payload = parsePayload(raw.value)
  if (payload && payloadEpoch(payload) === current.value) return true
  const removed = safeLocalStorage.remove(key)
  if (!removed.ok) reportLocalStorageFailure(removed.error)
  return removed.ok
}

function clearObsoleteLocalPayloads(): boolean {
  try {
    const storage = safeLocalStorage.asStorage()
    const keys = Array.from({ length: storage.length }, (_, i) =>
      storage.key(i)
    )
    let cleared = true
    for (const key of keys) {
      if (key === null) return false
      if (
        !key.startsWith(StorageKeys.prefixes.draftPayload) &&
        !key.startsWith(StorageKeys.prefixes.draftPayloadRescue)
      )
        continue
      if (!removeObsoleteLocalPayload(key)) cleared = false
    }
    return cleared
  } catch (error) {
    reportLocalStorageFailure(error)
    return false
  }
}

export async function clearMirroredPayloads({
  open = openIndexedDbDraftBackend
}: ClearMirroredPayloadsOptions = {}): Promise<boolean> {
  const nextEpoch = crypto.randomUUID()
  const published = safeLocalStorage.write(CLEAR_EPOCH_KEY, nextEpoch)
  if (published.result !== 'ok') {
    reportLocalStorageFailure(published.error)
    clearMirror()
    return false
  }
  if (safeLocalStorage.backend !== 'localStorage') {
    clearMirror()
    return false
  }
  if (!synchronizeEpoch()) return false
  clearMirror()
  bufferedMessages.length = 0
  const localCleared = clearObsoleteLocalPayloads()
  post({ type: 'clear' })
  if (state.storage === 'localStorage' && typeof indexedDB === 'undefined')
    return localCleared
  if (state.storage === 'pending' && hydration)
    await hydration.catch(reportPersistFailure)
  const ownsConnection = state.storage !== 'indexedDB'
  const target =
    state.storage === 'indexedDB'
      ? state.backend
      : await open().catch(reportPersistFailure)
  if (!target) return false
  return target
    .clear()
    .then(
      () => localCleared,
      (error: unknown) => {
        reportPersistFailure(error)
        return false
      }
    )
    .finally(() => {
      if (ownsConnection) target.close()
    })
}

function applyMessage(message: DraftPayloadMessage): void {
  if (!synchronizeEpoch() || (message.epoch ?? null) !== epoch) return
  switch (message.type) {
    case 'clear':
      return
    case 'settled':
      applyRemoteSettled(message.id, message.updatedAt, message.writer)
      return
    case 'delete':
      if (typeof message.updatedAt === 'number')
        acceptDelete(message.id, message.updatedAt)
      return
    case 'evict':
      if (isPayload(message.payload)) applyEviction(message.id, message.payload)
      return
    case 'put': {
      if (!isPayload(message.payload)) return
      message.payload.persistenceEpoch = message.epoch ?? null
      if (acceptPayload(message.id, message.payload) && !message.durable) {
        remoteUnconfirmed.set(message.id, {
          payload: message.payload,
          writer: message.writer
        })
      }
      return
    }
    default: {
      const exhaustive: never = message
      return exhaustive
    }
  }
}

function applyRemoteSettled(
  id: string,
  updatedAt: number,
  writer: string
): void {
  const current = remoteUnconfirmed.get(id)
  if (!current) return
  const isOlder = current.payload.updatedAt < updatedAt
  const isSameWrite =
    current.payload.updatedAt === updatedAt && current.writer === writer
  if (isOlder || isSameWrite) remoteUnconfirmed.delete(id)
}

function onMessage(message: DraftPayloadMessage): void {
  if (!synchronizeEpoch()) return
  if (state.storage === 'pending') {
    bufferedMessages.push(message)
    return
  }
  if (state.storage === 'indexedDB') applyMessage(message)
}

function openChannel(): void {
  if (typeof BroadcastChannel === 'undefined') return
  channel = new BroadcastChannel(CHANNEL_NAME)
  channel.onmessage = (event: MessageEvent<DraftPayloadMessage>) =>
    onMessage(event.data)
}

function closeChannel(): void {
  channel?.close()
  channel = null
  bufferedMessages.length = 0
}

function definedEntries(
  entries: Partial<Record<string, DraftEntryMeta>>
): Record<string, DraftEntryMeta> {
  return Object.fromEntries(
    Object.entries(entries).flatMap(([key, entry]) =>
      entry ? [[key, entry]] : []
    )
  )
}

async function storeNewest(
  target: DraftPayloadBackend,
  id: string,
  payload: DraftPayloadV2
): Promise<DraftPayloadV2 | null> {
  if (!isCurrentPayload(payload)) return null
  const stored = await target.update(
    id,
    keepNewest(payload),
    payloadEpoch(payload)
  )
  if (!stored || !isCurrentPayload(payload)) return null
  stored.persistenceEpoch = payloadEpoch(payload)
  if (acceptPayload(id, stored))
    post({ type: 'put', id, payload: stored, durable: true })
  return stored
}

interface LegacyMove {
  id: string
  key: string
  raw: string
  payload: DraftPayloadV2
}

function readStoredPayload(
  key: string
): { raw: string; payload: DraftPayloadV2 } | null {
  const raw = safeLocalStorage.getItem(key)
  const payload = raw ? decodeDraftPayload(raw) : null
  return raw && payload ? { raw, payload } : null
}

function claimSlot(
  entries: Partial<Record<string, DraftEntryMeta>>,
  entry: DraftEntryMeta
): { key: string; isNew: boolean } {
  const key = resolveDraftKey(
    { v: 2, updatedAt: 0, order: [], entries: definedEntries(entries) },
    entry.path
  )
  const existing = entries[key]
  if (!existing || entry.updatedAt > existing.updatedAt) entries[key] = entry
  return { key, isNew: !existing }
}

interface ScopeMove extends LegacyMove {
  draftKey: string
}

function readLegacyPayload(
  scope: string,
  draftKey: string,
  entry: DraftEntryMeta | undefined
): { key: string; raw: string; payload: DraftPayloadV2 } | null {
  const prefix = localDraftPayloadPrefix(scope)
  if (prefix === null || !entry) return null
  const key = `${prefix}${draftKey}`
  const stored = readStoredPayload(key)
  return stored ? { key, ...stored } : null
}

function planLegacyScope(
  scope: string,
  legacy: DraftIndexV2
): { index: DraftIndexV2; moves: ScopeMove[] } {
  const current = parseStored(StorageKeys.draftIndexV3(scope), isDraftIndexV2)
  const entries: Partial<Record<string, DraftEntryMeta>> = {
    ...current?.entries
  }
  const legacyEntries: Partial<Record<string, DraftEntryMeta>> = legacy.entries
  const added: string[] = []
  const moves: ScopeMove[] = []
  for (const draftKey of legacy.order) {
    const entry = legacyEntries[draftKey]
    const stored = readLegacyPayload(scope, draftKey, entry)
    if (!entry || !stored) continue
    const slot = claimSlot(entries, entry)
    if (slot.isNew) added.push(slot.key)
    moves.push({ id: `${scope}:${slot.key}`, draftKey, ...stored })
  }
  const order = current?.order ?? []
  return {
    index: {
      v: 2,
      updatedAt: Math.max(current?.updatedAt ?? 0, legacy.updatedAt),
      order: [...added, ...order.filter((key) => key in entries)],
      entries: definedEntries(entries)
    },
    moves
  }
}

type MovedKeys = Map<string, string>

interface MigrationStaging {
  indexes: {
    key: string
    written: string
    previous: string | null
    sourceKey: string
  }[]
  payloads: {
    id: string
    payload: DraftPayloadV2
    sourceKey: string
    indexKey: string
  }[]
  freed: {
    id: string
    indexKey: string
    legacyIndexKey: string
    draftKey: string
    path: string
    key: string
    raw: string
  }[]
}

function isLegacySourceKept(key: string): boolean {
  return safeLocalStorage.getItem(key) !== null
}

async function migrateLegacyPayload(
  target: DraftPayloadBackend,
  move: LegacyMove,
  movedKeys: MovedKeys,
  staging: MigrationStaging,
  indexKey: string
): Promise<'moved' | 'retained' | 'obsolete'> {
  try {
    const stored = await storeNewest(target, move.id, move.payload)
    if (!stored) return 'obsolete'
    if (isSameVersion(stored, move.payload))
      staging.payloads.push({
        id: move.id,
        payload: move.payload,
        sourceKey: move.key,
        indexKey
      })
    movedKeys.set(move.key, move.raw)
    return 'moved'
  } catch (error) {
    if (!isCurrentPayload(move.payload)) return 'obsolete'
    retainedLegacyCopies.set(move.id, [
      ...(retainedLegacyCopies.get(move.id) ?? []),
      move
    ])
    reportPersistFailure(error)
    if (acceptPayload(move.id, move.payload))
      post({
        type: 'put',
        id: move.id,
        payload: move.payload,
        durable: true
      })
    return 'retained'
  }
}

interface CopiedMove extends ScopeMove {
  created: boolean
}

async function copyLegacyPayloads(
  target: DraftPayloadBackend,
  moves: ScopeMove[],
  staging: MigrationStaging,
  indexKey: string
): Promise<CopiedMove[]> {
  const copied: CopiedMove[] = []
  for (const move of moves) {
    if (!isCurrentPayload(move.payload)) continue
    try {
      let created = false
      const stored = await target.update(
        move.id,
        (existing) => {
          created = !existing
          return existing ? undefined : move.payload
        },
        payloadEpoch(move.payload)
      )
      if (!stored || !isSameVersion(stored, move.payload)) continue
      staging.payloads.push({
        id: move.id,
        payload: move.payload,
        sourceKey: move.key,
        indexKey
      })
      copied.push({ ...move, created })
    } catch (error) {
      reportPersistFailure(error)
    }
  }
  return copied
}

async function dropUnpublishedCopies(
  target: DraftPayloadBackend,
  copied: CopiedMove[],
  staging: MigrationStaging
): Promise<null> {
  const created = copied.filter(
    (move) => move.created && isLegacySourceKept(move.key)
  )
  const ids = new Set(created.map(({ id }) => id))
  staging.payloads = staging.payloads.filter(({ id }) => !ids.has(id))
  for (const { id, payload } of created)
    await target
      .update(
        id,
        (stored) =>
          stored && isSameVersion(stored, payload) ? null : undefined,
        payloadEpoch(payload)
      )
      .catch(reportPersistFailure)
  return null
}

function isFreeable(move: LegacyMove): boolean {
  if (safeLocalStorage.getItem(move.key) !== move.raw) return false
  return safeLocalStorage.write(move.key, move.raw).result === 'ok'
}

function isStillListed({
  legacyIndexKey,
  draftKey,
  path
}: MigrationStaging['freed'][number]): boolean {
  const legacy = parseStored(legacyIndexKey, isDraftIndexV2)
  const entries: Partial<Record<string, DraftEntryMeta>> = legacy?.entries ?? {}
  return entries[draftKey]?.path === path && !!legacy?.order.includes(draftKey)
}

function restoreFreed(freed: MigrationStaging['freed']): boolean {
  let restored = true
  for (const { key, raw } of freed) {
    if (safeLocalStorage.getItem(key) !== null) continue
    const written = safeLocalStorage.write(key, raw)
    if (written.result === 'ok') continue
    reportLocalStorageFailure(written.error)
    restored = false
  }
  return restored
}

function restoreAllOrNone(freed: MigrationStaging['freed']): boolean {
  const restored: MigrationStaging['freed'] = []
  for (const entry of freed) {
    if (safeLocalStorage.getItem(entry.key) !== null) continue
    const written = safeLocalStorage.write(entry.key, entry.raw)
    if (written.result === 'ok') {
      restored.push(entry)
      continue
    }
    reportLocalStorageFailure(written.error)
    for (const { key, raw } of restored)
      if (safeLocalStorage.getItem(key) === raw)
        safeLocalStorage.removeItem(key)
    return false
  }
  return true
}

interface MakeRoomOptions {
  target: DraftPayloadBackend
  indexKey: string
  legacyRaw: string
  v3Key: string
  previous: string | null
  raw: string
  moves: ScopeMove[]
  staging: MigrationStaging
}

async function publishAfterMakingRoom({
  target,
  indexKey,
  legacyRaw,
  v3Key,
  previous,
  raw,
  moves,
  staging
}: MakeRoomOptions): Promise<StorageWriteOutcome | null> {
  const copied = await copyLegacyPayloads(target, moves, staging, v3Key)
  if (
    safeLocalStorage.getItem(indexKey) !== legacyRaw ||
    safeLocalStorage.getItem(v3Key) !== previous
  )
    return dropUnpublishedCopies(target, copied, staging)
  const candidates = copied
    .filter(isFreeable)
    .sort((a, b) => b.raw.length - a.raw.length)
  const legacy = parseIndex(legacyRaw)
  const legacyEntries: Partial<Record<string, DraftEntryMeta>> =
    legacy?.entries ?? {}
  const freed: MigrationStaging['freed'] = []
  for (const move of candidates) {
    const path = legacyEntries[move.draftKey]?.path
    if (path === undefined) continue
    if (!safeLocalStorage.remove(move.key).ok) continue
    freed.push({
      id: move.id,
      indexKey: v3Key,
      legacyIndexKey: indexKey,
      draftKey: move.draftKey,
      path,
      key: move.key,
      raw: move.raw
    })
    const written = safeLocalStorage.write(v3Key, raw)
    if (written.result !== 'ok') continue
    staging.freed.push(...freed)
    return written
  }
  restoreFreed(freed)
  return dropUnpublishedCopies(target, copied, staging)
}

interface QuotaBlockedScope {
  key: string
  legacyRaw: string
  moves: ScopeMove[]
  freedBefore: number
}

type ScopeMigration = 'moved' | 'kept' | QuotaBlockedScope

interface ScopeIndexWrite {
  target: DraftPayloadBackend
  indexKey: string
  legacyRaw: string
  index: DraftIndexV2
  moves: ScopeMove[]
  staging: MigrationStaging
}

async function publishScopeIndex({
  target,
  indexKey,
  legacyRaw,
  index,
  moves,
  staging
}: ScopeIndexWrite): Promise<StorageWriteOutcome> {
  const v3Key = StorageKeys.draftIndexV3(
    indexKey.slice(StorageKeys.prefixes.draftIndex.length)
  )
  const previous = safeLocalStorage.getItem(v3Key)
  const raw = JSON.stringify(index)
  const written = safeLocalStorage.write(v3Key, raw)
  const published =
    written.result === 'quota-exceeded' && migrationLocks()
      ? ((await publishAfterMakingRoom({
          target,
          indexKey,
          legacyRaw,
          v3Key,
          previous,
          raw,
          moves,
          staging
        })) ?? written)
      : written
  if (published.result === 'ok')
    staging.indexes.push({
      key: v3Key,
      written: raw,
      previous,
      sourceKey: indexKey
    })
  return published
}

async function moveScopePayloads(
  target: DraftPayloadBackend,
  moves: ScopeMove[],
  movedKeys: MovedKeys,
  staging: MigrationStaging,
  v3Key: string
): Promise<boolean> {
  let moved = true
  for (const move of moves) {
    const outcome = await migrateLegacyPayload(
      target,
      move,
      movedKeys,
      staging,
      v3Key
    )
    if (outcome === 'obsolete') return false
    if (outcome === 'retained') moved = false
  }
  return moved
}

async function migrateLegacyScope(
  target: DraftPayloadBackend,
  indexKey: string,
  movedKeys: MovedKeys,
  staging: MigrationStaging
): Promise<ScopeMigration> {
  const legacyRaw = safeLocalStorage.getItem(indexKey)
  const legacy = parseStored(indexKey, isDraftIndexV2)
  if (!legacyRaw || !legacy) return 'moved'
  const scope = indexKey.slice(StorageKeys.prefixes.draftIndex.length)
  const { index, moves } = planLegacyScope(scope, legacy)
  if (moves.length > 0) {
    const written = await publishScopeIndex({
      target,
      indexKey,
      legacyRaw,
      index,
      moves,
      staging
    })
    if (written.result !== 'ok') {
      reportLocalStorageFailure(written.error)
      if (written.result !== 'quota-exceeded') return 'kept'
      return {
        key: indexKey,
        legacyRaw,
        moves,
        freedBefore: staging.freed.length
      }
    }
  }
  const v3Key = StorageKeys.draftIndexV3(scope)
  if (!(await moveScopePayloads(target, moves, movedKeys, staging, v3Key)))
    return 'kept'
  movedKeys.set(indexKey, legacyRaw)
  return 'moved'
}

interface RescueCopy extends LegacyMove {
  writer: string
  generation: number
}

function collectRescueCopies(): Map<string, RescueCopy[]> {
  const copies = new Map<string, RescueCopy[]>()
  for (const key of safeLocalStorage.keys()) {
    if (!key.startsWith(StorageKeys.prefixes.draftPayloadRescue)) continue
    const identity = rescueIdentityOf(key)
    const stored = identity?.id ? readStoredPayload(key) : null
    if (!identity?.id || !stored) continue
    copies.set(identity.id, [
      ...(copies.get(identity.id) ?? []),
      { ...identity, key, ...stored }
    ])
  }
  return copies
}

function removeCopiesUpTo(copies: LegacyMove[], updatedAt: number): void {
  for (const copy of copies) {
    if (
      copy.payload.updatedAt <= updatedAt &&
      safeLocalStorage.getItem(copy.key) === copy.raw
    )
      safeLocalStorage.removeItem(copy.key)
  }
}

function newestRescueCopy(a: RescueCopy, b: RescueCopy): RescueCopy {
  if (a.payload.updatedAt !== b.payload.updatedAt)
    return b.payload.updatedAt > a.payload.updatedAt ? b : a
  return a.writer === b.writer && b.generation > a.generation ? b : a
}

async function replayRescueCopy(
  target: DraftPayloadBackend,
  id: string,
  copies: RescueCopy[]
): Promise<void> {
  const newest = copies.reduce(newestRescueCopy)
  try {
    const stored = await storeNewest(target, id, newest.payload)
    if (stored) removeCopiesUpTo(copies, stored.updatedAt)
  } catch (error) {
    reportPersistFailure(error)
    acceptPayload(id, newest.payload)
  }
}

async function replayRescueCopies(target: DraftPayloadBackend): Promise<void> {
  for (const [id, copies] of collectRescueCopies())
    await replayRescueCopy(target, id, copies)
}

function legacySourcesUnchangedSinceQuotaFailure({
  key,
  legacyRaw,
  moves
}: QuotaBlockedScope): boolean {
  return (
    safeLocalStorage.getItem(key) === legacyRaw &&
    moves.every((move) => safeLocalStorage.getItem(move.key) === move.raw)
  )
}

async function migrateLegacyScopes(
  target: DraftPayloadBackend,
  legacyIndexKeys: string[],
  movedKeys: MovedKeys,
  staging: MigrationStaging
): Promise<boolean> {
  const migrate = (key: string) =>
    migrateLegacyScope(target, key, movedKeys, staging)
  let migrated = true
  const quotaBlocked: QuotaBlockedScope[] = []
  for (const key of legacyIndexKeys) {
    const outcome = await migrate(key)
    if (typeof outcome === 'object') quotaBlocked.push(outcome)
    else if (outcome === 'kept') migrated = false
  }
  for (const blocked of quotaBlocked) {
    const roomFreedSince = staging.freed.length > blocked.freedBefore
    if (
      !roomFreedSince ||
      !legacySourcesUnchangedSinceQuotaFailure(blocked) ||
      (await migrate(blocked.key)) !== 'moved'
    )
      migrated = false
  }
  return migrated
}

async function migrateLocalStorageDrafts(
  target: DraftPayloadBackend,
  isFirstMigration: boolean
): Promise<boolean> {
  const startedEpoch = epoch
  const movedKeys: MovedKeys = new Map()
  const staging: MigrationStaging = { indexes: [], payloads: [], freed: [] }
  const legacyIndexKeys = safeLocalStorage
    .keys()
    .filter((key) => key.startsWith(StorageKeys.prefixes.draftIndex))
  const migrated = await migrateLegacyScopes(
    target,
    legacyIndexKeys,
    movedKeys,
    staging
  )
  if (!synchronizeEpoch() || startedEpoch !== epoch) return false
  if (!migrated && isFirstMigration) {
    await undoStagedMigration(target, staging)
    return false
  }
  for (const [key, raw] of movedKeys) {
    if (safeLocalStorage.getItem(key) === raw) safeLocalStorage.removeItem(key)
  }
  await replayRescueCopies(target)
  return migrated
}

function slotKeyOf(id: string, v3Key: string): string {
  const scope = v3Key.slice(StorageKeys.prefixes.draftIndexV3.length)
  return id.slice(scope.length + 1)
}

function indexListingOnly(written: string, slots: Set<string>): string | null {
  const index = parseIndex(written)
  if (!index) return null
  return JSON.stringify({
    ...index,
    order: index.order.filter((key) => slots.has(key)),
    entries: Object.fromEntries(
      Object.entries(index.entries).filter(([key]) => slots.has(key))
    )
  })
}

interface StagedRollback {
  restoring: MigrationStaging['indexes']
  keptIds: Set<string>
  keptSlots: Map<string, Set<string>>
  keptIndexes: Set<string>
}

function keepOnlyUnlisted(
  index: MigrationStaging['indexes'][number],
  unlisted: MigrationStaging['freed'],
  rollback: StagedRollback
): void {
  const slots = new Set([
    ...(rollback.keptSlots.get(index.key) ?? []),
    ...unlisted.map(({ id }) => slotKeyOf(id, index.key))
  ])
  const listing = indexListingOnly(index.written, slots)
  const written =
    listing === null ? null : safeLocalStorage.write(index.key, listing)
  if (written?.result !== 'ok') {
    rollback.keptIndexes.add(index.key)
    return
  }
  for (const { id } of unlisted) rollback.keptIds.add(id)
  rollback.keptSlots.set(index.key, slots)
  rollback.restoring.push(index)
}

function revertStagedIndexes(staging: MigrationStaging): StagedRollback {
  const rollback: StagedRollback = {
    restoring: [],
    keptIds: new Set(),
    keptSlots: new Map(),
    keptIndexes: new Set()
  }
  for (const index of staging.indexes) {
    const { key, written, previous, sourceKey } = index
    if (safeLocalStorage.getItem(key) !== written) continue
    if (!isLegacySourceKept(sourceKey)) continue
    const unlisted = staging.freed.filter(
      (freed) => freed.indexKey === key && !isStillListed(freed)
    )
    if (unlisted.length === 0) {
      if (previous === null) safeLocalStorage.removeItem(key)
      else safeLocalStorage.write(key, previous)
      rollback.restoring.push(index)
    } else keepOnlyUnlisted(index, unlisted, rollback)
  }
  return rollback
}

function restoreFreedOrRepublish(
  staging: MigrationStaging,
  rollback: StagedRollback
): void {
  const { restoring, keptIds } = rollback
  const restoringKeys = new Set(restoring.map(({ key }) => key))
  const freed = staging.freed.filter(
    ({ id, indexKey }) => restoringKeys.has(indexKey) && !keptIds.has(id)
  )
  if (restoreAllOrNone(freed)) return
  const unreadable = freed.filter(({ key }) => readStoredPayload(key) === null)
  const unrestoredByIndex = restoring
    .map((index) => ({
      index,
      unrestored: unreadable.filter(({ indexKey }) => indexKey === index.key)
    }))
    .filter(({ unrestored }) => unrestored.length > 0)
  for (const { index, unrestored } of unrestoredByIndex)
    keepOnlyUnlisted(index, unrestored, rollback)
}

async function undoStagedMigration(
  target: DraftPayloadBackend,
  staging: MigrationStaging
): Promise<void> {
  const rollback = revertStagedIndexes(staging)
  restoreFreedOrRepublish(staging, rollback)
  const { keptIds, keptIndexes } = rollback
  for (const { id, payload, sourceKey, indexKey } of staging.payloads) {
    if (keptIndexes.has(indexKey) || keptIds.has(id)) continue
    if (!isCurrentPayload(payload)) continue
    if (!isLegacySourceKept(sourceKey)) continue
    await target
      .update(
        id,
        (stored) =>
          stored && isSameVersion(stored, payload) ? null : undefined,
        payloadEpoch(payload)
      )
      .catch(reportPersistFailure)
  }
}

function indexedIds(): Set<string> {
  const ids = new Set<string>()
  const { draftIndex, draftIndexV3 } = StorageKeys.prefixes
  for (const key of safeLocalStorage.keys()) {
    const prefix = [draftIndexV3, draftIndex].find((p) => key.startsWith(p))
    const index = prefix ? parseStored(key, isDraftIndexV2) : null
    if (!prefix || !index) continue
    const scope = key.slice(prefix.length)
    for (const draftKey of [...index.order, ...Object.keys(index.entries)])
      ids.add(`${scope}:${draftKey}`)
  }
  return ids
}

function collectGarbage(now: number): void {
  const cutoff = now - ORPHAN_GRACE_MS
  const referenced = indexedIds()
  for (const [id, payload] of mirror) {
    if (referenced.has(id) || unconfirmed.has(id)) continue
    if (payload.updatedAt < cutoff) deleteEverywhere(id, payload.updatedAt)
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('IndexedDB open timed out')),
      ms
    )
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () =>
      reject(
        request.error ??
          new DOMException('IndexedDB request failed', 'UnknownError')
      )
  })
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () =>
      reject(
        transaction.error ??
          new DOMException('IndexedDB transaction failed', 'UnknownError')
      )
    transaction.onabort = () =>
      reject(
        transaction.error ??
          new DOMException('Transaction aborted', 'AbortError')
      )
  })
}

function openDatabase(): Promise<IDBDatabase> {
  const request = indexedDB.open(DB_NAME, 1)
  request.onupgradeneeded = () => {
    if (!request.result.objectStoreNames.contains(DB_STORE))
      request.result.createObjectStore(DB_STORE)
  }
  return withTimeout(requestResult(request), OPEN_TIMEOUT_MS)
}

function isClosedConnection(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'InvalidStateError'
}

async function openIndexedDbDraftBackend(): Promise<DraftPayloadBackend> {
  let db: IDBDatabase | null = null
  let reopening: Promise<IDBDatabase> | null = null
  let disposed = false

  function adopt(opened: IDBDatabase): IDBDatabase {
    function forget() {
      if (db === opened) db = null
    }
    opened.onversionchange = () => {
      opened.close()
      forget()
    }
    opened.onclose = forget
    db = opened
    return opened
  }

  function closedError() {
    return new DOMException('Draft database was closed', 'InvalidStateError')
  }

  function connect(): Promise<IDBDatabase> {
    if (disposed) return Promise.reject(closedError())
    if (db) return Promise.resolve(db)
    reopening ??= openDatabase()
      .finally(() => {
        reopening = null
      })
      .then((opened) => {
        if (!disposed) return adopt(opened)
        opened.close()
        return Promise.reject(closedError())
      })
    return reopening
  }

  async function begin<T>(
    mode: IDBTransactionMode,
    start: (store: IDBObjectStore, transaction: IDBTransaction) => T
  ): Promise<T> {
    function run(connection: IDBDatabase) {
      const transaction = connection.transaction(DB_STORE, mode)
      return start(transaction.objectStore(DB_STORE), transaction)
    }
    const current = await connect()
    try {
      return run(current)
    } catch (error) {
      if (disposed || !isClosedConnection(error)) return Promise.reject(error)
      if (db === current) db = null
      return run(await connect())
    }
  }

  adopt(await openDatabase())

  return {
    close: () => {
      disposed = true
      db?.close()
      db = null
    },
    async loadAll() {
      const [keys, values] = await Promise.all(
        await begin('readonly', (store) => [
          requestResult(store.getAllKeys()),
          requestResult(store.getAll())
        ])
      )
      const payloads = new Map<string, DraftPayloadV2>()
      keys.forEach((key, i) => {
        const value: unknown = values[i]
        if (typeof key === 'string' && isPayload(value))
          payloads.set(key, value)
      })
      return payloads
    },
    async update(id, decide, operationEpoch = epoch) {
      if (!synchronizeEpoch()) return undefined
      if (operationEpoch !== epoch) return undefined
      const { done, store, read } = await begin(
        'readwrite',
        (store, transaction) => ({
          done: transactionDone(transaction),
          store,
          read: store.get(id)
        })
      )
      let result: DraftPayloadV2 | undefined
      read.onsuccess = () => {
        if (!synchronizeEpoch() || operationEpoch !== epoch) return
        const value: unknown = read.result
        const stored =
          isPayload(value) && payloadEpoch(value) === operationEpoch
            ? value
            : undefined
        const next = decide(stored)
        result = next === undefined ? stored : (next ?? undefined)
        if (next === null) store.delete(id)
        else if (next)
          store.put(
            operationEpoch === null
              ? next
              : { ...next, persistenceEpoch: operationEpoch },
            id
          )
      }
      await done
      return result
    },
    async clear() {
      const { transaction, done, request } = await begin(
        'readwrite',
        (store, transaction) => ({
          transaction,
          done: transactionDone(transaction),
          request: store.openCursor()
        })
      )
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) return
        const current = safeLocalStorage.read(CLEAR_EPOCH_KEY)
        if (!current.ok) {
          transaction.abort()
          return
        }
        const value: unknown = cursor.value
        if (!isPayload(value) || payloadEpoch(value) !== current.value)
          cursor.delete()
        cursor.continue()
      }
      await done
    }
  }
}

function migrationLocks(): LockManager | undefined {
  return typeof navigator === 'undefined' ? undefined : navigator.locks
}

function withMigrationLock<T>(run: () => Promise<T>): Promise<T> {
  const locks = migrationLocks()
  return locks ? locks.request(MIGRATION_LOCK, run) : run()
}

function fallBackToLocalStorage(): void {
  closeChannel()
  clearMirror()
  state = { storage: 'localStorage' }
}

async function hydrate(
  open: () => Promise<DraftPayloadBackend>
): Promise<void> {
  if (!synchronizeEpoch()) {
    fallBackToLocalStorage()
    return
  }
  const startedEpoch = epoch
  let opened: DraftPayloadBackend | undefined
  let stored: Map<string, DraftPayloadV2>
  openChannel()
  try {
    opened = await open()
    stored = await opened.loadAll()
  } catch (error) {
    opened?.close()
    reportError(error, {
      surface: 'graph',
      errorType: 'workflow_draft_indexeddb_unavailable',
      level: 'warning',
      tags: { store: 'workflowDraftStoreV2' }
    })
    fallBackToLocalStorage()
    return
  }

  if (!synchronizeEpoch() || startedEpoch !== epoch) {
    opened.close()
    closeChannel()
    return hydrate(open)
  }
  for (const [id, payload] of stored) acceptPayload(id, payload)
  const { migrated, hadIndexedDbIndex } = await withMigrationLock(async () => {
    const hadIndex = safeLocalStorage
      .keys()
      .some((key) => key.startsWith(StorageKeys.prefixes.draftIndexV3))
    if (!hadIndex && !migrationLocks())
      return { migrated: false, hadIndexedDbIndex: false }
    const ok = await migrateLocalStorageDrafts(opened, !hadIndex).catch(
      (error: unknown) => {
        reportPersistFailure(error)
        return false
      }
    )
    return { migrated: ok, hadIndexedDbIndex: hadIndex }
  })
  if (!synchronizeEpoch() || startedEpoch !== epoch) {
    opened.close()
    closeChannel()
    return hydrate(open)
  }
  if (!migrated && !hadIndexedDbIndex) {
    opened.close()
    fallBackToLocalStorage()
    return
  }

  state = { storage: 'indexedDB', backend: opened }
  for (const message of bufferedMessages.splice(0)) applyMessage(message)
  if (typeof window !== 'undefined')
    window.addEventListener('pagehide', () => {
      secureUnconfirmedPayloads()
    })
  collectGarbage(Date.now())
}

interface HydrateDraftPayloadOptions {
  open?: () => Promise<DraftPayloadBackend>
}

/**
 * Loads draft payloads from IndexedDB and moves localStorage drafts over.
 * Idempotent; resolves once draft storage is usable.
 */
export function hydrateDraftPayloads({
  open = openIndexedDbDraftBackend
}: HydrateDraftPayloadOptions = {}): Promise<void> {
  if (state.storage !== 'pending') return Promise.resolve()
  hydration ??= hydrate(open)
  return hydration
}

interface ResetDraftPayloadStoreOptions {
  next?: 'pending' | 'localStorage'
}

/** @internal Test-only: do not call from production code paths. */
export function resetDraftPayloadStoreForTests({
  next = initialStorage()
}: ResetDraftPayloadStoreOptions = {}): void {
  if (state.storage === 'indexedDB') state.backend.close()
  closeChannel()
  hydration = null
  reportedPersistFailure = false
  reportedLocalStorageFailure = false
  epoch = safeLocalStorage.getItem(CLEAR_EPOCH_KEY)
  writerId = createWriterId()
  rescueGeneration = 0
  ownRescues.clear()
  clearMirror()
  state = { storage: next }
}
