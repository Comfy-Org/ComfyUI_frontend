import type { Op } from '@comfyorg/comfy-multi-player'

/**
 * The lineage each admitted op was minted against, by `op_id`. Read per op
 * when a hold is recorded, so an op minted before the lineage was known is
 * never stamped with a lineage learned after it. An entry lives only as long
 * as its op can still be resent: the caller notes replayable admissions and
 * forgets each op once the host judges it or it is discarded.
 */
export interface AdmittedLineages {
  /** Records `lineageSeq` for each op not already recorded. */
  note(ops: readonly Op[], lineageSeq: number | null): void
  forget(ops: readonly Op[]): void
  clear(): void
  /** The lineage `opId` was minted against, or null when none is known. */
  lineageOf(opId: string): number | null
  /** How many ops still have a recorded lineage. */
  readonly size: number
}

export function createAdmittedLineages(): AdmittedLineages {
  const lineages = new Map<string, number | null>()
  return {
    note(ops, lineageSeq) {
      for (const op of ops)
        if (!lineages.has(op.op_id)) lineages.set(op.op_id, lineageSeq)
    },
    forget(ops) {
      for (const op of ops) lineages.delete(op.op_id)
    },
    clear() {
      lineages.clear()
    },
    lineageOf(opId) {
      return lineages.get(opId) ?? null
    },
    get size() {
      return lineages.size
    },
  }
}
