/**
 * @fileoverview Job output cache for caching and managing job data
 * @module services/jobOutputCache
 *
 * Centralizes job output and detail caching with LRU eviction.
 * Provides helpers for working with previewable outputs and workflows.
 */

import QuickLRU from '@alloc/quick-lru'
import type { TaskOutput } from '@comfyorg/api-client/executionTypes'
import {
  extractApiPrompt,
  extractWorkflow,
  fetchActiveJobWorkflow,
} from '@comfyorg/api-client/jobs/fetchJobs'
import type {
  JobDetail,
  JobOutputAsset,
} from '@comfyorg/api-client/jobs/jobTypes'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { filterPreviewableResults } from '@comfyorg/api-client/results/resultItem'
import { parseTaskOutput } from '@comfyorg/api-client/results/resultItemParsing'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import { api } from '@/scripts/api'
import { findResultIndexByUrl } from '@/utils/resultItemUrl'

const MAX_TASK_CACHE_SIZE = 50
const MAX_JOB_DETAIL_CACHE_SIZE = 50
const MAX_JOB_ASSETS_CACHE_SIZE = 50

const taskCache = new QuickLRU<string, TaskItemImpl>({
  maxSize: MAX_TASK_CACHE_SIZE,
})
const jobDetailCache = new QuickLRU<string, JobDetail>({
  maxSize: MAX_JOB_DETAIL_CACHE_SIZE,
})
const jobAssetsCache = new QuickLRU<string, JobOutputAsset[]>({
  maxSize: MAX_JOB_ASSETS_CACHE_SIZE,
})
const inFlightJobDetails = new Map<string, Promise<JobDetail | undefined>>()
const inFlightJobAssets = new Map<string, Promise<JobOutputAsset[]>>()

// Track latest request to dedupe stale responses
let latestTaskRequestId: string | null = null

// ===== Task Output Caching =====

export function findActiveIndex(
  items: readonly AugmentedResultItem[],
  url?: string,
): number {
  return findResultIndexByUrl(items, url)
}

/**
 * Gets previewable outputs for a task, with lazy loading, caching, and request deduping.
 * Returns null if a newer request superseded this one while loading.
 */
export async function getOutputsForTask(
  task: TaskItemImpl,
): Promise<AugmentedResultItem[] | null> {
  const requestId = task.jobId
  latestTaskRequestId = requestId

  const outputsCount = task.outputsCount ?? 0
  const needsLazyLoad = task.isHistory && outputsCount > 1

  if (!needsLazyLoad) {
    return [...task.previewableOutputs]
  }

  const cached = taskCache.get(requestId)
  if (cached) {
    return [...cached.previewableOutputs]
  }

  try {
    const detail = await getJobDetail(task.jobId)
    if (!detail?.outputs || Object.keys(detail.outputs).length === 0) {
      jobDetailCache.delete(requestId)
      return latestTaskRequestId === requestId
        ? [...task.previewableOutputs]
        : null
    }

    if (latestTaskRequestId !== requestId) {
      return null
    }

    const loadedTask = new TaskItemImpl(task.job, detail.outputs)
    taskCache.set(requestId, loadedTask)
    return [...loadedTask.previewableOutputs]
  } catch (error) {
    if (latestTaskRequestId !== requestId) return null
    console.warn('Failed to load full outputs, using preview:', error)
    return [...task.previewableOutputs]
  }
}

function getPreviewableOutputs(outputs?: TaskOutput): AugmentedResultItem[] {
  if (!outputs) return []
  return filterPreviewableResults(parseTaskOutput(outputs))
}

export function getPreviewableOutputsFromJobDetail(
  jobDetail?: JobDetail,
): AugmentedResultItem[] {
  return getPreviewableOutputs(jobDetail?.outputs)
}

// ===== Job Detail Caching =====

function isActiveJob({ status }: JobDetail): boolean {
  return status === 'pending' || status === 'in_progress'
}

export async function getJobDetail(
  jobId: string,
): Promise<JobDetail | undefined> {
  return jobDetailCache.get(jobId) ?? rereadJobDetail(jobId)
}

/** Reads a job again. A detail cached before stays until the new read succeeds. */
export async function rereadJobDetail(
  jobId: string,
): Promise<JobDetail | undefined> {
  const inFlight = inFlightJobDetails.get(jobId)
  if (inFlight) return inFlight

  const request = api
    .getJobDetail(jobId)
    .then((detail) => {
      if (detail && !isActiveJob(detail)) jobDetailCache.set(jobId, detail)
      return detail
    })
    .catch((error) => {
      console.warn('Failed to fetch job detail:', error)
      return undefined
    })
    .finally(() => inFlightJobDetails.delete(jobId))
  inFlightJobDetails.set(jobId, request)
  return request
}

/**
 * Gets a job's output assets with LRU caching and in-flight request dedupe,
 * so N concurrent resolutions of the same job issue one network request.
 * Only complete, non-empty results are cached: an empty list usually means the
 * endpoint is unavailable or the assets are not yet persisted, and a truncated
 * one means a page failed mid-pagination. Caching either would pin an
 * under-resolved set until LRU eviction, long after the endpoint recovered.
 */
export async function getJobAssets(jobId: string): Promise<JobOutputAsset[]> {
  const cached = jobAssetsCache.get(jobId)
  if (cached) return cached

  const inFlight = inFlightJobAssets.get(jobId)
  if (inFlight) return inFlight

  const request = api
    .getJobAssets(jobId)
    .then(({ assets, complete }) => {
      if (complete && assets.length) jobAssetsCache.set(jobId, assets)
      return assets
    })
    .finally(() => inFlightJobAssets.delete(jobId))
  inFlightJobAssets.set(jobId, request)
  return request
}

export async function resolveJobWorkflow(
  detail: JobDetail | undefined,
): Promise<ComfyWorkflowJSON | undefined> {
  if (!detail || detail.workflow || !isActiveJob(detail))
    return await extractWorkflow(detail)

  const workflow = await fetchActiveJobWorkflow(
    api.fetchApi.bind(api),
    detail.id,
  )
  return await extractWorkflow({ ...detail, workflow })
}

export async function getJobWorkflow(
  jobId: string,
): Promise<ComfyWorkflowJSON | undefined> {
  return await resolveJobWorkflow(await getJobDetail(jobId))
}

/**
 * The API-format graph a job stores, available only for jobs that embed no
 * editor workflow. Returned unvalidated — see `extractApiPrompt`.
 */
export async function getJobApiPrompt(jobId: string): Promise<unknown> {
  const detail = await getJobDetail(jobId)
  return extractApiPrompt(detail)
}
