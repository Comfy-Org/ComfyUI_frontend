import QuickLRU from '@alloc/quick-lru'

import type {
  JobDetail,
  JobOutputAsset,
} from '@comfyorg/api-client/jobs/jobTypes'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import {
  extractApiPrompt,
  extractWorkflow,
} from '@comfyorg/api-client/jobs/fetchJobs'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { TaskOutput } from '@comfyorg/api-client/executionTypes'
import { api } from '@/scripts/api'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { findResultIndexByUrl } from '@/utils/resultItemUrl'
import { filterPreviewableResults } from '@comfyorg/api-client/results/resultItem'
import { parseTaskOutput } from '@comfyorg/api-client/results/resultItemParsing'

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

let latestTaskRequestId: string | null = null

export function findActiveIndex(
  items: readonly AugmentedResultItem[],
  url?: string,
): number {
  return findResultIndexByUrl(items, url)
}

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

export async function getJobDetail(
  jobId: string,
): Promise<JobDetail | undefined> {
  const cached = jobDetailCache.get(jobId)
  if (cached) return cached

  const inFlight = inFlightJobDetails.get(jobId)
  if (inFlight) return inFlight

  const request = api
    .getJobDetail(jobId)
    .then((detail) => {
      if (detail) jobDetailCache.set(jobId, detail)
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

export async function getJobWorkflow(
  jobId: string,
): Promise<ComfyWorkflowJSON | undefined> {
  const detail = await getJobDetail(jobId)
  return await extractWorkflow(detail)
}

export async function getJobApiPrompt(jobId: string): Promise<unknown> {
  const detail = await getJobDetail(jobId)
  return extractApiPrompt(detail)
}
