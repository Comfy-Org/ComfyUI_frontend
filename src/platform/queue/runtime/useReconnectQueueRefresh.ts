import { tryNormalizeNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { Semaphore, delay, partition, withTimeout } from 'es-toolkit'
import { onScopeDispose, watch } from 'vue'

import { t } from '@/i18n'
import { JobNotFoundError } from '@comfyorg/api-client/jobs/fetchJobs'
import { zJobExecutionMetaEntry } from '@comfyorg/api-client/jobs/jobTypes'
import type {
  ExecutionError,
  JobDetail
} from '@comfyorg/api-client/jobs/jobTypes'
import { api } from '@/scripts/api'
import { useExecutionStore } from '@/stores/executionStore'
import type { QueuedJob } from '@/stores/executionStore'
import { useJobPreviewStore } from '@/stores/jobPreviewStore'
import type { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { currentQueueScope } from '@/platform/queue/services/queueScope'

type JobId = JobDetail['id']
type TaskOutput = TaskItemImpl['outputs']
type EndedStatus = Extract<
  JobDetail['status'],
  'completed' | 'failed' | 'cancelled'
>

type JobOutcome =
  | {
      state: 'ended'
      status: EndedStatus
      outputs?: TaskOutput
      displayNodes?: Map<string, string>
      executionError?: ExecutionError
      timestamp: number
    }
  | { state: 'live' }
  | { state: 'removed' }
  | { state: 'unknown' }

const DETAIL_TIMEOUT_MS = 5_000
const DETAIL_RETRY_DELAY_MS = 1_000
const DETAIL_CONCURRENCY = 4
const MAX_COMPLETION_LOOKUPS = 3

function unknownExecutionError(): ExecutionError {
  return {
    node_id: '',
    node_type: '',
    exception_message: t('errorDialog.executionFailedWhileDisconnected'),
    exception_type: '',
    traceback: []
  }
}

function ownDisplayNode(node: string, metaEntry: unknown) {
  const entry = zJobExecutionMetaEntry.safeParse(metaEntry)
  if (!entry.success || !entry.data.display_node) return null
  const { node_id: metaNode = node, display_node: displayNode } = entry.data
  return metaNode === node ? tryNormalizeNodeExecutionId(displayNode) : null
}

/**
 * Returns the handler for the `reconnected` api event.
 */
export function useReconnectQueueRefresh({ observeQueue = false } = {}) {
  const queueStore = useQueueStore()
  const executionStore = useExecutionStore()
  const detailRequests = new Semaphore(DETAIL_CONCURRENCY)
  const incompleteCompletions = new Map<JobId, number>()
  let inFlight: Promise<void> | null = null
  let reconnects = 0
  let disposed = false
  let scopeGeneration = 0
  type QueueCheck = {
    followedIds: ReadonlySet<JobId>
    activeIds: Set<JobId>
    heldIds: Promise<ReadonlySet<JobId> | undefined>
  }
  let pendingCheck: QueueCheck | undefined
  let observing: Promise<void> | undefined
  const activeRequests = new Set<AbortController>()
  watch(
    currentQueueScope,
    () => {
      scopeGeneration++
      pendingCheck = undefined
      incompleteCompletions.clear()
      for (const request of activeRequests) request.abort()
    },
    { flush: 'sync' }
  )
  const isCurrent = (generation: number) =>
    !disposed && generation === scopeGeneration
  // Read through calls: awaits let disposal and recovery change these.
  const isDisposed = () => disposed
  const isRecovering = () => inFlight !== null
  const hasPendingCheck = () => pendingCheck !== undefined

  function queuedJob(jobId: JobId): QueuedJob | undefined {
    return executionStore.queuedJobs[jobId]
  }

  async function fetchDetail(
    jobId: JobId,
    generation: number
  ): Promise<JobDetail | 'removed' | undefined> {
    await detailRequests.acquire()
    const request = new AbortController()
    try {
      if (!isCurrent(generation)) return undefined
      activeRequests.add(request)
      return await withTimeout(
        () => api.getJobDetail(jobId, request.signal, { reportMissing: true }),
        DETAIL_TIMEOUT_MS
      )
    } catch (error) {
      request.abort()
      if (error instanceof JobNotFoundError) return 'removed'
      return undefined
    } finally {
      activeRequests.delete(request)
      detailRequests.release()
    }
  }

  function outcomeTimestamp(
    detail: JobDetail | undefined,
    historyTask: TaskItemImpl | undefined
  ) {
    const detailTimestamp = detail?.execution_end_time
    if (detailTimestamp != null) return detailTimestamp
    return historyTask?.executionEndTimestamp ?? Date.now()
  }

  function historyPreviewOutputs(historyTask: TaskItemImpl | undefined) {
    if (!historyTask || historyTask.outputsCount !== 1) return undefined
    if (historyTask.job.preview_output?.mediaType === 'text') return undefined
    return historyTask.outputs
  }

  function displayNodesOf(detail: JobDetail | undefined) {
    const meta = detail?.execution_meta
    if (meta == null || typeof meta !== 'object' || Array.isArray(meta)) {
      return undefined
    }
    const displayNodes = new Map<string, string>()
    for (const [node, entry] of Object.entries(meta)) {
      const displayNode = ownDisplayNode(node, entry)
      if (displayNode) displayNodes.set(node, displayNode)
    }
    return displayNodes
  }

  function completedOutcome(
    detail: JobDetail | undefined,
    historyTask: TaskItemImpl | undefined
  ): JobOutcome {
    const outputs = detail?.outputs ?? historyPreviewOutputs(historyTask)
    if (!detail && !outputs) return { state: 'unknown' }
    return {
      state: 'ended',
      status: 'completed',
      outputs,
      displayNodes: displayNodesOf(detail),
      timestamp: outcomeTimestamp(detail, historyTask)
    }
  }

  function nonCompletedOutcome(
    status: Exclude<EndedStatus, 'completed'>,
    detail: JobDetail | undefined,
    historyTask: TaskItemImpl | undefined
  ): JobOutcome {
    return {
      state: 'ended',
      status,
      executionError:
        detail?.execution_error ?? historyTask?.executionError ?? undefined,
      timestamp: outcomeTimestamp(detail, historyTask)
    }
  }

  function classifyJobOutcome(
    detail: JobDetail | undefined,
    historyTask: TaskItemImpl | undefined
  ): JobOutcome {
    switch (detail?.status ?? historyTask?.status) {
      case 'pending':
      case 'in_progress':
        return { state: 'live' }
      case 'completed':
        return completedOutcome(detail, historyTask)
      case 'failed':
        return nonCompletedOutcome('failed', detail, historyTask)
      case 'cancelled':
        return nonCompletedOutcome('cancelled', detail, historyTask)
      default:
        return { state: 'unknown' }
    }
  }

  async function readOutcome(
    jobId: JobId,
    historyTask: TaskItemImpl | undefined,
    generation: number
  ): Promise<JobOutcome> {
    const result = await fetchDetail(jobId, generation)
    if (result !== 'removed') return classifyJobOutcome(result, historyTask)
    if (historyTask) return classifyJobOutcome(undefined, historyTask)
    return { state: 'removed' }
  }

  async function jobOutcome(
    jobId: JobId,
    historyTask: TaskItemImpl | undefined,
    retryUnknown: boolean,
    generation: number
  ): Promise<JobOutcome> {
    let outcome = await readOutcome(jobId, historyTask, generation)
    if (outcome.state === 'unknown' && retryUnknown && isCurrent(generation)) {
      await delay(DETAIL_RETRY_DELAY_MS)
      if (isCurrent(generation)) {
        outcome = await readOutcome(jobId, historyTask, generation)
      }
    }
    return outcome
  }

  function replayOutputs(
    jobId: JobId,
    outputs: TaskOutput,
    displayNodes: Map<string, string> | undefined
  ) {
    const frames = Object.entries(outputs).map(([node, output]) => ({
      node,
      output,
      displayNode: displayNodes?.get(node) ?? node
    }))
    const [own, expanded] = partition(
      frames,
      ({ node, displayNode }) => node === displayNode
    )
    for (const { node, output, displayNode } of [...own, ...expanded]) {
      api.dispatchCustomEvent('executed', {
        node,
        display_node: displayNode,
        output,
        prompt_id: jobId
      })
    }
  }

  function dispatchSuccess(jobId: JobId, timestamp: number) {
    api.dispatchCustomEvent('execution_success', {
      prompt_id: jobId,
      timestamp
    })
  }

  function dispatchInterrupted(
    jobId: JobId,
    timestamp: number,
    error: ExecutionError | undefined
  ) {
    api.dispatchCustomEvent('execution_interrupted', {
      prompt_id: jobId,
      timestamp,
      node_id: error?.node_id ?? '',
      node_type: error?.node_type ?? '',
      executed: error?.executed ?? []
    })
  }

  function dispatchError(
    jobId: JobId,
    timestamp: number,
    error: ExecutionError | undefined
  ) {
    const normalizedError = error ?? unknownExecutionError()
    api.dispatchCustomEvent('execution_error', {
      prompt_id: jobId,
      timestamp,
      node_id: normalizedError.node_id,
      node_type: normalizedError.node_type,
      executed: normalizedError.executed ?? [],
      exception_message: normalizedError.exception_message,
      exception_type: normalizedError.exception_type,
      traceback: normalizedError.traceback,
      current_inputs: normalizedError.current_inputs,
      current_outputs: normalizedError.current_outputs,
      node_errors: normalizedError.node_errors
    })
  }

  function dispatchTerminal(jobId: JobId, outcome: JobOutcome) {
    if (outcome.state !== 'ended') return
    if (outcome.status === 'completed') {
      dispatchSuccess(jobId, outcome.timestamp)
      return
    }

    const error = outcome.executionError
    if (
      outcome.status === 'cancelled' ||
      error?.exception_type === 'InterruptProcessingException'
    ) {
      dispatchInterrupted(jobId, outcome.timestamp, error)
      return
    }
    dispatchError(jobId, outcome.timestamp, error)
  }

  function replayOutcome(jobId: JobId, outcome: JobOutcome) {
    if (outcome.state !== 'ended') return
    if (outcome.outputs) {
      replayOutputs(jobId, outcome.outputs, outcome.displayNodes)
    }
    dispatchTerminal(jobId, outcome)
  }

  async function readMissingJob(
    jobId: JobId,
    historyTask: TaskItemImpl | undefined,
    retryUnknown: boolean,
    generation: number
  ) {
    const job = queuedJob(jobId)
    const startedAt = job?.executionStartedAt
    const outcome = await jobOutcome(jobId, historyTask, retryUnknown, generation)
    return { jobId, job, startedAt, outcome, historyTask }
  }

  function completeAfterMissingOutputs(
    jobId: JobId,
    outcome: JobOutcome,
    historyTask: TaskItemImpl | undefined
  ) {
    if (outcome.state !== 'unknown' || historyTask?.status !== 'completed') {
      return false
    }
    useJobPreviewStore().clearPreview(jobId)
    const attempts = (incompleteCompletions.get(jobId) ?? 0) + 1
    if (attempts !== MAX_COMPLETION_LOOKUPS) {
      incompleteCompletions.set(jobId, attempts)
      return false
    }
    incompleteCompletions.delete(jobId)
    replayOutcome(jobId, {
      state: 'ended',
      status: 'completed',
      timestamp: outcomeTimestamp(undefined, historyTask)
    })
    return true
  }

  function applyMissingJob(
    {
      jobId,
      job,
      startedAt,
      outcome,
      historyTask
    }: Awaited<ReturnType<typeof readMissingJob>>,
    activeJobIds: Set<JobId>
  ) {
    const current = queuedJob(jobId)
    if (current !== job || queueStore.queueSnapshot?.activeIds.has(jobId)) {
      activeJobIds.add(jobId)
      return false
    }
    if (outcome.state === 'ended') {
      incompleteCompletions.delete(jobId)
      replayOutcome(jobId, outcome)
      return false
    }
    if (
      outcome.state === 'removed' &&
      current?.executionStartedAt === startedAt
    ) {
      incompleteCompletions.delete(jobId)
      return true
    }
    if (completeAfterMissingOutputs(jobId, outcome, historyTask)) return false
    activeJobIds.add(jobId)
    return false
  }

  /**
   * A job the same queue update read as budget-held has not left the queue,
   * so it needs no detail lookup until a later read stops listing it.
   */
  function addHeldJobs(
    activeIds: Set<JobId>,
    heldIds: ReadonlySet<JobId> | undefined
  ) {
    for (const id of heldIds ?? []) activeIds.add(id)
  }

  async function reconcileMissingJobs(
    followedIds: ReadonlySet<JobId>,
    activeJobIds: Set<JobId>,
    {
      retryUnknown,
      heldIds
    }: {
      retryUnknown: boolean
      heldIds: Promise<ReadonlySet<JobId> | undefined> | undefined
    }
  ) {
    const generation = scopeGeneration
    const scope = currentQueueScope()
    const held = await heldIds
    if (!isCurrent(generation)) return
    addHeldJobs(activeJobIds, held)
    const followed = executionStore.followedJobIdsForScope(scope)
    const leftQueue = [...followedIds].filter(
      (jobId) => followed.has(jobId) && !activeJobIds.has(jobId)
    )
    const historyByJobId = new Map(
      queueStore.historyTasks.map((task) => [task.jobId, task])
    )
    const outcomes = await Promise.all(
      leftQueue.map((jobId) =>
        readMissingJob(jobId, historyByJobId.get(jobId), retryUnknown, generation)
      )
    )

    if (!isCurrent(generation)) return
    const stillFollowed = executionStore.followedJobIdsForScope(scope)
    for (const id of incompleteCompletions.keys()) {
      if (!stillFollowed.has(id)) incompleteCompletions.delete(id)
    }
    const removed: JobId[] = []
    for (const outcome of outcomes) {
      if (!stillFollowed.has(outcome.jobId)) continue
      if (applyMissingJob(outcome, activeJobIds)) removed.push(outcome.jobId)
    }
    executionStore.forgetFinishedJobs(removed)
  }

  async function drainQueueChecks() {
    if (observing || inFlight || disposed || !pendingCheck) return
    observing = (async () => {
      while (pendingCheck && !isDisposed() && !isRecovering()) {
        const check = pendingCheck
        pendingCheck = undefined
        await reconcileMissingJobs(check.followedIds, check.activeIds, {
          retryUnknown: false,
          heldIds: check.heldIds
        })
      }
    })()
    try {
      await observing
    } finally {
      observing = undefined
      if (hasPendingCheck() && !isDisposed() && !isRecovering()) {
        await drainQueueChecks()
      }
    }
  }

  if (observeQueue) {
    onScopeDispose(() => {
      disposed = true
      pendingCheck = undefined
      for (const request of activeRequests) request.abort()
    })

    watch(
      () => queueStore.queueSnapshot,
      async (snapshot, previous) => {
        if (!snapshot) return
        // Keep candidates from a coalesced check even if a later truncated
        // snapshot cannot establish whether those jobs have left the queue.
        const followedIds = new Set([
          ...(pendingCheck?.followedIds ?? []),
          ...[...snapshot.followedIds].filter(
            (jobId) =>
              snapshot.complete ||
              (previous?.scopeGeneration === snapshot.scopeGeneration &&
                previous.activeIds.has(jobId))
          )
        ])
        pendingCheck = {
          followedIds,
          activeIds: new Set(snapshot.activeIds),
          heldIds: snapshot.heldIds
        }
        await drainQueueChecks()
      }
    )
  }

  async function refresh() {
    const generation = scopeGeneration
    const followed = executionStore.followedJobIdsForScope()
    await queueStore.updateFresh()
    if (!isCurrent(generation)) return
    const activeJobIds = new Set([
      ...queueStore.runningTasks.map((t) => t.jobId),
      ...queueStore.pendingTasks.map((t) => t.jobId)
    ])
    await reconcileMissingJobs(followed, activeJobIds, {
      retryUnknown: true,
      heldIds: queueStore.queueSnapshot?.heldIds
    })
    if (!isCurrent(generation)) return
    const currentJobId = executionStore.activeJobId
    if (!currentJobId || followed.has(currentJobId)) {
      executionStore.clearActiveJobIfStale(activeJobIds)
    }
  }

  async function refreshUntilSettled() {
    let handled: number
    do {
      handled = reconnects
      await refresh()
    } while (!isDisposed() && handled !== reconnects)
  }

  return async function refreshOnReconnect() {
    if (disposed) return
    reconnects += 1
    if (inFlight) return inFlight
    // Reconnect recovery and ordinary queue reconciliation must not replay
    // the same terminal outcome concurrently. A fresh snapshot follows the
    // outstanding check; newer snapshots are coalesced while reconnecting.
    inFlight = (async () => {
      if (observing) await observing
      if (!isDisposed()) await refreshUntilSettled()
    })().finally(() => {
      inFlight = null
    })
    try {
      await inFlight
    } finally {
      await drainQueueChecks()
    }
  }
}
