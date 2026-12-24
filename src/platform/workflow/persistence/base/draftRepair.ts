import { restoreMissingSlots, revertEntriesMetadata } from './draftCacheV2'
import { readRegistration } from './draftOwnership'
import {
  decodeDraftPayload,
  draftLocks,
  draftPayloadStorage,
} from './draftPayloadStore'
import type { DraftEntryMeta, DraftIndexV2, DraftPayloadV2 } from './draftTypes'
import {
  isStorageAvailable,
  readIndexSnapshot,
  readPayload,
  readPayloadRaw,
} from './storageIO'

interface Repair {
  batch: Map<string, DraftEntryMeta>
  running: boolean
  retry?: ReturnType<typeof setTimeout>
}

function readGraph(scope: string, key: string) {
  if (draftPayloadStorage() === 'indexedDB')
    return readPayload(scope, key) ?? undefined
  const raw = readPayloadRaw(scope, key)
  return raw ? decodeDraftPayload(raw) : raw === undefined ? undefined : null
}

/** Resolve displacement vs rollback from the live slot, not event order. */
function resolveObservation(
  scope: string,
  key: string,
  observed: DraftEntryMeta,
) {
  const owner = readRegistration(scope, key)
  if (owner === undefined) return undefined
  // Another allocation of the same path is the same logical draft.
  if (
    owner
      ? owner.generation !== observed.generation && owner.path !== observed.path
      : observed.generation
  )
    return null
  const payload = readGraph(scope, key)
  if (!payload) return payload
  if (!owner)
    return !payload.generation &&
      payload.updatedAt === (observed.payloadUpdatedAt ?? observed.updatedAt)
      ? { payload, entry: observed }
      : null
  return resolveRegistered(owner, observed, payload)
}

function resolveRegistered(
  owner: DraftEntryMeta,
  observed: DraftEntryMeta,
  payload: DraftPayloadV2,
) {
  // A rename advances metadata only. A later content write can be newer
  // than both the registration and the event that triggered the check.
  const latest = owner.updatedAt > observed.updatedAt ? owner : observed
  if (payload.updatedAt < (latest.payloadUpdatedAt ?? latest.updatedAt))
    return undefined
  return {
    payload,
    entry: {
      ...latest,
      generation: payload.generation ?? latest.generation,
      updatedAt: Math.max(latest.updatedAt, payload.updatedAt),
      payloadUpdatedAt: payload.updatedAt,
      protectedFromEviction: payload.protectedFromEviction === true,
    },
  }
}

function reconcile(
  scope: string,
  current: DraftIndexV2,
  batch: Map<string, DraftEntryMeta>,
) {
  const deferred = new Set<string>()
  const valid = new Map<string, DraftEntryMeta>()
  const payloads = new Map<string, DraftPayloadV2>()
  for (const [key, meta] of batch) {
    const stored = Object.hasOwn(current.entries, key)
      ? current.entries[key]
      : undefined
    if (
      stored &&
      (stored.generation !== meta.generation ||
        stored.updatedAt >= meta.updatedAt)
    )
      continue
    const resolved = resolveObservation(scope, key, meta)
    if (resolved === undefined) {
      deferred.add(key)
      continue
    }
    if (!resolved) continue
    valid.set(key, resolved.entry)
    payloads.set(key, resolved.payload)
  }
  const moved = revertEntriesMetadata(current, valid)
  const next = restoreMissingSlots(
    moved,
    valid,
    (key) => payloads.get(key) ?? null,
  )
  return { next, deferred }
}

/** A failed pass gets one delayed retry. Later activity can re-arm the scope. */
export function createDraftRepair(
  currentScope: () => string,
  publish: (scope: string, index: DraftIndexV2) => boolean,
) {
  const scopes = new Map<string, Repair>()
  function drop(scope: string) {
    clearTimeout(scopes.get(scope)?.retry)
    scopes.delete(scope)
  }
  function apply(scope: string, repair: Repair) {
    if (scope !== currentScope() || !isStorageAvailable()) return false
    const current = readIndexSnapshot(scope)
    if (current === null) return false
    const batch = new Map(repair.batch)
    if (!current) {
      repair.batch.clear()
      return true
    }
    const { next, deferred } = reconcile(scope, current, batch)
    if (next !== current && !publish(scope, next)) return false
    return acknowledge(repair, batch, deferred)
  }
  function acknowledge(
    repair: Repair,
    batch: Map<string, DraftEntryMeta>,
    deferred: Set<string>,
  ) {
    for (const [key, entry] of batch)
      if (!deferred.has(key) && repair.batch.get(key) === entry)
        repair.batch.delete(key)
    return deferred.size === 0
  }
  function run(scope: string, repair: Repair, retry = true) {
    if (repair.running || scopes.get(scope) !== repair) return
    clearTimeout(repair.retry)
    repair.running = true
    const pass = () => {
      if (scopes.get(scope) !== repair) return
      let complete = false
      try {
        complete = apply(scope, repair)
      } catch (error) {
        console.warn('[Workflow Drafts] Index repair failed', error)
      } finally {
        repair.running = false
        if (!repair.batch.size) drop(scope)
        else if (complete) run(scope, repair)
        else if (retry && currentScope() === scope)
          repair.retry = setTimeout(() => run(scope, repair, false), 250)
      }
    }
    const locks = draftLocks()
    if (locks)
      void locks
        .request('comfy:draft-index:' + scope, pass)
        .catch(() => queueMicrotask(pass))
    else queueMicrotask(pass)
  }
  function forScope(scope: string) {
    let repair = scopes.get(scope)
    if (!repair) {
      const oldest = scopes.keys().next().value
      if (scopes.size >= 16 && oldest !== undefined) drop(oldest)
      repair = { batch: new Map(), running: false }
      scopes.set(scope, repair)
    }
    return repair
  }
  function queue(scope: string, key: string, entry: DraftEntryMeta) {
    const repair = forScope(scope)
    const previous = repair.batch.get(key)
    if (
      previous &&
      previous.generation !== entry.generation &&
      readRegistration(scope, key)?.generation === previous.generation
    )
      return
    if (
      !previous ||
      previous.generation !== entry.generation ||
      previous.updatedAt <= entry.updatedAt
    )
      repair.batch.set(key, entry)
    run(scope, repair)
  }
  return {
    queue,
    trackWrite(
      scope: string,
      key: string,
      entry: DraftEntryMeta,
      created: boolean,
    ) {
      if (created || scopes.get(scope)?.batch.has(key)) queue(scope, key, entry)
    },
    /** Deletion of a path settles legacy observations without ownership. */
    forget(scope: string, path: string) {
      const batch = scopes.get(scope)?.batch
      if (!batch) return
      for (const [key, entry] of batch)
        if (!entry.generation && entry.path === path) batch.delete(key)
    },
    rearm(scope: string) {
      const repair = scopes.get(scope)
      if (repair) run(scope, repair)
    },
    dispose() {
      for (const scope of scopes.keys()) drop(scope)
    },
  }
}
