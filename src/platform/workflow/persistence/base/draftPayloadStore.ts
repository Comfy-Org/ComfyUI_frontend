import { reportError } from '@comfyorg/telemetry/reportError'

import { safeLocalStorage } from '@/base/storage/safeStorage'

import type { DraftEntryMeta, DraftIndexV2, DraftPayloadV2 } from './draftTypes'
import { StorageKeys } from './storageKeys'

/**
 * Where workflow draft payloads live.
 *
 * localStorage caps an origin at ~5M UTF-16 characters, which users with dozens
 * of unsaved workflow tabs fill with drafts alone. When IndexedDB opens, payloads
 * move there behind an in-memory mirror so the draft store keeps its synchronous
 * reads (eviction and save compare-and-swap depend on them). The index and tab
 * pointers stay in localStorage.
 *
 * - `pending`: IndexedDB exists but is not hydrated yet; draft reads and writes
 *   are refused so nothing prunes an index against an empty mirror.
 * - `indexedDB`: payloads are read from the mirror and written through.
 * - `localStorage`: IndexedDB is missing or failed to open; the pre-IndexedDB
 *   layout (v2 index + v2 payload keys) is used unchanged.
 */
export type DraftPayloadStorage = 'pending' | 'indexedDB' | 'localStorage'

export interface DraftPayloadBackend {
  loadAll(): Promise<Map<string, DraftPayloadV2>>
  put(id: string, payload: DraftPayloadV2): Promise<void>
  delete(id: string): Promise<void>
  clear(): Promise<void>
}

type DraftPayloadMessage =
  | { type: 'put'; id: string; payload: DraftPayloadV2 }
  | { type: 'delete'; id: string }
  | { type: 'clear' }

const DB_NAME = 'comfy-workflow-drafts'
const DB_STORE = 'payloads'
const CHANNEL_NAME = 'comfy-workflow-drafts'
const OPEN_TIMEOUT_MS = 5_000

/**
 * Upper bound for mirrored payload bytes (UTF-16 estimate). Keeps each tab's
 * memory bounded; past it a write fails like a full localStorage did, so the
 * existing eviction policy and failure telemetry still apply.
 */
export const DRAFT_PAYLOAD_BUDGET_BYTES = 64 * 1024 * 1024

let storage: DraftPayloadStorage = initialStorage()
let backend: DraftPayloadBackend | null = null
let hydration: Promise<void> | null = null
let channel: BroadcastChannel | null = null
let reportedPersistFailure = false
const mirror = new Map<string, DraftPayloadV2>()
/** Latest payload per id that IndexedDB has not committed yet. */
const unconfirmed = new Map<string, DraftPayloadV2>()
const mirrorBytes = new Map<string, number>()
let totalBytes = 0

function initialStorage(): DraftPayloadStorage {
  return typeof indexedDB === 'undefined' ? 'localStorage' : 'pending'
}

export function draftPayloadStorage(): DraftPayloadStorage {
  return storage
}

export function isDraftPayloadStoreReady(): boolean {
  return storage !== 'pending'
}

/** The localStorage key of the draft index for the active payload storage. */
export function draftIndexKey(workspaceId: string): string {
  return storage === 'indexedDB'
    ? StorageKeys.draftIndexV3(workspaceId)
    : StorageKeys.draftIndex(workspaceId)
}

function estimateBytes(payload: DraftPayloadV2): number {
  return (payload.data.length + 160) * 2
}

function setMirror(id: string, payload: DraftPayloadV2): void {
  const bytes = estimateBytes(payload)
  totalBytes += bytes - (mirrorBytes.get(id) ?? 0)
  mirror.set(id, payload)
  mirrorBytes.set(id, bytes)
}

function dropMirror(id: string): void {
  unconfirmed.delete(id)
  totalBytes -= mirrorBytes.get(id) ?? 0
  mirror.delete(id)
  mirrorBytes.delete(id)
}

function clearMirror(): void {
  unconfirmed.clear()
  mirror.clear()
  mirrorBytes.clear()
  totalBytes = 0
}

export function mirroredPayloadBytes(): number {
  return totalBytes
}

export function readMirroredPayload(id: string): DraftPayloadV2 | null {
  return mirror.get(id) ?? null
}

export function mirroredPayloadIds(prefix: string): string[] {
  return [...mirror.keys()].filter((id) => id.startsWith(prefix))
}

function rescueKey(id: string): string {
  return `${StorageKeys.prefixes.draftPayloadRescue}${id}`
}

function reportPersistFailure(error: unknown): void {
  if (reportedPersistFailure) return
  reportedPersistFailure = true
  reportError(error, {
    surface: 'graph',
    errorType: 'workflow_draft_indexeddb_write_failed',
    level: 'warning',
    tags: { store: 'workflowDraftStoreV2' }
  })
}

function writeRescueCopy(id: string, payload: DraftPayloadV2): boolean {
  return (
    safeLocalStorage.write(rescueKey(id), JSON.stringify(payload)).result ===
    'ok'
  )
}

/**
 * The write is in the mirror already; if IndexedDB refuses it, keep a
 * localStorage copy so the next hydration can still recover it.
 */
function persist(id: string, payload: DraftPayloadV2): void {
  const target = backend
  if (!target) return
  unconfirmed.set(id, payload)
  void target.put(id, payload).then(
    () => {
      if (unconfirmed.get(id) !== payload) return
      unconfirmed.delete(id)
      safeLocalStorage.removeItem(rescueKey(id))
    },
    (error: unknown) => {
      reportPersistFailure(error)
      if (unconfirmed.get(id) !== payload) return
      if (writeRescueCopy(id, payload)) unconfirmed.delete(id)
    }
  )
}

/**
 * Synchronously copies every write IndexedDB has not committed into
 * localStorage, for page unload, which cannot wait for IndexedDB. The next
 * hydration moves the copies back. Returns false when a copy did not fit, so
 * callers treat recovery as uncertain.
 */
export function secureUnconfirmedPayloads(): boolean {
  let secured = true
  for (const [id, payload] of unconfirmed) {
    if (!writeRescueCopy(id, payload)) secured = false
  }
  return secured
}

function post(message: DraftPayloadMessage): void {
  try {
    channel?.postMessage(message)
  } catch {
    // Another tab reloads from IndexedDB on its next hydration.
  }
}

export function writeMirroredPayload(
  id: string,
  payload: DraftPayloadV2
): boolean {
  const bytes = estimateBytes(payload)
  if (
    totalBytes - (mirrorBytes.get(id) ?? 0) + bytes >
    DRAFT_PAYLOAD_BUDGET_BYTES
  )
    return false
  setMirror(id, payload)
  persist(id, payload)
  post({ type: 'put', id, payload })
  return true
}

export function deleteMirroredPayload(id: string): void {
  if (!mirror.has(id)) return
  dropMirror(id)
  safeLocalStorage.removeItem(rescueKey(id))
  void backend?.delete(id).catch(reportPersistFailure)
  post({ type: 'delete', id })
}

export function deleteMirroredPayloads(match: (id: string) => boolean): void {
  for (const id of mirror.keys()) {
    if (match(id)) deleteMirroredPayload(id)
  }
}

export function clearMirroredPayloads(): void {
  clearMirror()
  void backend?.clear().catch(reportPersistFailure)
  post({ type: 'clear' })
}

function isPayload(value: unknown): value is DraftPayloadV2 {
  if (typeof value !== 'object' || value === null) return false
  const obj = value as Record<string, unknown>
  return typeof obj.data === 'string' && typeof obj.updatedAt === 'number'
}

function isIndex(value: unknown): value is DraftIndexV2 {
  if (typeof value !== 'object' || value === null) return false
  const obj = value as Record<string, unknown>
  return (
    obj.v === 2 &&
    typeof obj.updatedAt === 'number' &&
    Array.isArray(obj.order) &&
    typeof obj.entries === 'object' &&
    obj.entries !== null
  )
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

/** Messages received while hydrating; replayed over the loaded payloads. */
const bufferedMessages: DraftPayloadMessage[] = []

function onMessage(message: DraftPayloadMessage): void {
  if (storage === 'pending') {
    bufferedMessages.push(message)
    return
  }
  if (storage !== 'indexedDB') return
  if (message.type === 'clear') {
    clearMirror()
    return
  }
  if (message.type === 'delete') {
    dropMirror(message.id)
    return
  }
  if (!isPayload(message.payload)) return
  const current = mirror.get(message.id)
  if (!current || message.payload.updatedAt >= current.updatedAt)
    setMirror(message.id, message.payload)
}

/**
 * Listens before loading so a write another tab makes during hydration is not
 * missed (a missing payload would make this tab prune its index entry).
 */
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

/**
 * Adds legacy entries whose payload made it into IndexedDB. An entry already in
 * the target wins unless the legacy one is newer.
 */
function mergeDraftIndex(
  target: DraftIndexV2,
  legacy: DraftIndexV2,
  hasPayload: (draftKey: string) => boolean
): DraftIndexV2 {
  const entries: Partial<Record<string, DraftEntryMeta>> = {
    ...target.entries
  }
  const legacyEntries: Partial<Record<string, DraftEntryMeta>> = legacy.entries
  const added: string[] = []
  for (const key of legacy.order) {
    const entry = legacyEntries[key]
    if (!entry || !hasPayload(key)) continue
    const existing = entries[key]
    if (!existing) added.push(key)
    if (!existing || entry.updatedAt > existing.updatedAt) entries[key] = entry
  }
  return {
    v: 2,
    updatedAt: Math.max(target.updatedAt, legacy.updatedAt),
    order: [...added, ...target.order.filter((key) => key in entries)],
    entries: Object.fromEntries(
      Object.entries(entries).flatMap(([key, entry]) =>
        entry ? [[key, entry]] : []
      )
    )
  }
}

/**
 * Moves localStorage payloads (v2 keys, written by this or an older build, and
 * rescue copies) into IndexedDB, merges each v2 index into its v3 index, then
 * frees the localStorage keys. A payload is removed from localStorage only after
 * IndexedDB committed it and its index entry was written, so every draft stays in
 * at least one durable store. Runs on every hydration, so drafts written later by
 * a tab still on an older build are picked up on the next load.
 */
async function migrateLocalStorageDrafts(
  target: DraftPayloadBackend
): Promise<void> {
  const { draftPayload, draftPayloadRescue, draftIndex } = StorageKeys.prefixes
  const movedKeys: string[] = []
  for (const key of safeLocalStorage.keys()) {
    const prefix = [draftPayload, draftPayloadRescue].find((candidate) =>
      key.startsWith(candidate)
    )
    if (!prefix) continue
    const payload = parseStored(key, isPayload)
    if (!payload) continue
    const id = key.slice(prefix.length)
    const current = mirror.get(id)
    if (!current || payload.updatedAt > current.updatedAt) {
      await target.put(id, payload)
      setMirror(id, payload)
    }
    movedKeys.push(key)
  }

  const legacyIndexKeys = safeLocalStorage
    .keys()
    .filter((key) => key.startsWith(draftIndex))
  for (const key of legacyIndexKeys) {
    const legacy = parseStored(key, isIndex)
    if (!legacy) continue
    const scope = key.slice(draftIndex.length)
    const targetKey = StorageKeys.draftIndexV3(scope)
    const current = parseStored(targetKey, isIndex) ?? {
      v: 2,
      updatedAt: 0,
      order: [],
      entries: {}
    }
    const merged = mergeDraftIndex(current, legacy, (draftKey) =>
      mirror.has(`${scope}:${draftKey}`)
    )
    if (
      safeLocalStorage.write(targetKey, JSON.stringify(merged)).result !== 'ok'
    )
      return
  }

  for (const key of [...movedKeys, ...legacyIndexKeys])
    safeLocalStorage.removeItem(key)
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
    request.onerror = () => reject(request.error)
  })
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () =>
      reject(
        transaction.error ??
          new DOMException('Transaction aborted', 'AbortError')
      )
  })
}

async function openIndexedDbDraftBackend(): Promise<DraftPayloadBackend> {
  const request = indexedDB.open(DB_NAME, 1)
  request.onupgradeneeded = () => {
    if (!request.result.objectStoreNames.contains(DB_STORE))
      request.result.createObjectStore(DB_STORE)
  }
  const db = await withTimeout(requestResult(request), OPEN_TIMEOUT_MS)
  db.onversionchange = () => db.close()

  function write(apply: (store: IDBObjectStore) => void): Promise<void> {
    try {
      const transaction = db.transaction(DB_STORE, 'readwrite')
      apply(transaction.objectStore(DB_STORE))
      return transactionDone(transaction)
    } catch (error) {
      // put/transaction can throw synchronously (closed connection, quota).
      return Promise.reject(error)
    }
  }

  return {
    async loadAll() {
      const store = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE)
      const [keys, values] = await Promise.all([
        requestResult(store.getAllKeys()),
        requestResult(store.getAll())
      ])
      const payloads = new Map<string, DraftPayloadV2>()
      keys.forEach((key, i) => {
        const value: unknown = values[i]
        if (typeof key === 'string' && isPayload(value))
          payloads.set(key, value)
      })
      return payloads
    },
    put: (id, payload) => write((store) => store.put(payload, id)),
    delete: (id) => write((store) => store.delete(id)),
    clear: () => write((store) => store.clear())
  }
}

async function hydrate(
  open: () => Promise<DraftPayloadBackend>
): Promise<void> {
  let opened: DraftPayloadBackend
  let stored: Map<string, DraftPayloadV2>
  openChannel()
  try {
    opened = await open()
    stored = await opened.loadAll()
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'workflow_draft_indexeddb_unavailable',
      level: 'warning',
      tags: { store: 'workflowDraftStoreV2' }
    })
    closeChannel()
    storage = 'localStorage'
    return
  }

  backend = opened
  for (const [id, payload] of stored) setMirror(id, payload)
  storage = 'indexedDB'
  for (const message of bufferedMessages.splice(0)) onMessage(message)
  if (typeof window !== 'undefined')
    window.addEventListener('pagehide', () => {
      secureUnconfirmedPayloads()
    })
  try {
    await migrateLocalStorageDrafts(opened)
  } catch (error) {
    // Unmoved drafts keep their localStorage copy; the next load retries.
    reportPersistFailure(error)
  }
}

/**
 * Loads draft payloads from IndexedDB into memory and moves any localStorage
 * drafts over. Idempotent; resolves once draft storage is usable.
 */
export function hydrateDraftPayloads(
  open: () => Promise<DraftPayloadBackend> = openIndexedDbDraftBackend
): Promise<void> {
  if (storage !== 'pending') return Promise.resolve()
  hydration ??= hydrate(open)
  return hydration
}

/** @internal Test-only: do not call from production code paths. */
export function resetDraftPayloadStoreForTests(
  next: DraftPayloadStorage = initialStorage()
): void {
  closeChannel()
  backend = null
  hydration = null
  reportedPersistFailure = false
  clearMirror()
  storage = next
}
