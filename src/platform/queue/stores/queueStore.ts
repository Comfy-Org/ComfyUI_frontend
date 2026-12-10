import { defineStore } from 'pinia'
import { isEqual, sortBy } from 'es-toolkit'
import { computed, ref, shallowRef, toValue } from 'vue'
import {
  awaitWithAbort,
  createTimeoutSignal
} from '@comfyorg/api-client/abortSignal'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import type { StatusWsMessageStatus } from '@comfyorg/api-client/executionTypes'
import { isCloud } from '@/platform/distribution/types'
import { runImageOutput } from '@/platform/telemetry/runImageOutput'
import { api } from '@/scripts/api'
import { useExecutionStore } from '@/stores/executionStore'
import { useJobModelDownloadStore } from '@/platform/queue/stores/jobModelDownloadStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { isAbortError } from '@/utils/typeGuardUtil'
export const useQueueStore = defineStore('queue', () => {
  const runningTasks = shallowRef<TaskItemImpl[]>([])
  const pendingTasks = shallowRef<TaskItemImpl[]>([])
  const heldTasks = shallowRef<TaskItemImpl[]>([])
  const historyTasks = shallowRef<TaskItemImpl[]>([])
  const hasFetchedHistorySnapshot = ref(false)
  const maxHistoryItems = ref(64)
  const isLoading = ref(false)
  const { flags } = useFeatureFlags()
  const updateState = { inFlight: false, dirty: false }
  const hasDirtyUpdate = () => updateState.dirty
  const tasks = computed<TaskItemImpl[]>(
    () =>
      [
        ...pendingTasks.value,
        ...runningTasks.value,
        ...historyTasks.value
      ] as TaskItemImpl[]
  )
  const flatTasks = computed<TaskItemImpl[]>(() =>
    tasks.value.flatMap((task: TaskItemImpl) => task.flatten())
  )
  const lastJobHistoryPriority = computed<number>(() =>
    historyTasks.value.length ? historyTasks.value[0].job.priority : -1
  )
  const hasPendingTasks = computed<boolean>(() => pendingTasks.value.length > 0)
  const activeJobsCount = computed(
    () => pendingTasks.value.length + runningTasks.value.length
  )
  let currentUpdate: Promise<void> = Promise.resolve()
  const update = async () => {
    if (updateState.inFlight) {
      updateState.dirty = true
      return
    }
    currentUpdate = fetchQueueAndHistory()
    await currentUpdate
  }
  async function updateFresh() {
    if (!updateState.inFlight) return update()
    updateState.dirty = true
    await currentUpdate
    await currentUpdate
  }
  let heldSnapshot: TaskItemImpl[] = []
  const heldRefresh = { inFlight: false, dirty: false }
  const hasSkippedHeldRefresh = () => heldRefresh.dirty
  function applyHeldSnapshot() {
    const listedElsewhere = new Set(
      [...runningTasks.value, ...pendingTasks.value, ...historyTasks.value].map(
        (task) => task.jobId
      )
    )
    heldTasks.value = heldSnapshot.filter(
      (task) => !listedElsewhere.has(task.jobId)
    )
  }
  function logFetchFailure(label: string, error: unknown) {
    if (!isAbortError(error)) {
      console.error(label, error)
    }
  }
  async function refreshHeldTasks() {
    if (heldRefresh.inFlight) {
      heldRefresh.dirty = true
      return
    }
    heldRefresh.inFlight = true
    heldRefresh.dirty = false
    try {
      const held = await api.getHeldJobs()
      heldSnapshot = held.map((job) => new TaskItemImpl(job))
      applyHeldSnapshot()
    } catch (error) {
      logFetchFailure('Failed to fetch held jobs:', error)
    } finally {
      heldRefresh.inFlight = false
      if (hasSkippedHeldRefresh()) void refreshHeldTasks()
    }
  }
  async function fetchQueueAndHistory() {
    updateState.inFlight = true
    updateState.dirty = false
    isLoading.value = true
    try {
      const includeHeld = flags.workspaceBudgetsHardCapsEnabled
      if (includeHeld) void refreshHeldTasks()
      const [queueResult, historyResult] = await Promise.allSettled([
        api.getQueue({ throwOnError: true }),
        api.getHistory(maxHistoryItems.value, { throwOnError: true })
      ])
      if (queueResult.status === 'fulfilled') {
        const queue = queueResult.value
        runningTasks.value = queue.Running.map((job) => new TaskItemImpl(job))
        pendingTasks.value = queue.Pending.map((job) => new TaskItemImpl(job))
        const appearedTasks = [...pendingTasks.value, ...runningTasks.value]
        const executionStore = useExecutionStore()
        appearedTasks.forEach((task) => {
          const jobIdString = task.jobId
          const workflowId = task.workflowId
          if (workflowId && jobIdString) {
            executionStore.registerJobWorkflowIdMapping(jobIdString, workflowId)
          }
        })
        const activeJobIds = new Set([
          ...queue.Running.map((j) => j.id),
          ...queue.Pending.map((j) => j.id)
        ])
        executionStore.recordJobIdsAtLoad(activeJobIds)
        executionStore.reconcileInitializingJobs(
          new Set(sortBy(queue.Pending, ['create_time']).map((j) => j.id))
        )
        useJobModelDownloadStore().reconcileActiveJobs(activeJobIds)
      } else {
        logFetchFailure('Failed to fetch queue:', queueResult.reason)
      }
      if (historyResult.status === 'fulfilled') {
        const history = historyResult.value
        const currentHistory = toValue(historyTasks)
        const sortedHistory = [...history]
          .sort((a, b) => b.create_time - a.create_time)
          .slice(0, toValue(maxHistoryItems))
        const existingByJobId = new Map(
          currentHistory.map((impl) => [impl.jobId, impl])
        )
        const hasHistoryJobChanged = (
          existing: TaskItemImpl,
          job: JobListItem
        ): boolean => {
          if (existing.outputsCount !== (job.outputs_count ?? undefined)) {
            return true
          }
          if (
            existing.previewableOutputsCount !==
            (job.previewable_outputs_count ?? undefined)
          ) {
            return true
          }
          if (existing.job.can_cancel !== job.can_cancel) return true
          if (existing.job.can_delete !== job.can_delete) return true
          return !isEqual(existing.job.deployment, job.deployment)
        }
        const nextHistoryTasks = sortedHistory.map((job) => {
          const existing = existingByJobId.get(job.id)
          if (!existing) return new TaskItemImpl(job)
          if (hasHistoryJobChanged(existing, job)) return new TaskItemImpl(job)
          return existing
        })
        const isHistoryUnchanged =
          nextHistoryTasks.length === currentHistory.length &&
          nextHistoryTasks.every(
            (task, index) => task === currentHistory[index]
          )
        if (!isHistoryUnchanged) {
          historyTasks.value = nextHistoryTasks
        }
        hasFetchedHistorySnapshot.value = true
      } else {
        logFetchFailure('Failed to fetch history:', historyResult.reason)
      }
      if (includeHeld) {
        applyHeldSnapshot()
      } else {
        heldSnapshot = []
        heldTasks.value = []
      }
    } finally {
      isLoading.value = false
      updateState.inFlight = false
      if (hasDirtyUpdate()) {
        void update()
      }
    }
  }
  let queueClearGeneration = 0
  let queueClearRequestsInFlight = 0

  function recordClearedRuns(isCancellationTimeAmbiguous: () => boolean) {
    runImageOutput.reconcileQueueClear(async (jobId) => {
      const signal = createTimeoutSignal(5_000)
      const status = await awaitWithAbort(
        api.getJobStatus(jobId, signal),
        signal
      )
      if (status === 'cancelled')
        return isCancellationTimeAmbiguous() ? 'cancelled_time_unknown' : status
      if (!isCloud && status === 'not_found') return 'ambiguous_missing'
    })
  }

  const clear = async (
    targets: ('queue' | 'history')[] = ['queue', 'history']
  ) => {
    const pendingJobIds = pendingTasks.value.map((task) => task.jobId)
    let recordedQueueClear = false
    const results = await Promise.all(
      targets.map(async (type) => {
        if (type !== 'queue')
          return { type, cleared: await api.clearItems(type) }

        const generation = ++queueClearGeneration
        const overlapsRequest = queueClearRequestsInFlight > 0
        queueClearRequestsInFlight++
        try {
          const cleared = await api.clearItems(type)
          if (cleared && !recordedQueueClear) {
            recordedQueueClear = true
            recordClearedRuns(
              () => overlapsRequest || generation !== queueClearGeneration
            )
          }
          return { type, cleared }
        } finally {
          queueClearRequestsInFlight--
        }
      })
    )
    if (results.some(({ type, cleared }) => type === 'queue' && cleared))
      useExecutionStore().clearInitializationByJobIds(pendingJobIds)
    const failed = results.filter(({ cleared }) => !cleared)
    if (failed.length) {
      reportError('Failed to clear job lists', {
        errorType: 'error_clearing_job_lists',
        surface: 'platform',
        context: { targets: failed.map(({ type }) => type) }
      })
    }
    if (results.some(({ cleared }) => cleared)) await update()
    return failed.length === 0
  }
  async function cancelJob(jobId: string) {
    const result = await api.cancelJob(jobId)
    if (result?.cancelled) runImageOutput.observeFailure(jobId, 'cancelled')
    return result
  }

  async function cancelJobs(jobIds: string[]) {
    const result = await api.cancelJobs(jobIds)
    for (const jobId of result?.cancelled ?? []) {
      runImageOutput.observeFailure(jobId, 'cancelled')
    }
  }

  const deleteTask = async (task: TaskItemImpl) => {
    await api.deleteItem(task.apiTaskType, task.jobId)
    await update()
  }
  return {
    runningTasks,
    pendingTasks,
    heldTasks,
    historyTasks,
    hasFetchedHistorySnapshot,
    maxHistoryItems,
    isLoading,
    tasks,
    flatTasks,
    lastJobHistoryPriority,
    hasPendingTasks,
    activeJobsCount,
    update,
    updateFresh,
    clear,
    cancelJob,
    cancelJobs,
    delete: deleteTask
  }
})
export const useQueuePendingTaskCountStore = defineStore(
  'queuePendingTaskCount',
  {
    state: () => ({
      count: 0
    }),
    actions: {
      update(e: CustomEvent<StatusWsMessageStatus | null>) {
        const queueRemaining = e.detail?.exec_info?.queue_remaining
        if (queueRemaining != null) this.count = queueRemaining
      }
    }
  }
)
export const useQueueUIStore = defineStore('queueUIStore', () => {
  const settingStore = useSettingStore()
  const isOverlayExpanded = computed({
    get: () => settingStore.get('Comfy.Queue.History.Expanded'),
    set: (value) => settingStore.set('Comfy.Queue.History.Expanded', value)
  })
  function toggleOverlay() {
    isOverlayExpanded.value = !isOverlayExpanded.value
  }
  return { isOverlayExpanded, toggleOverlay }
})
