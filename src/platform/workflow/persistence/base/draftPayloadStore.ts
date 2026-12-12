import { reportError } from '@comfyorg/telemetry/reportError'

import { safeLocalStorage } from '@/base/storage/safeStorage'

import type { DraftEntryMeta, DraftIndexV2, DraftPayloadV2 } from './draftTypes'
import { StorageKeys } from './storageKeys'

/**
 * Where draft payloads live: `pending` until IndexedDB is hydrated (draft
 * reads and writes refused), `indexedDB` (in-memory mirror, written through),
 * or `localStorage` (the v2 layout, when IndexedDB is unavailable).
 * See ADR WORKFLOW-PERSISTENCE-0179.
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

/** Mirrored payload cap (UTF-16 estimate); past it a write fails as quota. */
export const DRAFT_PAYLOAD_BUDGET_BYTES = 64 * 1024 * 1024

let storage: DraftPayloadStorage = initialStorage()
let backend: DraftPayloadBackend | null = null
let hydration: Promise<void> | null = null
let channel: BroadcastChannel | null = null
let reportedPersistFailure = false
let clearRequested = false
const mirror = new Map<string, DraftPayloadV2>()
const unconfirmed = new Map<string, DraftPayloadV2>()
const mirrorBytes = new Map<string, number>()
const bufferedMessages: DraftPayloadMessage[] = []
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

function rescueUpdatedAt(id: string): number {
  return parseStored(rescueKey(id), isPayload)?.updatedAt ?? -Infinity
}

function writeRescueCopy(id: string, payload: DraftPayloadV2): boolean {
  if (rescueUpdatedAt(id) > payload.updatedAt) return true
  return (
    safeLocalStorage.write(rescueKey(id), JSON.stringify(payload)).result ===
    'ok'
  )
}

function persist(id: string, payload: DraftPayloadV2): void {
  const target = backend
  if (!target) return
  unconfirmed.set(id, payload)
  void target.put(id, payload).then(
    () => {
      if (unconfirmed.get(id) !== payload) return
      unconfirmed.delete(id)
      if (rescueUpdatedAt(id) <= payload.updatedAt)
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
 * Synchronously copies writes IndexedDB has not committed into localStorage
 * (page unload cannot wait for IndexedDB). False when a copy did not fit.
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
    return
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
  if (storage === 'pending' && hydration) clearRequested = true
  void backend?.clear().catch(reportPersistFailure)
  post({ type: 'clear' })
}

function applyRemotePayload(id: string, payload: DraftPayloadV2): void {
  const current = mirror.get(id)
  if (current && payload.updatedAt < current.updatedAt) return
  setMirror(id, payload)
  const pending = unconfirmed.get(id)
  if (pending && pending.updatedAt <= payload.updatedAt) unconfirmed.delete(id)
}

function onMessage(message: DraftPayloadMessage): void {
  if (storage === 'pending') {
    bufferedMessages.push(message)
    return
  }
  if (storage !== 'indexedDB') return
  if (message.type === 'clear') clearMirror()
  else if (message.type === 'delete') dropMirror(message.id)
  else if (isPayload(message.payload))
    applyRemotePayload(message.id, message.payload)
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

function payloadKeyPrefix(key: string): string | undefined {
  const { draftPayload, draftPayloadRescue } = StorageKeys.prefixes
  return [draftPayload, draftPayloadRescue].find((prefix) =>
    key.startsWith(prefix)
  )
}

async function moveLocalStoragePayloads(
  target: DraftPayloadBackend,
  moved: Map<string, string>
): Promise<void> {
  for (const key of safeLocalStorage.keys()) {
    const prefix = payloadKeyPrefix(key)
    const raw = prefix ? safeLocalStorage.getItem(key) : null
    const payload = raw ? parseStored(key, isPayload) : null
    if (!prefix || !raw || !payload) continue
    const id = key.slice(prefix.length)
    const current = mirror.get(id)
    if (!current || payload.updatedAt > current.updatedAt) {
      await target.put(id, payload)
      setMirror(id, payload)
      post({ type: 'put', id, payload })
    }
    moved.set(key, raw)
  }
}

function mergeLegacyIndex(key: string): string | null | false {
  const { draftIndex } = StorageKeys.prefixes
  const raw = safeLocalStorage.getItem(key)
  const legacy = parseStored(key, isIndex)
  if (!raw || !legacy) return null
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
  const written = safeLocalStorage.write(targetKey, JSON.stringify(merged))
  if (written.result === 'ok') return raw
  reportPersistFailure(written.error)
  return false
}

async function migrateLocalStorageDrafts(
  target: DraftPayloadBackend
): Promise<boolean> {
  const moved = new Map<string, string>()
  await moveLocalStoragePayloads(target, moved)
  const legacyIndexKeys = safeLocalStorage
    .keys()
    .filter((key) => key.startsWith(StorageKeys.prefixes.draftIndex))
  for (const key of legacyIndexKeys) {
    const raw = mergeLegacyIndex(key)
    if (raw === false) return false
    if (raw) moved.set(key, raw)
  }
  for (const [key, raw] of moved) {
    if (safeLocalStorage.getItem(key) === raw) safeLocalStorage.removeItem(key)
  }
  return true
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

function fallBackToLocalStorage(): void {
  closeChannel()
  clearMirror()
  backend = null
  storage = 'localStorage'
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
    fallBackToLocalStorage()
    return
  }

  for (const [id, payload] of stored) setMirror(id, payload)
  const hadIndexedDbIndex = safeLocalStorage
    .keys()
    .some((key) => key.startsWith(StorageKeys.prefixes.draftIndexV3))
  const migrated = await migrateLocalStorageDrafts(opened).catch(
    (error: unknown) => {
      reportPersistFailure(error)
      return false
    }
  )
  if (!migrated && !hadIndexedDbIndex) {
    fallBackToLocalStorage()
    return
  }

  backend = opened
  if (clearRequested) {
    clearRequested = false
    clearMirror()
    await opened.clear().catch(reportPersistFailure)
  }
  storage = 'indexedDB'
  for (const message of bufferedMessages.splice(0)) {
    if (message.type !== 'delete') onMessage(message)
  }
  if (typeof window !== 'undefined')
    window.addEventListener('pagehide', () => {
      secureUnconfirmedPayloads()
    })
}

/**
 * Loads draft payloads from IndexedDB and moves localStorage drafts over.
 * Idempotent; resolves once draft storage is usable.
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
  clearRequested = false
  clearMirror()
  storage = next
}
