import type { Op } from '@comfyorg/comfy-multi-player'

import { safeSessionStorage } from '@/base/storage/safeStorage'

const STORAGE_KEY = 'Comfy.Agent.HeldHumanOps'

/**
 * A tab's human ops for one document that the host never acknowledged,
 * minted against `lineageSeq`, each as the wire snapshot it was admitted as.
 * Kept verbatim so a reload of the same tab can resend them under their
 * original `op_id` (KEEP-ALIVE #2).
 */
export interface HeldHumanOps {
  lineageSeq: number | null
  ops: Op[]
}

type HeldByWorkflow = Map<string, HeldHumanOps[]>

let heldAtLoad: HeldByWorkflow | null = null
const heldByRecorder = new Map<
  string,
  ReadonlyMap<string, readonly HeldHumanOps[]>
>()

function isStoredStamp(stamp: unknown): boolean {
  return (
    Array.isArray(stamp) &&
    stamp.length === 2 &&
    Number.isSafeInteger(stamp[0]) &&
    typeof stamp[1] === 'string'
  )
}

/** No path (`undefined` or `null`), or a route of string or integer ids. */
function isStoredPath(path: unknown): boolean {
  if (path === undefined || path === null) return true
  return (
    Array.isArray(path) &&
    path.every((id) => typeof id === 'string' || Number.isSafeInteger(id))
  )
}

/**
 * Whether `value` carries the whole envelope the sender measures and resends
 * by. An op missing any of it could not be resent, so it must not be held.
 */
function isStoredOp(value: unknown): value is Op {
  if (typeof value !== 'object' || value === null) return false
  const op = value as Partial<Record<keyof Op | 'path', unknown>>
  return (
    typeof op.op === 'string' &&
    typeof op.op_id === 'string' &&
    typeof op.actor === 'string' &&
    isStoredPath(op.path) &&
    Number.isSafeInteger(op.base_version) &&
    isStoredStamp(op.stamp)
  )
}

function parseEntry(entry: unknown): HeldHumanOps | null {
  const { lineageSeq, ops } = (entry ?? {}) as Partial<HeldHumanOps>
  if (!Array.isArray(ops) || !ops.every(isStoredOp)) return null
  if (lineageSeq !== null && !Number.isSafeInteger(lineageSeq)) return null
  return { lineageSeq: lineageSeq ?? null, ops }
}

function parseStored(): unknown {
  try {
    return JSON.parse(safeSessionStorage.getItem(STORAGE_KEY) ?? '{}')
  } catch {
    // An unreadable entry holds nothing this page can resend.
    return null
  }
}

function readStored(): HeldByWorkflow {
  const held: HeldByWorkflow = new Map()
  const parsed = parseStored()
  if (typeof parsed !== 'object' || parsed === null) return held
  for (const [workflowId, entries] of Object.entries(parsed)) {
    if (!Array.isArray(entries)) continue
    const parsedEntries = entries.flatMap((entry) => parseEntry(entry) ?? [])
    if (parsedEntries.length) held.set(workflowId, parsedEntries)
  }
  return held
}

function loadOnce(): HeldByWorkflow {
  heldAtLoad ??= readStored()
  return heldAtLoad
}

/**
 * Adds `entry` to `entries`. Ops minted against one known lineage join it in
 * order, each `op_id` once; an unknown or different lineage stays a separate
 * entry, so newer ops never borrow an earlier entry's lineage.
 */
function addEntry(entries: HeldHumanOps[], entry: HeldHumanOps): void {
  const same =
    entry.lineageSeq === null
      ? undefined
      : entries.find((held) => held.lineageSeq === entry.lineageSeq)
  if (!same) {
    entries.push({ lineageSeq: entry.lineageSeq, ops: [...entry.ops] })
    return
  }
  const known = new Set(same.ops.map((op) => op.op_id))
  same.ops.push(...entry.ops.filter((op) => !known.has(op.op_id)))
}

/** One document's entries as JSON, or null if any op cannot be serialized. */
function serializeEntries(entries: readonly HeldHumanOps[]): string | null {
  try {
    return JSON.stringify(entries)
  } catch {
    return null
  }
}

function writeStored(): void {
  const merged: HeldByWorkflow = new Map()
  for (const [workflowId, entries] of loadOnce())
    merged.set(
      workflowId,
      entries.map((entry) => ({ ...entry, ops: [...entry.ops] })),
    )
  for (const held of heldByRecorder.values())
    for (const [workflowId, recorded] of held) {
      const entries = merged.get(workflowId) ?? []
      for (const entry of recorded) addEntry(entries, entry)
      merged.set(workflowId, entries)
    }
  // Serialized per document, so one unserializable op loses only its own.
  const serialized = [...merged].flatMap(([workflowId, entries]) => {
    const json = serializeEntries(entries)
    return json === null ? [] : [`${JSON.stringify(workflowId)}:${json}`]
  })
  if (serialized.length === 0) safeSessionStorage.removeItem(STORAGE_KEY)
  else safeSessionStorage.setItem(STORAGE_KEY, `{${serialized.join(',')}}`)
}

/**
 * Records the unacknowledged ops `recorder` holds now, for the next page,
 * one entry per lineage the ops were minted against.
 */
export function recordHeldHumanOps(
  recorder: string,
  held: ReadonlyMap<string, readonly HeldHumanOps[]>,
): void {
  if (held.size === 0) heldByRecorder.delete(recorder)
  else heldByRecorder.set(recorder, held)
  writeStored()
}

/**
 * Forgets a disposed recorder. Only a page unload hands ops on: a recorder
 * torn down inside a live page already settled them as lost edits.
 */
export function forgetHeldHumanOpsRecorder(recorder: string): void {
  if (heldByRecorder.delete(recorder)) writeStored()
}

/**
 * Forgets every hold, loaded or recorded. An identity change retires them:
 * ops minted under one identity are never resent under another, nor under
 * the first one again after it returns.
 */
export function forgetAllHeldHumanOps(): void {
  heldAtLoad = new Map()
  heldByRecorder.clear()
  safeSessionStorage.removeItem(STORAGE_KEY)
}

/**
 * Removes and returns what earlier pages held for `workflowId`, one entry
 * per lineage the ops were minted against, oldest first.
 */
export function takeHeldHumanOpsAtLoad(
  workflowId: string,
): readonly HeldHumanOps[] {
  const held = loadOnce().get(workflowId)
  if (held === undefined) return []
  loadOnce().delete(workflowId)
  writeStored()
  return held
}

/**
 * What earlier pages held for `workflowId`, left in place for the ack that
 * will take it. Lets a frame projected before that ack honor the holds.
 */
export function peekHeldHumanOpsAtLoad(
  workflowId: string,
): readonly HeldHumanOps[] {
  return loadOnce().get(workflowId) ?? []
}
