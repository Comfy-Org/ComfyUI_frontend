import { computed } from 'vue'

import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'

import type { RunCapacity, WaitReason } from './runCapacity'

type CapacityLimit = Pick<
  RunCapacity,
  'limit' | 'scope' | 'offer' | 'waiting'
> & {
  /** Runs of every member, for a limit the workspace shares. */
  workspaceRunning?: number
}

/** Null for a shared limit without its total: own runs alone would mislead. */
export function toRunCapacity(
  { workspaceRunning, ...limit }: CapacityLimit,
  ownRunning: number,
): RunCapacity | null {
  if (limit.scope !== 'workspace') return { ...limit, running: ownRunning }
  if (workspaceRunning === undefined) return null
  return { ...limit, running: Math.max(workspaceRunning, ownRunning) }
}

/** Parallel-run capacity, with limit-held runs counted by Cloud, or null until it reports them. */
export function useRunCapacity() {
  const queueStore = useQueueStore()
  const reported = pendingServerFact<'run_capacity', CapacityLimit[]>(
    'BE-29435',
    [],
  )

  return computed<RunCapacity | null>(() => {
    const limit = reported.at(0)
    return limit ? toRunCapacity(limit, queueStore.runningTasks.length) : null
  })
}

/** Why each waiting run is held, by job id; empty until Cloud lists the reason. */
export function useWaitReasons() {
  const reported = pendingServerFact<'queue_reason', [string, WaitReason][]>(
    'BE-29435',
    [],
  )
  return computed<ReadonlyMap<string, WaitReason>>(() => new Map(reported))
}
