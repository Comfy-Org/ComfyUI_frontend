import type {
  ExecutedWsMessage,
  ExecutionCachedWsMessage,
  ExecutionErrorWsMessage,
  ExecutionInterruptedWsMessage,
  ExecutionStartWsMessage,
  ExecutionSuccessWsMessage,
  ExecutionWarningWsMessage,
  JobId,
  NodeExecutionOutput,
  NodeProgressState,
  ProgressStateWsMessage,
  ProgressTextWsMessage,
  ProgressWsMessage,
} from '@comfyorg/api-client/executionTypes'
import type { NodeError } from '@comfyorg/api-client/types'
import type { AppMode } from '@comfyorg/graph-model/appMode'
import { isAppModeValue } from '@comfyorg/graph-model/appMode'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { tryNormalizeNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { zeroUuid } from '@comfyorg/graph-model/uuid'
import type {
  ComfyApiWorkflow,
  WorkflowId,
} from '@comfyorg/graph-model/workflowSchema'
import { zComfyApiWorkflow } from '@comfyorg/graph-model/workflowSchema'
import type { zPromptOutputsSkippedData } from '@comfyorg/ingest-types/zod'
import { zQueueInfo } from '@comfyorg/ingest-types/zod'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type {
  ExecutionErrorMetadata,
  QueuedExecutionSnapshot,
  WorkflowExecutionContext,
  WorkflowExecutionFailureReason,
  WorkflowExecutionIntent,
} from '@comfyorg/telemetry/types'
import { createEventHook } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { z } from 'zod'

import { useAppMode } from '@/composables/useAppMode'
import { onGraphIntent } from '@/lib/litegraph/src/graphIntents'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { isCloud } from '@/platform/distribution/types'
import { useExtensionServiceAccess } from '@/platform/extensions/services/extensionServiceAccess'
import { runImageOutput } from '@/platform/telemetry/runImageOutput'
import { getQueuedExecutionSnapshot } from '@/platform/telemetry/utils/getExecutionContext'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { findLiveRootGraph } from '@/platform/workflow/management/workflowOwningRootGraph'
import { resolveAccountPrecondition } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import { EXECUTION_FAILED_CATALOG_ID } from '@/platform/workflowErrors/errorCatalog/catalogIds'
import { resolveRuntimeCatalogMatch } from '@/platform/workflowErrors/errorCatalog/runtimeErrorMatcher'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useJobPreviewStore } from '@/stores/jobPreviewStore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { findLast } from '@/utils/arrayUtil'
import {
  classifyCloudValidationError,
  normalizeRelayedNodeErrors,
} from '@/utils/executionErrorUtil'
import { executionIdToNodeLocatorId } from '@/utils/graphTraversalUtil'
import { mergeNodeOutput } from '@/utils/nodeOutputUtil'
import { createRafCoalescer } from '@/utils/rafBatch'

type PromptOutputsSkippedData = z.infer<typeof zPromptOutputsSkippedData>

const zRunningQueue = zQueueInfo.pick({ queue_running: true })

function findRunningPrompt(
  body: unknown,
  jobId: string,
): ComfyApiWorkflow | undefined {
  const queue = zRunningQueue.safeParse(body)
  if (!queue.success) return
  const item = queue.data.queue_running?.find((entry) => entry[1] === jobId)
  const prompt = zComfyApiWorkflow.safeParse(item?.[2])
  return prompt.success ? prompt.data : undefined
}

type RuntimeExecutionError = Omit<
  ExecutionErrorWsMessage,
  'node_id' | 'traceback'
> & {
  node_id?: ExecutionErrorWsMessage['node_id'] | null
  traceback?: ExecutionErrorWsMessage['traceback'] | null
}

interface ExecutionNodeInfo {
  title?: string | null
  type?: string | null
}

export interface QueuedJob {
  /**
   * The nodes that are queued to be executed. The key is the node id and the
   * value is a boolean indicating if the node has been executed.
   */
  nodes: Record<string, boolean>
  startTime?: number
  submissionAcceptedAt?: number
  executionStartedAt?: number
  outcomeTracked?: boolean
  workflowContext?: WorkflowExecutionContext
  workflowExecutionIntent?: WorkflowExecutionIntent
  /**
   * The workflow that is queued to be executed
   */
  workflow?: ComfyWorkflow
  /**
   * Queue-time node metadata keyed by execution ID.
   * This stays stable even if the user switches workflows or edits the canvas.
   */
  nodeLookup?: Record<string, ExecutionNodeInfo>
  loopIterations?: Record<string, number>
  outputs?: Partial<Record<string, NodeExecutionOutput | null>>
  /**
   * Share attribution snapshotted at queue time. Read this instead of
   * `workflow.shareId`, which can gain attribution after the job was queued.
   */
  shareId?: string
  /**
   * View-mode attribution snapshotted at queue time, so mode switches during
   * the run don't misattribute completion events.
   */
  viewMode?: AppMode
  isAppMode?: boolean
  executionSnapshot?: QueuedExecutionSnapshot | null
}

const PENDING_TELEMETRY_SETTLE_MS = 5_000

type PendingCompletionTelemetryPayload =
  | {
      kind: 'success'
      jobId: JobId
    }
  | {
      kind: 'error'
      metadata: ExecutionErrorMetadata
    }

type PendingCompletionTelemetry = PendingCompletionTelemetryPayload & {
  timer: ReturnType<typeof setTimeout>
}

const defaultWorkflowExecutionIntent: WorkflowExecutionIntent = {
  trigger_source: 'unknown',
}

function findRunningNode(nodes: Record<string, NodeProgressState>) {
  return Object.entries(nodes).find(([, node]) => node.state === 'running')
}

function runningNodeIds(nodes: Record<string, NodeProgressState>): string[] {
  return Object.entries(nodes)
    .filter(([, node]) => node.state === 'running')
    .map(([nodeId]) => nodeId)
}

/**
 * Updates the order in which a job's running nodes started: nodes that left
 * `running` drop out, newly running nodes go to the end.
 */
function nextRunningStartOrder(
  previous: readonly string[],
  nodes: Record<string, NodeProgressState>,
): string[] {
  const running = runningNodeIds(nodes)
  const runningSet = new Set(running)
  const kept = previous.filter((nodeId) => runningSet.has(nodeId))
  const keptSet = new Set(kept)
  return [...kept, ...running.filter((nodeId) => !keptSet.has(nodeId))]
}

/**
 * The node to show as "the" running node when several are running.
 *
 * Picks the one that started last. A lazy node (an If/else switch) can stay
 * `running` while the branch it asked for runs, and older backends report it
 * that way; the node that started after it is the one doing the work. Without
 * start order information, falls back to the first running node.
 */
function findPrimaryRunningNode(
  nodes: Record<string, NodeProgressState>,
  startOrder: readonly string[] = [],
): [string, NodeProgressState] | undefined {
  for (let i = startOrder.length - 1; i >= 0; i--) {
    const nodeId = startOrder[i]
    if (!Object.hasOwn(nodes, nodeId)) continue
    if (nodes[nodeId].state === 'running') return [nodeId, nodes[nodeId]]
  }
  return findRunningNode(nodes)
}

function lookupProgressNode(
  lookup: Record<string, ExecutionNodeInfo> | undefined,
  nodeId: string,
  state: NodeProgressState | undefined,
): ExecutionNodeInfo | null {
  if (!lookup) return null
  for (const id of [nodeId, state?.display_node_id, state?.real_node_id]) {
    if (id && Object.hasOwn(lookup, id)) return lookup[id]
  }
  return null
}

const LOOP_ITERATION_TEXT = /^Iteration \d+ \/ (\d+)$/

function loopCopyShare(
  copy: NodeProgressState,
  states: Record<string, NodeProgressState>,
  iterations: Record<string, number>,
): number {
  let share = 1
  let openerId = copy.parent_node_id
  while (openerId) {
    const count = Object.hasOwn(iterations, openerId) ? iterations[openerId] : 0
    if (!count) return 0
    share /= count
    openerId = states[openerId]?.parent_node_id
  }
  return share
}

function loopBodyProgress(
  states: Record<string, NodeProgressState>,
  iterations: Record<string, number>,
): Map<string, number> {
  const progress = new Map<string, number>()
  for (const copy of Object.values(states)) {
    const { display_node_id: displayId, parent_node_id: openerId } = copy
    if (copy.state !== 'finished' || !displayId || !openerId) continue
    if (displayId === (states[openerId]?.display_node_id ?? openerId)) continue
    const bodyId = String(displayId)
    const share = loopCopyShare(copy, states, iterations)
    progress.set(bodyId, Math.min(1, (progress.get(bodyId) ?? 0) + share))
  }
  return progress
}

function nodeFinishedRatio(states: Record<string, NodeProgressState>): number {
  const nodes = Object.values(states)
  if (nodes.length === 0) return 0
  return nodes.filter((n) => n.state === 'finished').length / nodes.length
}

function startedJobIdsByStart(jobs: Record<JobId, QueuedJob>): JobId[] {
  return Object.entries(jobs)
    .filter(([, job]) => job.executionStartedAt !== undefined)
    .sort(
      ([, a], [, b]) =>
        (a.executionStartedAt ?? 0) - (b.executionStartedAt ?? 0),
    )
    .map(([jobId]) => jobId)
}

function buildExecutionNodeLookup(
  promptOutput: ComfyApiWorkflow,
): Record<string, ExecutionNodeInfo> {
  return Object.fromEntries(
    Object.entries(promptOutput).map(([executionId, node]) => [
      executionId,
      {
        title: node._meta?.title ?? node.class_type,
        type: node.class_type,
      },
    ]),
  )
}

/**
 * Maximum number of job entries retained in {@link nodeProgressStatesByJob}.
 * When exceeded, the oldest entries (by insertion order) are evicted to
 * prevent unbounded memory growth in long-running sessions.
 */
export const MAX_PROGRESS_JOBS = 1000
const MAX_RUNNING_START_ORDER_JOBS = MAX_PROGRESS_JOBS * 2

export type WorkflowExecutionStatus = 'running' | 'completed' | 'failed'

interface WorkflowStatusUpdate {
  status: WorkflowExecutionStatus
  executionStartedAt?: number
  endTime?: number
  failureReason?: WorkflowExecutionFailureReason
  showStatus?: boolean
}

interface PendingExecutionError {
  detail: ExecutionErrorWsMessage
  endTime: number
}

export const WORKFLOW_STATUS_I18N_KEYS: Record<
  WorkflowExecutionStatus,
  string
> = {
  running: 'g.running',
  completed: 'g.completed',
  failed: 'g.failed',
}

export const useExecutionStore = defineStore('execution', () => {
  const workflowStore = useWorkflowStore()
  const executionErrorStore = useExecutionErrorStore()

  function showExecutionErrorIfViewed(
    rootGraphId: RootGraphId,
    detail: ExecutionErrorWsMessage,
  ) {
    if (useCanvasStore().rootGraphId === rootGraphId)
      useErrorOverlayStore().showExecutionError(rootGraphId, detail)
  }
  const { mode, isAppMode } = useAppMode()

  const clientId = ref<string | null>(null)
  const activeJobId = ref<JobId | null>(null)
  const queuedJobs = ref<Record<JobId, QueuedJob>>({})
  const jobReset = createEventHook<QueuedJob>()
  // This is the progress of all nodes in the currently executing workflow
  const nodeProgressStates = ref<Record<string, NodeProgressState>>({})
  const nodeProgressStatesByJob = ref<
    Record<JobId, Record<string, NodeProgressState>>
  >({})

  /**
   * Map of job ID to workflow file path in the current session.
   * Only populated for jobs that are queued in this browser tab.
   */
  const jobIdToSessionWorkflowPath = shallowRef<Map<JobId, string>>(new Map())
  const jobIdToWorkflowInstanceId = new Map<JobId, string>()

  const jobIdToStampedWorkflowId = new Map<JobId, string>()
  const MAX_STAMPED_WORKFLOW_ID_ENTRIES = 4000
  const unroutableJobIdsReported = new Set<JobId>()
  let jobIdsAtLoad: Set<JobId> | undefined

  const initializingJobIds = ref<Set<JobId>>(new Set())
  let initializationCheck: AbortController | undefined

  const workflowStatus = shallowRef<
    Map<ComfyWorkflow, WorkflowExecutionStatus>
  >(new Map())

  const jobIdToWorkflow = new Map<string, ComfyWorkflow>()
  const nonPageSubmittedJobIds = new Set<JobId>()

  // Buffers statuses arriving before storeJob attaches the workflow.
  // FIFO-capped to bound growth if a matching storeJob never fires.
  const pendingWorkflowStatusByJobId = new Map<string, WorkflowStatusUpdate>()
  const pendingExecutionErrorsByJobId = new Map<string, PendingExecutionError>()
  const pendingSkippedOutputsByJobId = new Map<
    string,
    Record<string, NodeError>
  >()
  const pendingCompletionTelemetryByJobId = new Map<
    JobId,
    PendingCompletionTelemetry
  >()
  let inFlightSubmissionCount = 0

  function bufferPendingWorkflowStatus(
    jobId: string,
    update: WorkflowStatusUpdate,
  ) {
    const existing = pendingWorkflowStatusByJobId.get(jobId)
    const executionStartedAt =
      update.executionStartedAt ??
      queuedJobs.value[jobId]?.executionStartedAt ??
      existing?.executionStartedAt
    bufferByJobId(pendingWorkflowStatusByJobId, jobId, {
      ...update,
      ...(executionStartedAt !== undefined && { executionStartedAt }),
    })
  }

  function bufferByJobId<T>(
    buffer: Map<string, T>,
    jobId: string,
    value: T,
  ): string[] {
    buffer.delete(jobId)
    buffer.set(jobId, value)
    const evicted: string[] = []
    while (buffer.size > MAX_PROGRESS_JOBS) {
      const oldest = buffer.keys().next().value
      if (oldest === undefined) break
      buffer.delete(oldest)
      evicted.push(oldest)
    }
    return evicted
  }

  function bufferPendingExecutionError(error: PendingExecutionError) {
    for (const evictedId of bufferByJobId(
      pendingExecutionErrorsByJobId,
      error.detail.prompt_id,
      error,
    )) {
      if (!(evictedId in queuedJobs.value) && !jobIdToWorkflow.has(evictedId)) {
        nonPageSubmittedJobIds.delete(evictedId)
      }
    }
  }

  function mutateStatus(
    mutator: (map: Map<ComfyWorkflow, WorkflowExecutionStatus>) => void,
  ) {
    const next = new Map(workflowStatus.value)
    mutator(next)
    workflowStatus.value = next
  }

  function applyWorkflowStatus(
    workflow: ComfyWorkflow,
    status: WorkflowExecutionStatus,
  ) {
    // A late terminal event can arrive after the tab closed; don't resurrect
    // an entry (which also pins the workflow ref) for a closed workflow.
    if (!workflowStore.isOpen(workflow)) return
    mutateStatus((m) => m.set(workflow, status))
  }

  function trackExecutionOutcome(
    jobId: string,
    { status, endTime, failureReason }: WorkflowStatusUpdate,
  ) {
    if (status === 'running' || endTime === undefined) return
    if (!(jobId in queuedJobs.value)) return
    const queuedJob = queuedJobs.value[jobId]
    const startTime = queuedJob.startTime
    const workflowExecutionIntent = queuedJob.workflowExecutionIntent
    if (
      queuedJob.outcomeTracked ||
      startTime === undefined ||
      workflowExecutionIntent === undefined
    )
      return

    queuedJob.outcomeTracked = true
    const metadata = {
      startTime,
      ...workflowExecutionIntent,
      ...(queuedJob.submissionAcceptedAt !== undefined && {
        submissionAcceptedAt: queuedJob.submissionAcceptedAt,
      }),
      ...(queuedJob.executionStartedAt !== undefined && {
        executionStartedAt: queuedJob.executionStartedAt,
      }),
      endTime,
      ...(queuedJob.workflowContext && {
        workflowContext: queuedJob.workflowContext,
      }),
    }
    const telemetry = useTelemetry()
    if (status === 'completed') {
      telemetry?.trackExecutionOutcome({
        ...metadata,
        success: true,
        failureReason: '',
      })
      return
    }
    telemetry?.trackExecutionOutcome({
      ...metadata,
      success: false,
      failureReason: failureReason ?? 'execution_failed',
    })
  }

  function setWorkflowStatus(jobId: string, update: WorkflowStatusUpdate) {
    const workflow = jobIdToWorkflow.get(jobId)
    if (!workflow) {
      bufferPendingWorkflowStatus(jobId, update)
      return
    }
    if (update.showStatus !== false) {
      applyWorkflowStatus(workflow, update.status)
    }
    trackExecutionOutcome(jobId, update)
  }

  function clearWorkflowStatus(workflow: ComfyWorkflow) {
    if (!workflowStatus.value.has(workflow)) return
    mutateStatus((m) => m.delete(workflow))
  }

  function getWorkflowStatus(
    workflow: ComfyWorkflow | undefined | null,
  ): WorkflowExecutionStatus | undefined {
    if (!workflow) return undefined
    return workflowStatus.value.get(workflow)
  }

  // Prune statuses for workflows that have been closed.
  watch(
    () => workflowStore.openWorkflows,
    (openWorkflows) => {
      if (workflowStatus.value.size === 0) return
      const openSet = new Set(openWorkflows)
      const filtered = new Map(
        [...workflowStatus.value].filter(([w]) => openSet.has(w)),
      )
      if (filtered.size !== workflowStatus.value.size) {
        workflowStatus.value = filtered
      }
    },
  )

  /**
   * Cache for executionIdToNodeLocatorId lookups.
   * Avoids redundant graph traversals during a single execution run.
   * Cleared at execution start and end to ensure fresh graph state.
   */
  const executionIdToLocatorCache = new Map<string, NodeLocatorId | undefined>()

  function cachedExecutionIdToLocator(
    executionId: string,
  ): NodeLocatorId | undefined {
    if (executionIdToLocatorCache.has(executionId)) {
      return executionIdToLocatorCache.get(executionId)
    }
    const locatorId = executionIdToNodeLocatorId(
      useApp().rootGraph,
      executionId,
    )
    executionIdToLocatorCache.set(executionId, locatorId)
    return locatorId
  }

  const mergeExecutionProgressStates = (
    currentState: NodeProgressState | undefined,
    newState: NodeProgressState,
  ): NodeProgressState => {
    if (currentState === undefined) {
      return newState
    }

    const mergedState = { ...currentState }
    if (mergedState.state === 'error') {
      return mergedState
    } else if (newState.state === 'running') {
      const newPerc = newState.max > 0 ? newState.value / newState.max : 0.0
      const oldPerc =
        mergedState.max > 0 ? mergedState.value / mergedState.max : 0.0
      if (
        mergedState.state !== 'running' ||
        oldPerc === 0.0 ||
        newPerc < oldPerc
      ) {
        mergedState.value = newState.value
        mergedState.max = newState.max
      }
      mergedState.state = 'running'
    }

    return mergedState
  }

  const nodeLocationProgressStates = computed<
    Record<NodeLocatorId, NodeProgressState>
  >(() => {
    const result: Record<NodeLocatorId, NodeProgressState> = {}

    const states = nodeProgressStates.value // Apparently doing this inside `Object.entries` causes issues
    for (const state of Object.values(states)) {
      const parts = String(state.display_node_id).split(':')
      for (let i = 0; i < parts.length; i++) {
        const executionId = parts.slice(0, i + 1).join(':')
        const locatorId = cachedExecutionIdToLocator(executionId)
        if (!locatorId) continue

        result[locatorId] = mergeExecutionProgressStates(
          result[locatorId],
          state,
        )
      }
    }

    return result
  })

  // Easily access all currently executing node IDs
  const executingNodeIds = computed<string[]>(() => {
    return Object.entries(nodeProgressStates.value)
      .filter(([_, state]) => state.state === 'running')
      .map(([nodeId, _]) => nodeId)
  })

  // @deprecated For backward compatibility - stores the primary executing node ID
  const executingNodeId = computed<string | null>(() => {
    const startOrder = activeJobId.value
      ? runningStartOrderByJob.get(activeJobId.value)
      : undefined
    return (
      findPrimaryRunningNode(nodeProgressStates.value, startOrder)?.[0] ?? null
    )
  })

  const uniqueExecutingNodeIdStrings = computed(
    () => new Set(executingNodeIds.value.map(String)),
  )

  const executingNode = computed<ExecutionNodeInfo | null>(() => {
    const nodeId = executingNodeId.value
    if (!nodeId) return null
    return lookupProgressNode(
      activeJob.value?.nodeLookup,
      nodeId,
      nodeProgressStates.value[nodeId],
    )
  })

  // This is the progress of the currently executing node (for backward compatibility)
  const progressByJob = ref<Record<JobId, ProgressWsMessage>>({})
  /**
   * Per job, running node ids in the order they started running. Updated as
   * each `progress_state` event arrives (before frame coalescing can drop an
   * intermediate snapshot). Not reactive: readers also depend on the reactive
   * progress states, which `applyProgressState` writes after this changes.
   */
  const runningStartOrderByJob = new Map<JobId, string[]>()
  const _executingNodeProgress = computed<ProgressWsMessage | null>(() =>
    activeJobId.value ? (progressByJob.value[activeJobId.value] ?? null) : null,
  )
  const executingNodeProgress = computed(() =>
    activeJobId.value ? executingNodeProgressForJob(activeJobId.value) : null,
  )

  const activeJob = computed<QueuedJob | undefined>(
    () => queuedJobs.value[activeJobId.value ?? ''],
  )

  const isIdle = computed<boolean>(() => !activeJobId.value)

  function executionProgressForJob(jobId: JobId): number {
    const job = Object.hasOwn(queuedJobs.value, jobId)
      ? queuedJobs.value[jobId]
      : undefined
    const states = nodeProgressStatesByJob.value[jobId] ?? {}
    const queued = Object.keys(job?.nodeLookup ?? {})
    if (!job || queued.length === 0) return nodeFinishedRatio(states)
    const loopProgress = loopBodyProgress(states, job.loopIterations ?? {})
    const nodeProgress = (id: string) =>
      job.nodes[id] || states[id]?.state === 'finished'
        ? 1
        : (loopProgress.get(id) ?? 0)
    return queued.reduce((sum, id) => sum + nodeProgress(id), 0) / queued.length
  }

  function executingNodeForJob(jobId: JobId): ExecutionNodeInfo | null {
    const running = findPrimaryRunningNode(
      nodeProgressStatesByJob.value[jobId] ?? {},
      runningStartOrderByJob.get(jobId),
    )
    if (!running || !Object.hasOwn(queuedJobs.value, jobId)) return null
    return lookupProgressNode(
      queuedJobs.value[jobId].nodeLookup,
      running[0],
      running[1],
    )
  }

  function executingNodeProgressForJob(jobId: JobId): number | null {
    if (!Object.hasOwn(progressByJob.value, jobId)) return null
    const progress = progressByJob.value[jobId]
    return progress.value / progress.max
  }

  const executionProgress = computed<number>(() =>
    activeJobId.value ? executionProgressForJob(activeJobId.value) : 0,
  )

  function bindExecutionEvents() {
    api.addEventListener('execution_start', handleExecutionStart)
    api.addEventListener('execution_cached', handleExecutionCached)
    api.addEventListener('execution_interrupted', handleExecutionInterrupted)
    api.addEventListener('execution_success', handleExecutionSuccess)
    api.addEventListener('executed', handleExecuted)
    api.addEventListener('progress', handleProgress)
    api.addEventListener('progress_state', handleProgressState)
    api.addEventListener('progress_text', handleProgressText)
    api.addEventListener('execution_warning', handleExecutionWarning)
    api.addEventListener('status', handleStatus)
    api.addEventListener('execution_error', handleExecutionError)
    api.addEventListener('prompt_outputs_skipped', handlePromptOutputsSkipped)
  }

  function unbindExecutionEvents() {
    api.removeEventListener('execution_start', handleExecutionStart)
    api.removeEventListener('execution_cached', handleExecutionCached)
    api.removeEventListener('execution_interrupted', handleExecutionInterrupted)
    api.removeEventListener('execution_success', handleExecutionSuccess)
    api.removeEventListener('executed', handleExecuted)
    api.removeEventListener('progress', handleProgress)
    api.removeEventListener('progress_state', handleProgressState)
    api.removeEventListener('progress_text', handleProgressText)
    api.removeEventListener('execution_warning', handleExecutionWarning)
    api.removeEventListener('status', handleStatus)
    api.removeEventListener('execution_error', handleExecutionError)
    api.removeEventListener(
      'prompt_outputs_skipped',
      handlePromptOutputsSkipped,
    )

    for (const jobId of pendingCompletionTelemetryByJobId.keys()) {
      settlePendingExecutionTelemetry(jobId)
    }
    for (const jobId of pendingExecutionErrorsByJobId.keys()) {
      if (!(jobId in queuedJobs.value) && !jobIdToWorkflow.has(jobId)) {
        nonPageSubmittedJobIds.delete(jobId)
      }
    }

    if (workflowStatus.value.size > 0) workflowStatus.value = new Map()
    pendingWorkflowStatusByJobId.clear()
    pendingExecutionErrorsByJobId.clear()
    pendingSkippedOutputsByJobId.clear()
    jobIdToWorkflow.clear()
    jobIdToStampedWorkflowId.clear()
    unroutableJobIdsReported.clear()

    cancelPendingProgressUpdates()
  }

  function routableWorkflowId(id: string | undefined): string | undefined {
    return !id || id === zeroUuid ? undefined : id
  }

  function rememberStampedWorkflowId(
    jobId: JobId,
    workflowId: string | undefined,
  ): void {
    const stamped = routableWorkflowId(workflowId)
    if (!stamped || jobIdToStampedWorkflowId.has(jobId)) return
    jobIdToStampedWorkflowId.set(jobId, stamped)
    while (jobIdToStampedWorkflowId.size > MAX_STAMPED_WORKFLOW_ID_ENTRIES) {
      const oldest = jobIdToStampedWorkflowId.keys().next().value
      if (oldest === undefined) break
      jobIdToStampedWorkflowId.delete(oldest)
    }
  }

  function ownershipByInstance(
    jobId: JobId,
    activeWorkflow: ComfyWorkflow,
  ): boolean | undefined {
    const ownerInstanceId = jobIdToWorkflowInstanceId.get(jobId)
    if (!ownerInstanceId || !activeWorkflow.instanceId) return
    return ownerInstanceId === activeWorkflow.instanceId
  }

  function ownershipByPath(
    jobId: JobId,
    activeWorkflow: ComfyWorkflow,
  ): boolean | undefined {
    const ownerPath = jobIdToSessionWorkflowPath.value.get(jobId)
    if (!ownerPath || !activeWorkflow.path) return
    return ownerPath === activeWorkflow.path
  }

  function recordJobIdsAtLoad(jobIds: Iterable<JobId>) {
    if (jobIdsAtLoad) return
    jobIdsAtLoad = new Set(jobIds)
    if (inFlightSubmissionCount === 0) {
      for (const id of jobIdsAtLoad) {
        if (queuedJobs.value[id]?.executionSnapshot === undefined) {
          nonPageSubmittedJobIds.add(id)
        }
      }
    }
  }

  function predatesLoad(jobId: JobId): boolean {
    return !jobIdsAtLoad || jobIdsAtLoad.has(jobId)
  }

  function ownershipByWorkflowId(
    jobId: JobId,
    activeWorkflow: ComfyWorkflow,
    workflowId: string | undefined,
  ): boolean | undefined {
    if (!predatesLoad(jobId)) return
    const activeGraphId = routableWorkflowId(serializedGraphId(activeWorkflow))
    const frameWorkflowId =
      routableWorkflowId(workflowId) ?? jobIdToStampedWorkflowId.get(jobId)
    if (!frameWorkflowId || !activeGraphId) return
    return frameWorkflowId === activeGraphId
  }

  function rememberStampAndCheckActiveWorkflow(
    jobId: JobId | undefined,
    workflowId?: string,
  ): boolean {
    return rememberStampAndResolveActiveOwnership(jobId, workflowId) ?? false
  }

  function rememberStampAndResolveActiveOwnership(
    jobId: JobId | undefined,
    workflowId?: string,
  ): boolean | undefined {
    if (!jobId) return false
    rememberStampedWorkflowId(jobId, workflowId)
    const activeWorkflow = workflowStore.activeWorkflow
    if (!activeWorkflow) return false
    return ownershipOf(jobId, activeWorkflow, workflowId)
  }

  function ownershipOf(
    jobId: JobId,
    workflow: ComfyWorkflow,
    workflowId?: string,
  ): boolean | undefined {
    return (
      ownershipByInstance(jobId, workflow) ??
      ownershipByPath(jobId, workflow) ??
      ownershipByWorkflowId(jobId, workflow, workflowId)
    )
  }

  function isJobOwnedBy(
    jobId: JobId,
    workflow: ComfyWorkflow,
    workflowId?: string,
  ): boolean {
    return ownershipOf(jobId, workflow, workflowId) ?? false
  }

  function reportUnroutableFrame(jobId: JobId): void {
    if (jobIdToStampedWorkflowId.has(jobId)) return
    if (unroutableJobIdsReported.has(jobId)) return
    if (unroutableJobIdsReported.size >= MAX_STAMPED_WORKFLOW_ID_ENTRIES) return
    unroutableJobIdsReported.add(jobId)
    useTelemetry()?.trackUnroutableJobFrame({
      predates_load: predatesLoad(jobId),
    })
  }

  function focusedJobFor(workflow: ComfyWorkflow): JobId | undefined {
    const activeId = activeJobId.value
    if (activeId && isJobOwnedBy(activeId, workflow)) return activeId
    return findLast(startedJobIdsByStart(queuedJobs.value), (jobId) =>
      isJobOwnedBy(jobId, workflow),
    )
  }

  function rememberStampAndCheckOutputOwner(
    jobId: JobId | undefined,
    workflowId?: string,
  ): boolean {
    const owned = rememberStampAndResolveActiveOwnership(jobId, workflowId)
    if (owned === undefined && jobId) reportUnroutableFrame(jobId)
    return owned === true && jobId === activeJobId.value
  }

  function setActiveJob(jobId: JobId | null) {
    const changed = activeJobId.value !== jobId
    if (changed) executionIdToLocatorCache.clear()
    activeJobId.value = jobId
    showActiveJobProgress()
    if (changed) showJobOutputs(jobId)
  }

  function showActiveJobProgress() {
    const jobId = activeJobId.value
    const shown =
      jobId && rememberStampAndCheckActiveWorkflow(jobId)
        ? (nodeProgressStatesByJob.value[jobId] ?? {})
        : {}
    nodeProgressStates.value = shown
    const rootGraphId = jobId && rootGraphIdForJob(jobId)
    if (rootGraphId)
      executionErrorStore.showNodeWarningsOfJob(rootGraphId, jobId)
    pruneNodeWarnings()
  }

  function markNonPageSubmittedIfObservedIdle(jobId: JobId) {
    if (
      inFlightSubmissionCount === 0 &&
      queuedJobs.value[jobId]?.executionSnapshot === undefined
    ) {
      nonPageSubmittedJobIds.add(jobId)
    }
  }

  function activateIfIdle(jobId: JobId) {
    queuedJobs.value[jobId] ??= { nodes: {} }
    markNonPageSubmittedIfObservedIdle(jobId)
    queuedJobs.value[jobId].executionStartedAt ??= performance.now()
    if (!activeJobId.value) setActiveJob(jobId)
  }

  function activateOverForeignJob(jobId: JobId) {
    const activeId = activeJobId.value
    if (!activeId || activeId === jobId) return
    if (rememberStampAndCheckActiveWorkflow(activeId)) return
    if (rememberStampAndCheckActiveWorkflow(jobId)) setActiveJob(jobId)
  }

  function handOffActiveJob() {
    const started = startedJobIdsByStart(queuedJobs.value)
    setActiveJob(
      findLast(started, (jobId) =>
        rememberStampAndCheckActiveWorkflow(jobId),
      ) ??
        started.at(-1) ??
        null,
    )
  }

  function handleExecutionStart(e: CustomEvent<ExecutionStartWsMessage>) {
    const jobId = e.detail.prompt_id
    queuedJobs.value[jobId] ??= { nodes: {} }
    markNonPageSubmittedIfObservedIdle(jobId)
    clearInitializationByJobId(jobId)

    if (!jobIdToSessionWorkflowPath.value.has(jobId)) {
      const workflow = queuedJobs.value[jobId]?.workflow
      if (workflow) {
        ensureSessionWorkflowPath(jobId, workflow.path, workflow.instanceId)
      }
    }
    queuedJobs.value[jobId].executionStartedAt ??= performance.now()
    setWorkflowStatus(jobId, {
      status: 'running',
      executionStartedAt: queuedJobs.value[jobId].executionStartedAt,
    })

    rememberStampedWorkflowId(jobId, e.detail.workflow_id)
    const rootGraphId = rootGraphIdForJob(jobId)
    if (rootGraphId)
      executionErrorStore.clearExecutionStartErrors(
        rootGraphId,
        queuedJobs.value[jobId].submissionAcceptedAt,
      )
    activateIfIdle(jobId)
    activateOverForeignJob(jobId)
    if (!queuedJobs.value[jobId].nodeLookup) void adoptRunningPrompt(jobId)
  }

  async function adoptRunningPrompt(jobId: JobId) {
    let prompt: ComfyApiWorkflow | undefined
    try {
      const res = await api.fetchApi('/queue')
      if (!res.ok) {
        reportQueueReadFailure(new Error(`GET /queue ${res.status}`), jobId)
        return
      }
      prompt = findRunningPrompt(await res.json(), jobId)
    } catch (cause) {
      reportQueueReadFailure(cause, jobId)
      return
    }
    if (!prompt || !Object.hasOwn(queuedJobs.value, jobId)) return
    const job = queuedJobs.value[jobId]
    if (job.nodeLookup) return
    job.nodes = {
      ...Object.fromEntries(Object.keys(prompt).map((id) => [id, false])),
      ...job.nodes,
    }
    job.nodeLookup = buildExecutionNodeLookup(prompt)
  }

  function reportQueueReadFailure(cause: unknown, jobId: JobId): void {
    reportError(cause, {
      surface: 'graph',
      errorType: 'warning_queue_read_failed_for_adopted_run',
      level: 'warning',
      context: { jobId },
    })
  }

  function handleExecutionCached(e: CustomEvent<ExecutionCachedWsMessage>) {
    const jobId = e.detail.prompt_id
    if (!(jobId in queuedJobs.value)) return
    markNonPageSubmittedIfObservedIdle(jobId)
    for (const n of e.detail.nodes) {
      queuedJobs.value[jobId].nodes[n] = true
    }
  }

  function handleExecutionInterrupted(
    e: CustomEvent<ExecutionInterruptedWsMessage>,
  ) {
    const jobId = e.detail.prompt_id
    pendingExecutionErrorsByJobId.delete(jobId)
    clearPendingCompletionTelemetry(jobId)
    setWorkflowStatus(jobId, {
      status: 'failed',
      endTime: performance.now(),
      failureReason: 'execution_interrupted',
      showStatus: false,
    })
    const workflow = jobIdToWorkflow.get(jobId)
    if (workflow) clearWorkflowStatus(workflow)
    clearInitializationByJobId(jobId)
    resetExecutionState(jobId)
  }

  function handleExecuted(e: CustomEvent<ExecutedWsMessage>) {
    const jobId = e.detail.prompt_id
    if (!(jobId in queuedJobs.value)) return
    markNonPageSubmittedIfObservedIdle(jobId)
    const queuedJob = queuedJobs.value[jobId]
    queuedJob.nodes[e.detail.node] = true
    recordJobOutput(queuedJob, e.detail)
  }

  function recordJobOutput(queuedJob: QueuedJob, detail: ExecutedWsMessage) {
    const outputs = (queuedJob.outputs ??= {})
    const executionId = detail.display_node || detail.node
    const existing = outputs[executionId]
    outputs[executionId] =
      detail.merge && existing && detail.output
        ? mergeNodeOutput(existing, detail.output)
        : detail.output
  }

  function forgetDetachedJobOutputs(rootGraph: LGraph) {
    for (const [jobId, job] of Object.entries(queuedJobs.value)) {
      const outputs = job.outputs
      if (!outputs || openWorkflowForJob(jobId)?.graph !== rootGraph) continue
      for (const id of Object.keys(outputs))
        if (!executionIdToNodeLocatorId(rootGraph, id)) delete outputs[id]
    }
  }

  onScopeDispose(
    onGraphIntent((intent) => {
      if (intent.type !== 'remove_node') return
      if (intent.graph.isRootGraph && !intent.node.isSubgraphNode()) return
      forgetDetachedJobOutputs(intent.graph.rootGraph)
    }),
  )

  function showJobOutputs(jobId: JobId | null | undefined) {
    const outputs = jobId ? queuedJobs.value[jobId]?.outputs : undefined
    if (!outputs || !rememberStampAndCheckActiveWorkflow(jobId ?? undefined))
      return
    const nodeOutputStore = useNodeOutputStore()
    for (const [id, output] of Object.entries(outputs)) {
      const executionId = tryNormalizeNodeExecutionId(id)
      if (executionId)
        nodeOutputStore.setNodeOutputsByExecutionId(executionId, output)
    }
    useExtensionServiceAccess().invokeExtensions(
      'onNodeOutputsUpdated',
      useApp().nodeOutputs,
    )
  }

  function toExecutionSnapshotFields(
    snapshot: QueuedExecutionSnapshot | null | undefined,
  ) {
    if (!snapshot) return {}
    return {
      ...(snapshot.is_template &&
        snapshot.workflow_name !== undefined && {
          workflow_name: snapshot.workflow_name,
        }),
      is_template: snapshot.is_template,
      is_app: snapshot.is_app,
      is_app_mode: snapshot.is_app_mode,
      ...(snapshot.search_id && { search_id: snapshot.search_id }),
      ...(snapshot.search_session_id && {
        search_session_id: snapshot.search_session_id,
      }),
    }
  }

  function emitExecutionSuccessTelemetry(
    jobId: JobId,
    queuedJob: QueuedJob | undefined,
  ) {
    if (!queuedJob) return
    const telemetry = useTelemetry()
    telemetry?.trackExecutionSuccess({
      jobId,
      ...toExecutionSnapshotFields(queuedJob.executionSnapshot),
    })
    if (queuedJob.shareId) {
      telemetry?.trackSharedWorkflowRun({
        job_id: jobId,
        share_id: queuedJob.shareId,
        view_mode: queuedJob.viewMode ?? mode.value,
        is_app_mode: queuedJob.isAppMode ?? isAppMode.value,
      })
    }
  }

  function clearPendingCompletionTelemetry(jobId: JobId) {
    const existing = pendingCompletionTelemetryByJobId.get(jobId)
    if (!existing) return
    clearTimeout(existing.timer)
    pendingCompletionTelemetryByJobId.delete(jobId)
  }

  function settlePendingExecutionTelemetry(jobId: JobId) {
    const pending = pendingCompletionTelemetryByJobId.get(jobId)
    if (!pending) return
    clearTimeout(pending.timer)
    pendingCompletionTelemetryByJobId.delete(jobId)
    switch (pending.kind) {
      case 'success':
        useTelemetry()?.trackExecutionSuccess({ jobId: pending.jobId })
        return
      case 'error':
        useTelemetry()?.trackExecutionError(pending.metadata)
        return
      default: {
        const exhaustive: never = pending
        return exhaustive
      }
    }
  }

  function deferCompletionTelemetry(
    jobId: JobId,
    payload: PendingCompletionTelemetryPayload,
  ) {
    clearPendingCompletionTelemetry(jobId)
    const timer = setTimeout(() => {
      settlePendingExecutionTelemetry(jobId)
    }, PENDING_TELEMETRY_SETTLE_MS)
    pendingCompletionTelemetryByJobId.set(jobId, { ...payload, timer })
    while (pendingCompletionTelemetryByJobId.size > MAX_PROGRESS_JOBS) {
      const oldestJobId = pendingCompletionTelemetryByJobId.keys().next().value
      if (oldestJobId === undefined) break
      settlePendingExecutionTelemetry(oldestJobId)
    }
  }

  function flushPendingCompletionTelemetry(
    jobId: JobId,
    queuedJob: QueuedJob,
  ): boolean {
    const pending = pendingCompletionTelemetryByJobId.get(jobId)
    if (!pending) return false
    clearTimeout(pending.timer)
    pendingCompletionTelemetryByJobId.delete(jobId)
    switch (pending.kind) {
      case 'success':
        emitExecutionSuccessTelemetry(jobId, queuedJob)
        return true
      case 'error':
        useTelemetry()?.trackExecutionError({
          ...pending.metadata,
          ...toExecutionSnapshotFields(queuedJob.executionSnapshot),
        })
        return true
      default: {
        const exhaustive: never = pending
        return exhaustive
      }
    }
  }

  function beginQueueSubmission() {
    inFlightSubmissionCount += 1
  }

  function endQueueSubmission() {
    if (inFlightSubmissionCount === 0) return
    inFlightSubmissionCount -= 1
    if (inFlightSubmissionCount === 0) {
      for (const jobId of pendingCompletionTelemetryByJobId.keys()) {
        settlePendingExecutionTelemetry(jobId)
      }
    }
  }

  function shouldDeferCompletionTelemetry(jobId: JobId): boolean {
    return (
      inFlightSubmissionCount > 0 &&
      queuedJobs.value[jobId]?.executionSnapshot === undefined &&
      !nonPageSubmittedJobIds.has(jobId)
    )
  }

  function handleExecutionSuccess(e: CustomEvent<ExecutionSuccessWsMessage>) {
    const jobId = e.detail.prompt_id
    pendingExecutionErrorsByJobId.delete(jobId)
    setWorkflowStatus(jobId, {
      status: 'completed',
      endTime: performance.now(),
    })
    const queuedJob = queuedJobs.value[jobId]
    if (jobId in queuedJobs.value) {
      if (shouldDeferCompletionTelemetry(jobId)) {
        deferCompletionTelemetry(jobId, { kind: 'success', jobId })
      } else {
        emitExecutionSuccessTelemetry(jobId, queuedJob)
      }
    }
    resetExecutionState(jobId)
  }

  function handleExecutionWarning(e: CustomEvent<ExecutionWarningWsMessage>) {
    const { prompt_id: jobId, workflow_id: workflowId, node, text } = e.detail
    rememberStampedWorkflowId(jobId, workflowId)
    activateIfIdle(jobId)
    activateOverForeignJob(jobId)
    executionErrorStore.recordNodeWarning(jobId, String(node), text)
  }

  function pruneNodeWarnings() {
    executionErrorStore.pruneNodeWarnings((jobId) => jobId in queuedJobs.value)
  }

  /**
   * Evicts the oldest entries from {@link nodeProgressStatesByJob} when the
   * map exceeds {@link MAX_PROGRESS_JOBS}, preventing unbounded memory
   * growth in long-running sessions.
   *
   * Relies on ES2015+ object key insertion order: the first keys returned
   * by `Object.keys` are the oldest entries.
   *
   * @example
   * ```ts
   * // Given 105 entries, evicts the 5 oldest:
   * evictOldProgressJobs()
   * Object.keys(nodeProgressStatesByJob.value).length // => 100
   * ```
   */
  function evictOldProgressJobs() {
    const current = nodeProgressStatesByJob.value
    const keys = Object.keys(current)
    if (keys.length <= MAX_PROGRESS_JOBS) return

    const pruned: Record<string, Record<string, NodeProgressState>> = {}
    const keysToKeep = keys.slice(keys.length - MAX_PROGRESS_JOBS)
    for (const key of keysToKeep) {
      pruned[key] = current[key]
    }
    nodeProgressStatesByJob.value = pruned
  }

  const pendingProgressStatesByJob = new Map<JobId, ProgressStateWsMessage>()
  const progressStateCoalescer = createRafCoalescer<null>(() => {
    const updates = [...pendingProgressStatesByJob.values()]
    pendingProgressStatesByJob.clear()
    for (const detail of updates) applyProgressState(detail)
  }, 'raf:progress_state')

  function handleProgressState(e: CustomEvent<ProgressStateWsMessage>) {
    const jobId = e.detail.prompt_id
    if (findRunningNode(e.detail.nodes)) {
      rememberStampedWorkflowId(jobId, e.detail.workflow_id)
      activateIfIdle(jobId)
      activateOverForeignJob(jobId)
    }
    const startOrder = nextRunningStartOrder(
      runningStartOrderByJob.get(jobId) ?? [],
      e.detail.nodes,
    )
    runningStartOrderByJob.delete(jobId)
    runningStartOrderByJob.set(jobId, startOrder)
    for (const staleJobId of runningStartOrderByJob.keys()) {
      if (runningStartOrderByJob.size <= MAX_RUNNING_START_ORDER_JOBS) break
      runningStartOrderByJob.delete(staleJobId)
    }
    pendingProgressStatesByJob.delete(jobId)
    pendingProgressStatesByJob.set(jobId, e.detail)
    progressStateCoalescer.push(null)
  }

  function revokeStartedNodePreviews(
    nodes: Record<string, NodeProgressState>,
    previousForJob: Record<string, NodeProgressState>,
  ) {
    const { revokePreviewsByExecutionId } = useNodeOutputStore()
    for (const nodeId in nodes) {
      if (nodes[nodeId].state !== 'running' || nodeId in previousForJob)
        continue
      const executionId = tryNormalizeNodeExecutionId(nodeId)
      if (executionId) revokePreviewsByExecutionId(executionId)
    }
  }

  function applyProgressState(detail: ProgressStateWsMessage) {
    const { nodes, prompt_id: jobId, workflow_id: workflowId } = detail
    const isShown = rememberStampAndCheckOutputOwner(jobId, workflowId)

    if (isShown) {
      revokeStartedNodePreviews(
        nodes,
        nodeProgressStatesByJob.value[jobId] ?? {},
      )
    }

    nodeProgressStatesByJob.value = {
      ...nodeProgressStatesByJob.value,
      [jobId]: nodes,
    }
    evictOldProgressJobs()
    const startOrder = runningStartOrderByJob.get(jobId)

    if (isShown) nodeProgressStates.value = nodes
    const running = findPrimaryRunningNode(nodes, startOrder)?.[1]
    if (!running) return
    progressByJob.value = {
      ...progressByJob.value,
      [jobId]: {
        value: running.value,
        max: running.max,
        prompt_id: running.prompt_id,
        node: running.display_node_id || running.node_id,
      },
    }
  }

  const pendingProgressByJob = new Map<JobId, ProgressWsMessage>()
  const progressCoalescer = createRafCoalescer<null>(() => {
    const updates = [...pendingProgressByJob.values()]
    pendingProgressByJob.clear()
    for (const detail of updates)
      progressByJob.value = {
        ...progressByJob.value,
        [detail.prompt_id]: detail,
      }
  }, 'raf:progress')

  function handleProgress(e: CustomEvent<ProgressWsMessage>) {
    const jobId = e.detail.prompt_id
    activateIfIdle(jobId)
    pendingProgressByJob.delete(jobId)
    pendingProgressByJob.set(jobId, e.detail)
    progressCoalescer.push(null)
  }

  function onlyJobRunningNode(nodeId: string): JobId | undefined {
    const jobIds = [...runningStartOrderByJob]
      .filter(([, runningIds]) => runningIds.includes(nodeId))
      .map(([jobId]) => jobId)
    return jobIds.length === 1 ? jobIds[0] : undefined
  }

  function handleProgressText(e: CustomEvent<ProgressTextWsMessage>) {
    const { nodeId, text, prompt_id } = e.detail
    const jobId = prompt_id || onlyJobRunningNode(String(nodeId))
    const iterations = Number(LOOP_ITERATION_TEXT.exec(text)?.[1])
    if (!iterations || !jobId || !Object.hasOwn(queuedJobs.value, jobId)) return
    const job = queuedJobs.value[jobId]
    job.loopIterations = { ...job.loopIterations, [nodeId]: iterations }
  }

  function cancelPendingProgressUpdates(jobId?: JobId | null) {
    if (!jobId) {
      pendingProgressByJob.clear()
      pendingProgressStatesByJob.clear()
      progressCoalescer.cancel()
      progressStateCoalescer.cancel()
      return
    }

    pendingProgressByJob.delete(jobId)
    pendingProgressStatesByJob.delete(jobId)
    if (pendingProgressByJob.size === 0) progressCoalescer.cancel()
    if (pendingProgressStatesByJob.size === 0) progressStateCoalescer.cancel()
  }

  function handleStatus() {
    if (api.clientId) {
      clientId.value = api.clientId

      // Once we've received the clientId we no longer need to listen
      api.removeEventListener('status', handleStatus)
    }
  }

  function serializedGraphId(workflow: ComfyWorkflow): WorkflowId | undefined {
    return workflow.activeState?.id ?? workflow.initialState?.id
  }

  function rootGraphIdForJob(jobId: JobId): RootGraphId | null {
    const carriers = carriersOfJobGraph(jobId)
    const workflow =
      namedWorkflowForJob(jobId) ??
      (carriers.length === 1 ? carriers[0] : undefined)
    if (!workflow) return null
    if (workflow.graph) return toRootGraphId(workflow.graph.id)
    const graphId =
      serializedGraphId(workflow) ?? jobIdToStampedWorkflowId.get(jobId)
    if (!graphId || openWorkflowsCarrying(graphId).some((w) => w !== workflow))
      return null
    const rootGraphId = toRootGraphId(graphId)
    return findLiveRootGraph(rootGraphId) ? null : rootGraphId
  }

  function openWorkflowsCarrying(graphId: string): ComfyWorkflow[] {
    return workflowStore.openWorkflows.filter(
      (w) => serializedGraphId(w) === graphId,
    )
  }

  function handleExecutionError(e: CustomEvent<ExecutionErrorWsMessage>) {
    const endTime = performance.now()
    const rootGraphId = rootGraphIdForJob(e.detail.prompt_id)
    if (rootGraphId === null) {
      bufferPendingExecutionError({ detail: e.detail, endTime })
      resetExecutionState(e.detail.prompt_id)
      return
    }

    processExecutionError(e.detail, rootGraphId, endTime)
  }

  function handlePromptOutputsSkipped(
    e: CustomEvent<PromptOutputsSkippedData>,
  ) {
    runImageOutput.recordSubmissionSkips(
      e.detail.prompt_id,
      e.detail.node_errors,
    )
    const nodeErrors = normalizeRelayedNodeErrors(e.detail.node_errors)
    if (Object.keys(nodeErrors).length === 0) return
    recordSkippedOutputs(e.detail.prompt_id, nodeErrors)
  }

  function recordSkippedOutputs(
    jobId: string,
    nodeErrors: Record<string, NodeError>,
  ) {
    const rootGraphId = rootGraphIdForJob(jobId)
    if (rootGraphId === null) {
      bufferByJobId(pendingSkippedOutputsByJobId, jobId, nodeErrors)
      return
    }
    executionErrorStore.surfaceNodeErrors(rootGraphId, nodeErrors, jobId)
  }

  function flushPendingSkippedOutputs(jobId: string) {
    const pending = pendingSkippedOutputsByJobId.get(jobId)
    if (!pending) return
    pendingSkippedOutputsByJobId.delete(jobId)
    recordSkippedOutputs(jobId, pending)
  }

  function processExecutionError(
    detail: ExecutionErrorWsMessage,
    rootGraphId: RootGraphId,
    endTime: number,
  ) {
    setWorkflowStatus(detail.prompt_id, {
      status: 'failed',
      endTime,
      failureReason: 'execution_failed',
      showStatus: false,
    })
    const errorMetadata: ExecutionErrorMetadata = {
      jobId: detail.prompt_id,
      nodeId: String(detail.node_id),
      nodeType: detail.node_type,
      error: detail.exception_message,
      exceptionType: detail.exception_type,
      catalogId:
        resolveRuntimeCatalogMatch({
          exceptionType: detail.exception_type,
          exceptionMessage: detail.exception_message,
        })?.catalogId ?? EXECUTION_FAILED_CATALOG_ID,
    }
    const snapshot = queuedJobs.value[detail.prompt_id]?.executionSnapshot
    if (shouldDeferCompletionTelemetry(detail.prompt_id)) {
      deferCompletionTelemetry(detail.prompt_id, {
        kind: 'error',
        metadata: errorMetadata,
      })
    } else {
      useTelemetry()?.trackExecutionError({
        ...errorMetadata,
        ...toExecutionSnapshotFields(snapshot),
      })
    }

    if (isCloud) {
      if (handleCloudValidationError(detail, rootGraphId)) {
        showExecutionErrorIfViewed(rootGraphId, detail)
        return
      }
    }

    if (handleAccountPreconditionError(detail)) return

    if (handleServiceLevelError(detail, rootGraphId)) {
      showExecutionErrorIfViewed(rootGraphId, detail)
      return
    }

    setWorkflowStatus(detail.prompt_id, {
      status: 'failed',
      endTime,
      failureReason: 'execution_failed',
    })
    executionErrorStore.recordExecutionError(rootGraphId, detail)
    showExecutionErrorIfViewed(rootGraphId, detail)
    clearInitializationByJobId(detail.prompt_id)
    resetExecutionState(detail.prompt_id)
  }

  function handleAccountPreconditionError(
    detail: ExecutionErrorWsMessage,
  ): boolean {
    const precondition = resolveAccountPrecondition({
      exceptionType: detail.exception_type,
      exceptionMessage: detail.exception_message,
    })
    if (!precondition) return false

    const workflow = jobIdToWorkflow.get(detail.prompt_id)
    if (workflow) clearWorkflowStatus(workflow)
    clearInitializationByJobId(detail.prompt_id)
    resetExecutionState(detail.prompt_id)
    return true
  }

  function handleServiceLevelError(
    detail: RuntimeExecutionError,
    rootGraphId: RootGraphId,
  ): boolean {
    const { node_id: nodeId } = detail
    if (nodeId !== null && nodeId !== undefined && String(nodeId) !== '')
      return false

    clearInitializationByJobId(detail.prompt_id)
    resetExecutionState(detail.prompt_id)
    executionErrorStore.recordPromptError(rootGraphId, {
      type: detail.exception_type || 'error',
      message: detail.exception_type
        ? `${detail.exception_type}: ${detail.exception_message}`
        : detail.exception_message || '',
      details: detail.traceback?.join('\n') ?? '',
    })
    return true
  }

  function handleCloudValidationError(
    detail: ExecutionErrorWsMessage,
    rootGraphId: RootGraphId,
  ): boolean {
    const result = classifyCloudValidationError(detail)
    if (!result) return false

    clearInitializationByJobId(detail.prompt_id)
    resetExecutionState(detail.prompt_id)

    switch (result.kind) {
      case 'nodeErrors':
        executionErrorStore.recordNodeErrors(
          rootGraphId,
          result.nodeErrors,
          detail.prompt_id,
        )
        break
      case 'promptError':
        executionErrorStore.recordPromptError(rootGraphId, result.promptError)
        break
    }
    return true
  }

  function clearInitializationByJobId(jobId: JobId | null) {
    if (jobId) clearInitializationByJobIds([jobId])
  }

  function clearInitializationByJobIds(jobIds: JobId[]) {
    if (!jobIds.length) return
    const current = initializingJobIds.value
    const toRemove = jobIds.filter((id) => current.has(id))
    if (!toRemove.length) return
    const next = new Set(current)
    for (const id of toRemove) {
      next.delete(id)
    }
    initializingJobIds.value = next
  }

  function reconcileInitializingJobs(pendingJobIds: Set<JobId>) {
    clearInitializationByJobIds(
      [...initializingJobIds.value].filter((id) => !pendingJobIds.has(id)),
    )
    if (isCloud) void detectInitializingJobs(pendingJobIds)
  }

  async function detectInitializingJobs(pendingJobIds: Set<JobId>) {
    initializationCheck?.abort()
    initializationCheck = new AbortController()
    const { signal } = initializationCheck

    for (const jobId of pendingJobIds) {
      if (initializingJobIds.value.has(jobId)) continue

      const detail = await api.getJobDetail(jobId, signal)
      if (signal.aborted) return
      if (detail?.status !== 'pending') continue
      if (detail.queue_reason !== 'capacity') return

      initializingJobIds.value = new Set([...initializingJobIds.value, jobId])
    }
  }

  /**
   * Clears the active job if the server's queue snapshot doesn't list it.
   * Used after WS reconnect to recover from stale state when a job finished
   * during the disconnect window.
   */
  function clearActiveJobIfStale(activeJobIds: Set<JobId>) {
    const id = activeJobId.value
    if (id && !activeJobIds.has(id)) resetExecutionState(id)
  }

  function forgetFinishedJobs(jobIds: Iterable<JobId>) {
    for (const jobId of jobIds) {
      if (!(jobId in queuedJobs.value)) continue
      const workflow = jobIdToWorkflow.get(jobId)
      forgetJob(jobId)
      if (jobId === activeJobId.value) handOffActiveJob()
      if (
        workflow &&
        getWorkflowStatus(workflow) === 'running' &&
        !hasStartedJobForWorkflow(workflow)
      ) {
        clearWorkflowStatus(workflow)
      }
    }
  }

  /** Drops every followed job, e.g. when the socket now serves another project. */
  function forgetAllJobs() {
    initializationCheck?.abort()
    clearInitializationByJobIds([...initializingJobIds.value])
    forgetFinishedJobs(Object.keys(queuedJobs.value))
    nonPageSubmittedJobIds.clear()
    cancelPendingProgressUpdates()
    setActiveJob(null)
  }

  function hasStartedJobForWorkflow(workflow: ComfyWorkflow): boolean {
    return Object.entries(queuedJobs.value).some(
      ([jobId, job]) =>
        job.executionStartedAt !== undefined &&
        jobIdToWorkflow.get(jobId) === workflow,
    )
  }

  function forgetJob(jobId: JobId) {
    const progress = { ...nodeProgressStatesByJob.value }
    delete progress[jobId]
    nodeProgressStatesByJob.value = progress
    if (jobId in progressByJob.value) {
      const { [jobId]: _, ...rest } = progressByJob.value
      progressByJob.value = rest
    }
    runningStartOrderByJob.delete(jobId)
    useJobPreviewStore().clearPreview(jobId)
    jobIdToWorkflow.delete(jobId)
    if (!pendingExecutionErrorsByJobId.has(jobId)) {
      nonPageSubmittedJobIds.delete(jobId)
    }
    jobIdToStampedWorkflowId.delete(jobId)
    if (jobId in queuedJobs.value)
      void jobReset.trigger(queuedJobs.value[jobId])
    delete queuedJobs.value[jobId]
    cancelPendingProgressUpdates(jobId)
    pruneNodeWarnings()
  }

  function isJobInitializing(jobId: JobId | number | undefined): boolean {
    if (!jobId) return false
    return initializingJobIds.value.has(String(jobId))
  }

  /**
   * Reset execution-related state after a run completes or is stopped.
   */
  function resetExecutionState(jobIdParam?: JobId | null) {
    const jobId = jobIdParam ?? activeJobId.value ?? null
    const rootGraphId = jobId ? rootGraphIdForJob(jobId) : null
    const jobSubmittedAt = jobId
      ? queuedJobs.value[jobId]?.submissionAcceptedAt
      : undefined
    if (jobId) forgetJob(jobId)
    else cancelPendingProgressUpdates()
    if (!activeJobId.value || jobId === activeJobId.value) handOffActiveJob()
    if (rootGraphId)
      executionErrorStore.clearPromptError(rootGraphId, jobSubmittedAt)
  }

  function storeJob({
    nodes,
    id,
    promptOutput,
    startTime,
    submissionAcceptedAt,
    workflow,
    mode,
    workflowContext,
    workflowExecutionIntent = defaultWorkflowExecutionIntent,
    executionSnapshot,
  }: {
    nodes: string[]
    id: JobId
    promptOutput: ComfyApiWorkflow
    startTime?: number
    submissionAcceptedAt?: number
    workflow: ComfyWorkflow
    mode: AppMode
    workflowContext?: WorkflowExecutionContext
    workflowExecutionIntent?: WorkflowExecutionIntent
    executionSnapshot?: QueuedExecutionSnapshot | null
  }) {
    queuedJobs.value[id] ??= { nodes: {} }
    const queuedJob = queuedJobs.value[id]
    queuedJob.nodes = {
      ...nodes.reduce((p: Record<string, boolean>, n) => {
        p[n] = false
        return p
      }, {}),
      ...queuedJob.nodes,
    }
    queuedJob.nodeLookup = buildExecutionNodeLookup(promptOutput)
    queuedJob.startTime = startTime
    queuedJob.submissionAcceptedAt = submissionAcceptedAt
    queuedJob.workflowContext = workflowContext
    queuedJob.workflowExecutionIntent = workflowExecutionIntent
    nonPageSubmittedJobIds.delete(id)
    queuedJob.shareId = workflow.shareId
    queuedJob.viewMode = mode
    queuedJob.isAppMode = isAppModeValue(mode)
    if (executionSnapshot !== undefined) {
      queuedJob.executionSnapshot = executionSnapshot
    } else {
      try {
        queuedJob.executionSnapshot = getQueuedExecutionSnapshot({
          workflow,
          modeOverride: mode,
        })
      } catch (error) {
        queuedJob.executionSnapshot = null
        reportError(error, {
          surface: 'graph',
          errorType: 'warning_queued_execution_snapshot_failed',
          level: 'warning',
        })
      }
    }
    const flushedTerminal = flushPendingCompletionTelemetry(id, queuedJob)
    attachJobOwner(id, workflow)
    if (flushedTerminal && activeJobId.value !== id) {
      delete queuedJobs.value[id]
      jobIdToWorkflow.delete(id)
    }
  }

  /** Routes a job's frames and outputs to `workflow`, including jobs queued elsewhere. */
  function registerJobOwner(id: JobId, workflow: ComfyWorkflow) {
    nonPageSubmittedJobIds.add(id)
    settlePendingExecutionTelemetry(id)
    attachJobOwner(id, workflow)
  }

  function attachJobOwner(id: JobId, workflow: ComfyWorkflow) {
    queuedJobs.value[id] ??= { nodes: {} }
    const queuedJob = queuedJobs.value[id]
    queuedJob.workflow = workflow
    jobIdToWorkflow.set(id, workflow)
    rememberStampedWorkflowId(id, serializedGraphId(workflow))
    if (workflow.path) {
      ensureSessionWorkflowPath(id, workflow.path, workflow.instanceId)
    }
    flushPendingWorkflowStatus(id, workflow)
    flushPendingExecutionError(id)
    flushPendingSkippedOutputs(id)
    if (id === activeJobId.value) showActiveJobProgress()
    else if (
      id in queuedJobs.value &&
      queuedJob.executionStartedAt !== undefined
    )
      activateOverForeignJob(id)
  }

  function flushPendingExecutionError(jobId: string) {
    const pending = pendingExecutionErrorsByJobId.get(jobId)
    if (!pending) return

    const rootGraphId = rootGraphIdForJob(jobId)
    if (rootGraphId === null) return

    pendingExecutionErrorsByJobId.delete(jobId)
    processExecutionError(pending.detail, rootGraphId, pending.endTime)
  }

  function flushPendingWorkflowStatus(
    jobId: string,
    workflow: ComfyWorkflow | undefined,
  ) {
    const pending = pendingWorkflowStatusByJobId.get(jobId)
    if (pending === undefined || !workflow) return
    pendingWorkflowStatusByJobId.delete(jobId)
    queuedJobs.value[jobId].executionStartedAt = pending.executionStartedAt
    // Don't let a stale 'running' overwrite a terminal status already set.
    if (pending.status === 'running' && workflowStatus.value.has(workflow))
      return
    if (pending.showStatus !== false) {
      applyWorkflowStatus(workflow, pending.status)
    }
    trackExecutionOutcome(jobId, pending)
    if (pending.status === 'running' || activeJobId.value === jobId) return
    delete queuedJobs.value[jobId]
    jobIdToWorkflow.delete(jobId)
  }

  // ~0.65 MB at capacity (32 char GUID key + 50 char path value)
  const MAX_SESSION_PATH_ENTRIES = 4000

  function ensureSessionWorkflowPath(
    jobId: JobId,
    path: string,
    workflowInstanceId?: string,
  ) {
    if (workflowInstanceId) {
      jobIdToWorkflowInstanceId.set(jobId, workflowInstanceId)
    }
    if (jobIdToSessionWorkflowPath.value.get(jobId) === path) return
    const next = new Map(jobIdToSessionWorkflowPath.value)
    next.set(jobId, path)
    while (next.size > MAX_SESSION_PATH_ENTRIES) {
      const oldest = next.keys().next().value
      if (oldest !== undefined) {
        next.delete(oldest)
        jobIdToWorkflowInstanceId.delete(oldest)
      } else break
    }
    jobIdToSessionWorkflowPath.value = next
  }

  function rewriteSessionWorkflowPaths(
    workflowInstanceId: string,
    newPath: string,
  ) {
    let next: Map<string, string> | undefined
    for (const [jobId, path] of jobIdToSessionWorkflowPath.value) {
      if (path === newPath) continue
      if (jobIdToWorkflowInstanceId.get(jobId) !== workflowInstanceId) continue
      next ??= new Map(jobIdToSessionWorkflowPath.value)
      next.set(jobId, newPath)
    }
    if (next) jobIdToSessionWorkflowPath.value = next
  }

  workflowStore.onWorkflowRenamed((workflow) =>
    rewriteSessionWorkflowPaths(workflow.instanceId, workflow.path),
  )

  /**
   * Register or update a mapping from job ID to workflow ID.
   */
  function registerJobWorkflowIdMapping(jobId: JobId, workflowId: WorkflowId) {
    if (!jobId || !workflowId) return
    rememberStampedWorkflowId(jobId, workflowId)
    flushPendingExecutionError(jobId)
    flushPendingSkippedOutputs(jobId)
  }

  /**
   * Convert a NodeLocatorId to an execution context ID
   * @param locatorId The NodeLocatorId
   * @returns The execution ID or null if conversion fails
   */
  const nodeLocatorIdToExecutionId = (
    locatorId: NodeLocatorId,
  ): string | null => {
    const executionId = workflowStore.nodeLocatorIdToNodeExecutionId(locatorId)
    return executionId
  }

  const runningJobIds = computed<JobId[]>(() => {
    const result: JobId[] = []
    for (const [pid, nodes] of Object.entries(nodeProgressStatesByJob.value)) {
      if (findRunningNode(nodes)) result.push(pid)
    }
    return result
  })

  const runningWorkflowCount = computed<number>(
    () => runningJobIds.value.length,
  )

  function adoptActiveWorkflowJob() {
    executionIdToLocatorCache.clear()
    const workflow = workflowStore.activeWorkflow
    setActiveJob((workflow && focusedJobFor(workflow)) ?? activeJobId.value)
  }

  function namedWorkflowForJob(jobId: JobId): ComfyWorkflow | undefined {
    const workflow = jobIdToWorkflow.get(jobId)
    if (workflow && workflowStore.isOpen(workflow)) return workflow
    const instanceId = jobIdToWorkflowInstanceId.get(jobId)
    const byInstance =
      instanceId &&
      workflowStore.openWorkflows.find((w) => w.instanceId === instanceId)
    if (byInstance) return byInstance
    const path = jobIdToSessionWorkflowPath.value.get(jobId)
    const byPath = path && workflowStore.getWorkflowByPath(path)
    if (byPath && workflowStore.isOpen(byPath)) return byPath
  }

  function carriersOfJobGraph(jobId: JobId): ComfyWorkflow[] {
    if (!predatesLoad(jobId)) return []
    const graphId = jobIdToStampedWorkflowId.get(jobId)
    return graphId ? openWorkflowsCarrying(graphId) : []
  }

  function openWorkflowForJob(jobId: JobId): ComfyWorkflow | undefined {
    return namedWorkflowForJob(jobId) ?? carriersOfJobGraph(jobId)[0]
  }

  function focusJob(jobId: JobId): boolean {
    if (queuedJobs.value[jobId]?.executionStartedAt === undefined) return false
    if (!rememberStampAndCheckActiveWorkflow(jobId)) return false
    setActiveJob(jobId)
    return true
  }

  watch(() => workflowStore.activeWorkflow, adoptActiveWorkflowJob)

  const isActiveWorkflowRunning = computed(() => {
    if (!activeJobId.value) return false
    const path = workflowStore.activeWorkflow?.path
    if (!path) return false
    return jobIdToSessionWorkflowPath.value.get(activeJobId.value) === path
  })

  return {
    isIdle,
    clientId,
    activeJobId,
    queuedJobs,
    executingNodeId,
    executingNodeIds,
    activeJob,
    executionProgress,
    executingNode,
    executingNodeProgress,
    nodeProgressStates,
    nodeLocationProgressStates,
    nodeProgressStatesByJob,
    runningJobIds,
    runningWorkflowCount,
    initializingJobIds,
    rememberStampAndCheckActiveWorkflow,
    rememberStampAndCheckOutputOwner,
    focusedJobFor,
    showJobOutputs,
    focusJob,
    openWorkflowForJob,
    executionProgressForJob,
    executingNodeForJob,
    executingNodeProgressForJob,
    isActiveWorkflowRunning,
    isJobInitializing,
    clearInitializationByJobId,
    clearInitializationByJobIds,
    reconcileInitializingJobs,
    recordJobIdsAtLoad,
    clearActiveJobIfStale,
    forgetFinishedJobs,
    forgetAllJobs,
    bindExecutionEvents,
    unbindExecutionEvents,
    onJobReset: jobReset.on,
    storeJob,
    beginQueueSubmission,
    endQueueSubmission,
    settlePendingExecutionTelemetry,
    registerJobOwner,
    registerJobWorkflowIdMapping,
    uniqueExecutingNodeIdStrings,
    // Raw executing progress data for backward compatibility in ComfyApp.
    _executingNodeProgress,
    // NodeLocatorId conversion helpers
    nodeLocatorIdToExecutionId,
    jobIdToSessionWorkflowPath,
    ensureSessionWorkflowPath,
    getWorkflowStatus,
    clearWorkflowStatus,
  }
})
