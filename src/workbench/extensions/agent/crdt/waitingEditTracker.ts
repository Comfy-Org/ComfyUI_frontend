import type { Ref } from 'vue'
import { readonly, shallowRef } from 'vue'

/**
 * How long a hand edit may stay unacknowledged before its workflow is shown as
 * waiting. A healthy send acknowledges well under a second, so only a held or
 * stalled batch crosses it.
 */
export const WAITING_EDIT_THRESHOLD_MS = 10_000

interface WaitingEditTrackerOptions {
  thresholdMs?: number
  now?: () => number
}

export interface WaitingEditTracker {
  /**
   * Workflows that have held unacknowledged hand edits, with no acknowledgement
   * in between, for longer than the threshold.
   */
  readonly waiting: Readonly<Ref<ReadonlySet<string>>>
  /** Replace the set of workflows that currently hold unacknowledged hand edits. */
  update(pendingWorkflowIds: Iterable<string>): void
  /**
   * The agent acknowledged a batch for `workflowId`: restart its clock, so a
   * steady stream of edits that each ack quickly is never shown as waiting.
   */
  acknowledged(workflowId: string): void
  destroy(): void
}

const EMPTY: ReadonlySet<string> = new Set()

function sameMembers(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const id of a) if (!b.has(id)) return false
  return true
}

/**
 * Tracks how long each workflow has held unacknowledged hand edits since the
 * agent last acknowledged one, and exposes the ones past the threshold. A
 * workflow leaves the set on the next acknowledgement, or once its edits all
 * settle (an undeliverable outcome hands over to the lost-edit notice).
 */
export function createWaitingEditTracker({
  thresholdMs = WAITING_EDIT_THRESHOLD_MS,
  now = Date.now
}: WaitingEditTrackerOptions = {}): WaitingEditTracker {
  const pendingSince = new Map<string, number>()
  const waiting = shallowRef<ReadonlySet<string>>(EMPTY)
  let timer: ReturnType<typeof setTimeout> | null = null
  let destroyed = false

  const clearTimer = (): void => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  const evaluate = (): void => {
    clearTimer()
    if (destroyed) return
    const at = now()
    const next = new Set<string>()
    let nextDue = Number.POSITIVE_INFINITY
    for (const [workflowId, since] of pendingSince) {
      const due = since + thresholdMs
      if (due <= at) next.add(workflowId)
      else nextDue = Math.min(nextDue, due)
    }
    if (!sameMembers(waiting.value, next))
      waiting.value = next.size === 0 ? EMPTY : next
    if (Number.isFinite(nextDue))
      timer = setTimeout(evaluate, Math.max(0, nextDue - at))
  }

  return {
    waiting: readonly(waiting),
    update(pendingWorkflowIds) {
      if (destroyed) return
      const pending = new Set(pendingWorkflowIds)
      for (const workflowId of pendingSince.keys())
        if (!pending.has(workflowId)) pendingSince.delete(workflowId)
      const at = now()
      for (const workflowId of pending)
        if (!pendingSince.has(workflowId)) pendingSince.set(workflowId, at)
      evaluate()
    },
    acknowledged(workflowId) {
      if (destroyed || !pendingSince.has(workflowId)) return
      pendingSince.set(workflowId, now())
      evaluate()
    },
    destroy() {
      destroyed = true
      clearTimer()
      pendingSince.clear()
      waiting.value = EMPTY
    }
  }
}
