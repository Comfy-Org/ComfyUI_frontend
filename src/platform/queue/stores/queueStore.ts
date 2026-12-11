import { defineStore } from 'pinia'
import { isEqual, sortBy } from 'es-toolkit'
import { computed, ref, shallowRef, toValue, watch } from 'vue'
import {
  awaitWithAbort,
  createTimeoutSignal
} from '@comfyorg/api-client/abortSignal'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { JobsAuthSuppressedError } from '@comfyorg/api-client/jobs/jobsAuthBackoff'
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
import { currentQueueScope } from '@/platform/queue/services/queueScope'

function reconcileTaskItems(
  current: TaskItemImpl[],
  jobs: readonly JobListItem[]
): TaskItemImpl[] {
  const currentById = new Map(current.map((task) => [task.jobId, task]))
  const next = jobs.map((job) => {
    const task = currentById.get(job.id)
    return task && isEqual(task.job, job) ? task : new TaskItemImpl(job)
  })
  return next.length === current.length &&
    next.every((task, index) => task === current[index])
    ? current
    : next
}

export const useQueueStore = defineStore('queue', () => {
  const runningTasks = shallowRef<TaskItemImpl[]>([])
  const pendingTasks = shallowRef<TaskItemImpl[]>([])
  const heldTasks = shallowRef<TaskItemImpl[]>([])
  const historyTasks = shallowRef<TaskItemImpl[]>([])
  const queueSnapshot = shallowRef<{
    activeIds: ReadonlySet<string>
    followedIds: ReadonlySet<string>
    complete: boolean
    scopeGeneration: number
    /** Budget-held jobs from the read started with this snapshot, if it succeeds. */
    heldIds: Promise<ReadonlySet<string> | undefined>
  }>()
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
  let scopeGeneration = 0
  watch(
    currentQueueScope,
    () => {
      scopeGeneration++
      queueSnapshot.value = undefined
      runningTasks.value = []
      pendingTasks.value = []
      historyTasks.value = []
      heldSnapshot = []
      heldTasks.value = []
      hasFetchedHistorySnapshot.value = false
      if (updateState.inFlight) updateState.dirty = true
    },
    { flush: 'sync' }
  )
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
    if (!isAbortError(error) && !(error instanceof JobsAuthSuppressedError)) {
      console.error(label, error)
    }
  }
  type HeldRead = Promise<ReadonlySet<string> | undefined>
  // Callers coalesced into an in-flight read receive the follow-up read,
  // which starts after their request and so reflects it.
  let followUpHeldRead:
    | { promise: HeldRead; resolve: (read: HeldRead) => void }
    | undefined
  function awaitFollowUpHeldRead(): HeldRead {
    if (!followUpHeldRead) {
      let resolve!: (read: HeldRead) => void
      const promise: HeldRead = new Promise((done) => {
        resolve = done
      })
      followUpHeldRead = { promise, resolve }
    }
    return followUpHeldRead.promise
  }
  async function refreshHeldTasks(): HeldRead {
    if (heldRefresh.inFlight) {
      heldRefresh.dirty = true
      return awaitFollowUpHeldRead()
    }
    heldRefresh.inFlight = true
    heldRefresh.dirty = false
    const generation = scopeGeneration
    try {
      const held = await api.getHeldJobs()
      if (generation !== scopeGeneration) return undefined
      heldSnapshot = held.map((job) => new TaskItemImpl(job))
      applyHeldSnapshot()
      return new Set(held.map((job) => job.id))
    } catch (error) {
      if (generation === scopeGeneration) {
        logFetchFailure('Failed to fetch held jobs:', error)
      }
      return undefined
    } finally {
      heldRefresh.inFlight = false
      if (hasSkippedHeldRefresh()) {
        const followUp = followUpHeldRead
        followUpHeldRead = undefined
        const read = refreshHeldTasks()
        followUp?.resolve(read)
      }
    }
  }
  async function fetchQueueAndHistory() {
    updateState.inFlight = true
    updateState.dirty = false
    isLoading.value = true
    const executionStore = useExecutionStore()
    const generation = scopeGeneration
    const scope = currentQueueScope()
    const followedIds = executionStore.followedJobIdsForScope(scope)
    try {
      const includeHeld = flags.workspaceBudgetsHardCapsEnabled
      const heldIds = includeHeld
        ? refreshHeldTasks()
        : Promise.resolve(undefined)
      const [queueResult, historyResult] = await Promise.allSettled([
        api.getQueue({ throwOnError: true, includeCompleteness: true }),
        api.getHistory(maxHistoryItems.value, { throwOnError: true })
      ])

      if (generation !== scopeGeneration) return

      if (queueResult.status === 'fulfilled') {
        const queue = queueResult.value
        runningTasks.value = reconcileTaskItems(
          runningTasks.value,
          queue.Running
        )
        pendingTasks.value = reconcileTaskItems(
          pendingTasks.value,
          queue.Pending
        )

        const appearedTasks = [...pendingTasks.value, ...runningTasks.value]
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
        if (queue.complete === true) {
          executionStore.pruneInactiveJobWorkflowIds(activeJobIds, scope)
        }
        if (queue.complete !== false) {
          executionStore.reconcileInitializingJobs(
            new Set(sortBy(queue.Pending, ['create_time']).map((j) => j.id))
          )
          useJobModelDownloadStore().reconcileActiveJobs(activeJobIds)
        }
        queueSnapshot.value = {
          activeIds: activeJobIds,
          followedIds,
          complete: queue.complete === true,
          scopeGeneration: generation,
          heldIds
        }
      } else {
        logFetchFailure('Failed to fetch queue:', queueResult.reason)
      }

      if (historyResult.status === 'fulfilled') {
        const sortedHistory = [...historyResult.value]
          .sort((a, b) => b.create_time - a.create_time)
          .slice(0, toValue(maxHistoryItems))

        historyTasks.value = reconcileTaskItems(
          historyTasks.value,
          sortedHistory
        )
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
  function trackQueueClear(response: Promise<boolean>) {
    const confirmation = awaitWithAbort(response, createTimeoutSignal(5_000))
    runImageOutput.reconcileQueueClear(confirmation, async (jobId) => {
      const signal = createTimeoutSignal(5_000)
      const status = await awaitWithAbort(
        api.getJobStatus(jobId, signal),
        signal
      )
      if (status === 'cancelled') return status
      if (status === undefined || (!isCloud && status === 'not_found'))
        return 'unknown'
    })
  }

  const clear = async (
    targets: ('queue' | 'history')[] = ['queue', 'history']
  ) => {
    const pendingJobIds = pendingTasks.value.map((task) => task.jobId)
    const results = await Promise.all(
      targets.map(async (type) => {
        const response = Promise.resolve().then(() => api.clearItems(type))
        if (type === 'queue') trackQueueClear(response)
        return { type, cleared: await response }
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
    queueSnapshot,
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
