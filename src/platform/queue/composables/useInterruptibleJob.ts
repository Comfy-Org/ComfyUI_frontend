import { computed } from 'vue'

import type { JobId } from '@comfyorg/api-client/executionTypes'
import { useExecutionStore } from '@/stores/executionStore'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'

export function useInterruptibleJob() {
  const executionStore = useExecutionStore()
  const queueStore = useQueueStore()
  const { canCancelJob } = useProjectPermissions()

  const interruptibleJobId = computed<JobId | null>(() => {
    if (executionStore.activeJobId) {
      const activeTask =
        queueStore.runningTasks.find(
          (task) => task.jobId === executionStore.activeJobId,
        ) ??
        queueStore.pendingTasks.find(
          (task) => task.jobId === executionStore.activeJobId,
        )
      if (activeTask && !canCancelJob(activeTask.job)) return null
      return executionStore.activeJobId
    }
    const cancelableTasks = queueStore.runningTasks.filter((task) =>
      canCancelJob(task.job),
    )
    if (cancelableTasks.length !== 1) return null
    const jobId = cancelableTasks[0].jobId
    return typeof jobId === 'string' && jobId.length > 0 ? jobId : null
  })

  const canInterrupt = computed(() => interruptibleJobId.value !== null)

  return { interruptibleJobId, canInterrupt }
}
