import type { Op } from '@comfyorg/comfy-multi-player'

import { safeSessionStorage } from '@/base/storage/safeStorage'

const STORAGE_KEY = 'Comfy.Agent.HeldHumanOps'

/**
 * A tab's human ops for one document that the host never acknowledged,
 * minted against `lineageSeq`. Kept verbatim so a reload of the same tab can
 * resend them under their original `op_id` (KEEP-ALIVE #2).
 */
export interface HeldHumanOps {
  lineageSeq: number | null
  ops: Op[]
}

let heldAtLoad: Map<string, HeldHumanOps> | null = null
const heldByRecorder = new Map<string, ReadonlyMap<string, HeldHumanOps>>()

function isStoredOp(value: unknown): value is Op {
  if (typeof value !== 'object' || value === null) return false
  const op = value as Partial<Record<keyof Op, unknown>>
  return (
    typeof op.op === 'string' &&
    typeof op.op_id === 'string' &&
    typeof op.actor === 'string' &&
    Number.isSafeInteger(op.base_version)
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

function readStored(): Map<string, HeldHumanOps> {
  const held = new Map<string, HeldHumanOps>()
  const parsed = parseStored()
  if (typeof parsed !== 'object' || parsed === null) return held
  for (const [workflowId, entry] of Object.entries(parsed)) {
    const parsedEntry = parseEntry(entry)
    if (parsedEntry) held.set(workflowId, parsedEntry)
  }
  return held
}

function loadOnce(): Map<string, HeldHumanOps> {
  heldAtLoad ??= readStored()
  return heldAtLoad
}

function writeStored(): void {
  const merged = new Map(loadOnce())
  for (const held of heldByRecorder.values())
    for (const [workflowId, entry] of held) merged.set(workflowId, entry)
  if (merged.size === 0) safeSessionStorage.removeItem(STORAGE_KEY)
  else
    safeSessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(Object.fromEntries(merged)),
    )
}

/** Records the unacknowledged ops `recorder` holds now, for the next page. */
export function recordHeldHumanOps(
  recorder: string,
  held: ReadonlyMap<string, HeldHumanOps>,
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

/** Removes and returns what an earlier page held for `workflowId`. */
export function takeHeldHumanOpsAtLoad(
  workflowId: string,
): HeldHumanOps | undefined {
  const held = loadOnce().get(workflowId)
  if (held === undefined) return undefined
  loadOnce().delete(workflowId)
  writeStored()
  return held
}
