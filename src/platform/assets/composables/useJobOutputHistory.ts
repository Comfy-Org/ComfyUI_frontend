import { JobsAuthSuppressedError } from '@comfyorg/api-client/jobs/jobsAuthBackoff'
import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { createSharedComposable, useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'

import { mapTaskOutputToAssetItem } from '@/platform/assets/adapters/outputAssetMappers'
import type { OutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { isCloud } from '@/platform/distribution/types'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import type { PagedList } from '@/utils/pagedList'
import { isAbortError } from '@/utils/typeGuardUtil'

import {
  associateHistoryOutputs,
  createHistoryOutputRequests,
  getHistoryOutputSource,
} from './historyOutputRequests'
import type { HistoryOutputSource } from './historyOutputRequests'

type HistoryEntry = {
  job: JobListItem
  asset: AssetItem
  outputs: HistoryOutputSource
}

const historyMetadataFields = [
  'execution_start_time',
  'execution_end_time',
  'can_delete',
] as const

const previewFields = [
  'nodeId',
  'filename',
  'subfolder',
  'type',
  'mediaType',
  'display_name',
  'content',
  'truncated',
  'format',
  'frame_rate',
  'assetId',
  'hash',
  'url',
  'previewUrl',
  'preview_id',
  'id',
  'mediaTypeIsResolved',
  'filenameIsDisplayName',
] as const

function sameOutputs(a: JobListItem, b: JobListItem) {
  return (
    a.create_time === b.create_time &&
    a.output_revision === b.output_revision &&
    a.previewable_outputs_count === b.previewable_outputs_count &&
    (a.previewable_outputs_count != null ||
      a.outputs_count === b.outputs_count) &&
    previewFields.every((key) =>
      Object.is(a.preview_output?.[key], b.preview_output?.[key]),
    )
  )
}

function getHistoryOutputObserver(metadata: OutputAssetMetadata) {
  return getHistoryOutputSource(metadata)?.observe
}

const BATCH_SIZE = 200
const MAX_HISTORY_ITEMS = 1000
// Raw rows include jobs without previews, so they are capped separately.
const MAX_LOADED_JOBS = 2 * MAX_HISTORY_ITEMS

export const useJobOutputHistory = createSharedComposable(
  (): PagedList<AssetItem> & {
    getOutputObserver: typeof getHistoryOutputObserver
  } => {
    const historyOffset = ref(0)
    const hasMoreHistory = ref(true)
    const isLoadingMore = ref(false)
    const historyAssets = shallowRef<AssetItem[]>([])
    const entries = new Map<string, HistoryEntry>()
    const createOutputs = createHistoryOutputRequests()
    let generation = 0
    let disposed = false
    let loadedJobIds: string[] = []
    let windowNeedsValidation = false

    function createHistoryEntry(
      job: JobListItem,
      previous: HistoryEntry | undefined,
      retainedOutputs: HistoryOutputSource | undefined,
    ): HistoryEntry | undefined {
      const task = new TaskItemImpl(job)
      if (!task.previewOutput) return undefined

      const preview = [...task.previewableOutputs]
      const outputCount =
        task.previewableOutputsCount ?? task.outputsCount ?? preview.length
      const asset = mapTaskOutputToAssetItem(task, task.previewOutput)
      const metadata: OutputAssetMetadata = {
        ...asset.user_metadata,
        outputCount,
        allOutputs: preview,
        can_delete: job.can_delete,
      }
      asset.user_metadata = metadata

      if (!task.executionStartTimestamp) {
        const timestamp =
          previous?.job.create_time === job.create_time
            ? previous.asset.created_at
            : new Date(job.create_time).toISOString()
        asset.created_at = timestamp
        asset.updated_at = timestamp
      }

      const outputs =
        retainedOutputs ?? createOutputSource(job, preview, outputCount)
      associateHistoryOutputs(metadata, outputs)
      return { job, asset, outputs }
    }

    function createOutputSource(
      job: JobListItem,
      preview: TaskItemImpl['previewableOutputs'],
      outputCount: number,
    ) {
      return createOutputs(
        job.id,
        preview,
        outputCount > preview.length || job.preview_output?.truncated === true,
        typeof job.output_revision === 'string'
          ? job.output_revision
          : undefined,
        isCloud ? undefined : (job.previewable_outputs_count ?? undefined),
      )
    }

    function reconcileHistoryEntry(job: JobListItem) {
      if (job.status !== 'completed' || !job.preview_output) return undefined
      const previous = entries.get(job.id)
      if (!previous || !sameOutputs(previous.job, job)) {
        return createHistoryEntry(job, previous, undefined)
      }
      if (
        historyMetadataFields.every((key) => previous.job[key] === job[key])
      ) {
        return previous
      }
      return createHistoryEntry(job, previous, previous.outputs)
    }

    function applyHistory(jobs: JobListItem[]) {
      const current = new Map<string, HistoryEntry>()
      for (const job of jobs) {
        const entry = reconcileHistoryEntry(job)
        if (entry) current.set(job.id, entry)
      }

      const visible = [...current.values()]
        .sort(
          (a, b) =>
            Date.parse(b.asset.created_at) - Date.parse(a.asset.created_at),
        )
        .slice(0, MAX_HISTORY_ITEMS)
      const next = new Map(visible.map((entry) => [entry.job.id, entry]))
      for (const [id, entry] of entries) {
        if (entry.outputs !== next.get(id)?.outputs) entry.outputs.dispose()
      }
      entries.clear()
      for (const entry of visible) {
        entries.set(entry.job.id, entry)
        entry.outputs.retryRequested()
      }
      const previousAssets = historyAssets.value
      if (
        previousAssets.length !== visible.length ||
        visible.some(({ asset }, index) => asset !== previousAssets[index])
      ) {
        historyAssets.value = visible.map(({ asset }) => asset)
      }
    }

    function mergeLatestPageIds(pageIds: string[]) {
      const lastId = pageIds.at(-1)
      if (pageIds.length < BATCH_SIZE || !lastId) return pageIds
      const boundary = loadedJobIds.indexOf(lastId)
      if (boundary < 0) return pageIds
      return [...pageIds, ...loadedJobIds.slice(boundary + 1)]
    }

    async function readHistoryWindow(limit: number, requestGeneration: number) {
      const jobs: JobListItem[] = []
      const pageSize = isCloud ? BATCH_SIZE : limit
      while (jobs.length < limit) {
        const size = Math.min(pageSize, limit - jobs.length)
        const page = await api.getHistory(size, {
          offset: jobs.length,
          throwOnError: true,
        })
        if (requestGeneration !== generation) return undefined
        jobs.push(...page)
        if (page.length < size) break
      }
      return jobs
    }

    // Only a head refresh can invalidate the boundary with the retained suffix.
    function lostWindowOverlap(
      page: JobListItem[],
      windowLimit: number,
      loadMore: boolean,
      refreshWindow: boolean,
    ) {
      if (loadMore || refreshWindow) return false
      const lastId = page.at(-1)?.id
      return (
        windowLimit > BATCH_SIZE &&
        page.length === BATCH_SIZE &&
        lastId !== undefined &&
        !loadedJobIds.includes(lastId)
      )
    }

    function isCurrentPage(
      page: JobListItem[] | undefined,
      requestGeneration: number,
    ): page is JobListItem[] {
      return page !== undefined && requestGeneration === generation
    }

    const fetchHistoryAssets = async (
      loadMore: boolean,
      refreshWindow = false,
    ): Promise<boolean> => {
      if (disposed) return false
      const requestGeneration = generation
      const offset = loadMore ? historyOffset.value : 0
      const windowLimit = Math.min(
        Math.max(loadedJobIds.length, BATCH_SIZE),
        MAX_LOADED_JOBS,
      )
      let limit = refreshWindow ? windowLimit : BATCH_SIZE
      let history = refreshWindow
        ? await readHistoryWindow(limit, requestGeneration)
        : await api.getHistory(limit, { offset, throwOnError: true })
      if (!isCurrentPage(history, requestGeneration)) return false

      if (lostWindowOverlap(history, windowLimit, loadMore, refreshWindow)) {
        limit = windowLimit
        history = await readHistoryWindow(limit, requestGeneration)
        if (!isCurrentPage(history, requestGeneration)) return false
        refreshWindow = true
      }
      applyHistoryPage(history, offset, limit, loadMore, refreshWindow)
      return true
    }

    function applyHistoryPage(
      page: JobListItem[],
      offset: number,
      limit: number,
      loadMore: boolean,
      refreshWindow: boolean,
    ) {
      const currentJobs = new Map(page.map((job) => [job.id, job]))
      const pageIds = [...currentJobs.keys()]
      const windowIds = loadMore
        ? [...loadedJobIds, ...pageIds]
        : refreshWindow
          ? pageIds
          : mergeLatestPageIds(pageIds)
      // A refresh keeps the loaded depth; only pagination may deepen it.
      const depth = loadMore
        ? MAX_LOADED_JOBS
        : Math.max(loadedJobIds.length, pageIds.length)
      const mergedIds = [...new Set(windowIds)]
      loadedJobIds = mergedIds.slice(0, Math.min(depth, MAX_LOADED_JOBS))
      const droppedOlderRows = mergedIds.length > loadedJobIds.length
      const keptOlderRows = !loadMore && loadedJobIds.length > pageIds.length
      windowNeedsValidation = keptOlderRows
      const hasOlderPages = droppedOlderRows || page.length === limit
      historyOffset.value = loadMore
        ? offset + page.length
        : loadedJobIds.length
      applyHistory(
        loadedJobIds.flatMap(
          (id) => currentJobs.get(id) ?? entries.get(id)?.job ?? [],
        ),
      )
      hasMoreHistory.value =
        hasOlderPages &&
        historyAssets.value.length < MAX_HISTORY_ITEMS &&
        loadedJobIds.length < MAX_LOADED_JOBS
    }

    const historyLoading = ref(false)
    let historyQueue = Promise.resolve()
    let refreshPromise: Promise<void> | undefined
    let refreshGeneration: number | undefined
    let loadMorePromise: Promise<boolean> | undefined
    let refreshRequest = 0
    let refreshWindowRequested = false

    function reportHistoryFailure(err: unknown) {
      if (isAbortError(err) || err instanceof JobsAuthSuppressedError) return
      reportError(err, {
        errorType: 'failure_loading_job_history',
        surface: 'assets',
      })
    }

    const doUpdateHistory = async (requestGeneration: number) => {
      if (disposed || requestGeneration !== generation) return
      historyLoading.value = true
      try {
        let refreshedRequest: number
        do {
          refreshedRequest = refreshRequest
          const refreshWindow = refreshWindowRequested
          refreshWindowRequested = false
          try {
            if (!(await fetchHistoryAssets(false, refreshWindow))) break
          } catch (err) {
            if (requestGeneration !== generation) break
            reportHistoryFailure(err)
          }
        } while (refreshedRequest !== refreshRequest)
      } finally {
        if (requestGeneration === generation) historyLoading.value = false
      }
    }

    const updateHistory = (refreshWindow = false) => {
      refreshWindowRequested ||= refreshWindow
      refreshRequest++
      if (refreshPromise && refreshGeneration === generation)
        return refreshPromise

      const requestGeneration = generation
      const operation = historyQueue
        .then(() => doUpdateHistory(requestGeneration))
        .finally(() => {
          if (refreshPromise === operation) refreshPromise = undefined
        })
      refreshGeneration = requestGeneration
      refreshPromise = historyQueue = operation
      return refreshPromise
    }

    const doLoadMoreHistory = async () => {
      if (disposed) return false
      const requestGeneration = generation
      isLoadingMore.value = true
      try {
        // A retained suffix can contain deleted jobs. Validate its offset
        // before requesting the next page.
        if (windowNeedsValidation) {
          if (!(await fetchHistoryAssets(false, true))) return false
          if (requestGeneration !== generation || !hasMoreHistory.value)
            return false
        }
        return await fetchHistoryAssets(true)
      } catch (err) {
        if (requestGeneration !== generation) return false
        reportHistoryFailure(err)
        return false
      } finally {
        if (requestGeneration === generation) isLoadingMore.value = false
      }
    }

    const loadMoreHistory = () => {
      if (!loadMorePromise) {
        const requestGeneration = generation
        const operation = historyQueue.then(() =>
          requestGeneration === generation && hasMoreHistory.value
            ? doLoadMoreHistory()
            : false,
        )
        const request = operation.finally(() => {
          if (loadMorePromise === request) loadMorePromise = undefined
        })
        loadMorePromise = request
        historyQueue = operation.then(() => undefined)
      }
      return loadMorePromise
    }

    function clearEntries() {
      generation++
      for (const entry of entries.values()) entry.outputs.dispose()
      entries.clear()
      loadedJobIds = []
      windowNeedsValidation = false
    }

    onScopeDispose(() => {
      disposed = true
      clearEntries()
    })
    const workspaceStore = useTeamWorkspaceStore()
    watch(
      [
        () => workspaceStore.activeWorkspaceId,
        () => workspaceStore.identityGeneration,
        currentProjectId,
      ],
      () => {
        clearEntries()
        // A request from the previous scope must not block or populate the
        // new scope. Generation checks discard its late response.
        historyQueue = Promise.resolve()
        refreshPromise = undefined
        loadMorePromise = undefined
        refreshWindowRequested = false
        historyAssets.value = []
        historyOffset.value = 0
        hasMoreHistory.value = true
        historyLoading.value = false
        isLoadingMore.value = false
        void updateHistory()
      },
      { flush: 'sync' },
    )

    async function invalidate() {
      let requestedGeneration = generation
      await updateHistory(true)
      while (!disposed && requestedGeneration !== generation) {
        requestedGeneration = generation
        await refreshPromise
      }
    }

    const outputAssets = {
      getOutputObserver: getHistoryOutputObserver,
      hasMore: hasMoreHistory,
      invalidate,
      isLoading: computed(() => historyLoading.value || isLoadingMore.value),
      items: historyAssets,
      loadMore: loadMoreHistory,
      loadNew: () => updateHistory(),
    }
    useEventListener(api, 'execution_success', () => updateHistory())
    void loadMoreHistory()
    return outputAssets
  },
)
