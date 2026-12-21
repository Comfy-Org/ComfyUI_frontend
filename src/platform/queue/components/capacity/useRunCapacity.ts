import { computed } from 'vue'

import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'

import type { RunCapacity } from './runCapacity'

type CapacityLimit = Pick<RunCapacity, 'limit' | 'scope' | 'offer'>

/** The caller's parallel-run capacity, or null until Cloud reports a limit. */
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
      waiting: queueStore.pendingTasks.length,
    }
  })
}
