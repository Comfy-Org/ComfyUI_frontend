import { computed } from 'vue'

import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'

import type { RunCapacity } from './runCapacity'

type CapacityLimit = Pick<RunCapacity, 'limit' | 'scope' | 'offer' | 'waiting'>

/** Parallel-run capacity, with limit-held runs counted by Cloud, or null until it reports them. */
export function useRunCapacity() {
  const queueStore = useQueueStore()
  const reported = pendingServerFact<'run_capacity', CapacityLimit[]>(
    'BE-29435',
    [],
  )

  return computed<RunCapacity | null>(() => {
    const limit = reported.at(0)
    if (!limit) return null
    return {
      ...limit,
      running: queueStore.runningTasks.length,
    }
  })
}
