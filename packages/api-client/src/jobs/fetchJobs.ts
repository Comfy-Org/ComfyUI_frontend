/**
 * @fileoverview Jobs API Fetchers
 * @module platform/remote/comfyui/jobs/fetchJobs
 *
 * Unified jobs API fetcher for history, queue, and job details.
 * All distributions use the /jobs endpoint.
 */

import type { JobId, TaskOutput } from '@comfyorg/api-client/executionTypes'
import { zResultItem } from '@comfyorg/api-client/executionTypes'
import { isPlainObject } from 'es-toolkit'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { validateComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'

import type {
  JobAssetsResult,
  JobDetail,
  JobListItem,
  JobOutputAsset,
  JobStatus,
  RawJobListItem
} from './jobTypes'
import { JobsAuthSuppressedError, jobsAuthBackoff } from './jobsAuthBackoff'
import {
  zJobAssetsResponse,
  zJobDetail,
  zJobsListResponse,
  zWorkflowContainer
} from './jobTypes'

const AUTH_FAILURE_STATUSES = new Set([401, 403])

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function stringField(body: unknown, key: string): string | undefined {
  if (typeof body !== 'object' || body === null || !(key in body))
    return undefined
  const value: unknown = Reflect.get(body, key)
  return typeof value === 'string' ? value : undefined
}

async function readErrorDetail(res: Response): Promise<string> {
  const text = await res.text().catch(() => '')
  if (!text) return res.statusText
  const body = parseJson(text)
  return (
    stringField(body, 'message') ??
    stringField(body, 'error') ??
    stringField(body, 'code') ??
    text.slice(0, 200)
  )
}

interface FetchJobsRawResult {
  jobs: RawJobListItem[]
  total: number
  offset: number
  limit: number
  hasMore: boolean
}

class JobsApiError extends Error {}

interface FetchJobsOptions {
  throwOnError?: boolean
  cappedTotal?: boolean
}

export interface FetchHistoryPageResult {
  jobs: JobListItem[]
  total: number
  offset: number
  limit: number
  hasMore: boolean
}

type JobsRequestOutcome =
  | { kind: 'ok'; result: FetchJobsRawResult }
  | { kind: 'suppressed' }
  | { kind: 'failed'; cause: unknown }

async function requestJobs(
  fetchApi: (url: string) => Promise<Response>,
  url: string
): Promise<JobsRequestOutcome> {
  if (jobsAuthBackoff.shouldSkip()) return { kind: 'suppressed' }

  try {
    const res = await fetchApi(url)
    if (AUTH_FAILURE_STATUSES.has(res.status)) {
      if (!jobsAuthBackoff.recordAuthFailure()) return { kind: 'suppressed' }
      return {
        kind: 'failed',
        cause: new JobsApiError(
          `Auth failure fetching jobs (${res.status}); backing off polling: ${await readErrorDetail(res)}`
        )
      }
    }
    jobsAuthBackoff.reset()
    if (!res.ok) {
      return {
        kind: 'failed',
        cause: new JobsApiError(`Failed to fetch jobs: ${res.status}`)
      }
    }
    const data = zJobsListResponse.parse(await res.json())
    return {
      kind: 'ok',
      result: {
        jobs: data.jobs,
        total: data.pagination.total,
        offset: data.pagination.offset,
        limit: data.pagination.limit,
        hasMore: data.pagination.has_more
      }
    }
  } catch (cause) {
    jobsAuthBackoff.reset()
    return { kind: 'failed', cause }
  }
}

/**
 * Fetches raw jobs from /jobs endpoint
 * @internal
 */
async function fetchJobsRaw(
  fetchApi: (url: string) => Promise<Response>,
  statuses: JobStatus[],
  maxItems: number = 200,
  offset: number = 0,
  options?: FetchJobsOptions
): Promise<FetchJobsRawResult> {
  const statusParam = statuses.join(',')
  const cappedTotalParam = options?.cappedTotal ? '&capped_total=true' : ''
  const url = `/jobs?status=${statusParam}&limit=${maxItems}&offset=${offset}${cappedTotalParam}`
  const outcome = await requestJobs(fetchApi, url)
  if (outcome.kind === 'ok') return outcome.result

  if (options?.throwOnError) {
    throw outcome.kind === 'failed'
      ? outcome.cause
      : new JobsAuthSuppressedError()
  }
  if (outcome.kind === 'failed') {
    console.error('[Jobs API] Error fetching jobs:', outcome.cause)
  }
  return { jobs: [], total: 0, offset, limit: maxItems, hasMore: false }
}

// Large offset to ensure running/pending jobs sort above history
const QUEUE_PRIORITY_BASE = 1_000_000

/**
 * Assigns synthetic priority to jobs.
 * Only assigns if job doesn't already have a server-provided priority.
 */
function assignPriority(
  jobs: RawJobListItem[],
  basePriority: number
): JobListItem[] {
  return jobs.map((job, index) => ({
    ...job,
    priority: job.priority ?? basePriority - index
  }))
}

/**
 * Fetches history (terminal state jobs: completed, failed, cancelled)
 * Assigns synthetic priority starting from total (lower than queue jobs).
 */
export async function fetchHistory(
  fetchApi: (url: string) => Promise<Response>,
  maxItems: number = 200,
  offset: number = 0,
  options?: FetchJobsOptions
): Promise<JobListItem[]> {
  const { jobs } = await fetchHistoryPage(fetchApi, maxItems, offset, options)
  return jobs
}

/**
 * Fetches one page of history with server-provided pagination metadata.
 */
export async function fetchHistoryPage(
  fetchApi: (url: string) => Promise<Response>,
  maxItems: number = 200,
  offset: number = 0,
  options?: FetchJobsOptions
): Promise<FetchHistoryPageResult> {
  const result = await fetchJobsRaw(
    fetchApi,
    ['completed', 'failed', 'cancelled'],
    maxItems,
    offset,
    options
  )

  return {
    jobs: assignPriority(result.jobs, result.total - result.offset),
    total: result.total,
    offset: result.offset,
    limit: result.limit,
    hasMore: result.hasMore
  }
}

/**
 * Fetches queue (in_progress + pending jobs)
 * Pending jobs get highest priority, then running jobs.
 */
export async function fetchQueue(
  fetchApi: (url: string) => Promise<Response>,
  options?: FetchJobsOptions
): Promise<{ Running: JobListItem[]; Pending: JobListItem[] }> {
  const { jobs } = await fetchJobsRaw(
    fetchApi,
    ['in_progress', 'pending'],
    200,
    0,
    options
  )

  const running = jobs.filter((j) => j.status === 'in_progress')
  const pending = jobs.filter((j) => j.status === 'pending')

  // Pending gets highest priority, then running
  // Both are above any history job due to QUEUE_PRIORITY_BASE
  return {
    Running: assignPriority(running, QUEUE_PRIORITY_BASE + running.length),
    Pending: assignPriority(
      pending,
      QUEUE_PRIORITY_BASE + running.length + pending.length
    )
  }
}

/** Fetches jobs held by a hard budget cap; rejects when the read fails. */
export async function fetchHeldJobs(
  fetchApi: (url: string) => Promise<Response>
): Promise<JobListItem[]> {
  const { jobs } = await fetchJobsRaw(fetchApi, ['held_budget'], 200, 0, {
    throwOnError: true
  })
  return assignPriority(jobs, QUEUE_PRIORITY_BASE)
}

/**
 * Fetches full job details from /jobs/{job_id}
 */
export async function fetchJobDetail(
  fetchApi: (url: string, init?: RequestInit) => Promise<Response>,
  jobId: JobId,
  signal?: AbortSignal
): Promise<JobDetail | undefined> {
  try {
    const res = await fetchApi(`/jobs/${encodeURIComponent(jobId)}`, {
      signal
    })

    if (!res.ok) {
      console.warn(`Job not found for job ${jobId}`)
      return undefined
    }

    return zJobDetail.parse(await res.json())
  } catch (error) {
    if (signal?.aborted) return undefined
    console.error(`Failed to fetch job detail for job ${jobId}:`, error)
    return undefined
  }
}

const outputDescriptorSchema = zResultItem.passthrough()

function parseOutputDescriptor(item: unknown, mediaType: string) {
  if (typeof item === 'string' && mediaType === 'text') return item
  const parsed = outputDescriptorSchema.safeParse(item)
  if (
    !parsed.success ||
    (parsed.data.filename === undefined &&
      !(mediaType === 'text' && typeof parsed.data.content === 'string'))
  ) {
    throw new JobsApiError('Invalid node output descriptors')
  }
  const data = parsed.data
  if (typeof data.format !== 'string') delete data.format
  if (
    typeof data.frame_rate !== 'number' ||
    !Number.isFinite(data.frame_rate)
  ) {
    delete data.frame_rate
  }
  return data
}

function parseNodeOutputDescriptors(outputs: unknown): TaskOutput[string] {
  if (!isPlainObject(outputs)) {
    throw new JobsApiError('Invalid node output descriptors')
  }
  return Object.fromEntries(
    Object.entries(outputs).map(([mediaType, items]) => {
      if (mediaType === 'text' && typeof items === 'string') {
        return [mediaType, items]
      }
      if (!Array.isArray(items)) {
        throw new JobsApiError('Invalid node output descriptors')
      }
      if (mediaType === 'animated') {
        if (!items.every((item) => typeof item === 'boolean')) {
          throw new JobsApiError('Invalid node output descriptors')
        }
        return [mediaType, items]
      }
      return [
        mediaType,
        items.map((item: unknown) => parseOutputDescriptor(item, mediaType))
      ]
    })
  )
}

export async function fetchJobOutputDescriptors(
  fetchApi: (url: string, init?: RequestInit) => Promise<Response>,
  jobId: JobId,
  signal?: AbortSignal,
  revision?: string
): Promise<TaskOutput | undefined> {
  const response = await fetchApi(
    `/jobs/${encodeURIComponent(jobId)}/outputs`,
    {
      signal
    }
  )
  if (response.status === 404) return undefined
  if (!response.ok) {
    throw new JobsApiError(`Failed to fetch job outputs: ${response.status}`)
  }
  const data: unknown = await response.json()
  if (
    !isPlainObject(data) ||
    data.id !== jobId ||
    !isPlainObject(data.outputs)
  ) {
    throw new JobsApiError('Invalid job output descriptor response')
  }
  if (revision !== undefined && data.output_revision !== revision)
    return undefined
  return Object.fromEntries(
    Object.entries(data.outputs).map(([nodeId, outputs]) => [
      nodeId,
      parseNodeOutputDescriptors(outputs)
    ])
  )
}

// Server caps the page size at 500; a single job's outputs fit well within a
// few pages, so this bound also guards against a runaway pagination loop.
const JOB_ASSETS_PAGE_SIZE = 500
const JOB_ASSETS_MAX_PAGES = 20

/**
 * Fetches all output assets for a job from GET /api/jobs/{job_id}/assets,
 * paginating internally. Each asset carries a real asset id plus per-output
 * node context (node_id, output_key, output_index) resolved server-side by
 * content hash. Degrades to whatever was accumulated on any failure (e.g. the
 * endpoint is unavailable on non-cloud distributions) so callers can still
 * render; `complete` is false whenever pages are known to be missing, so a
 * truncated list is distinguishable from a full one and callers can decline to
 * cache it.
 */
export async function fetchJobAssets(
  fetchApi: (url: string) => Promise<Response>,
  jobId: JobId
): Promise<JobAssetsResult> {
  const assets: JobOutputAsset[] = []
  let offset = 0

  try {
    for (let page = 0; page < JOB_ASSETS_MAX_PAGES; page++) {
      const url = `/jobs/${encodeURIComponent(jobId)}/assets?limit=${JOB_ASSETS_PAGE_SIZE}&offset=${offset}`
      const res = await fetchApi(url)
      if (!res.ok) {
        console.warn(
          `[Jobs API] Failed to fetch assets for job ${jobId}: ${res.status}`
        )
        return { assets, complete: false }
      }

      const data = zJobAssetsResponse.parse(await res.json())
      assets.push(...data.assets)

      const hasMore = data.pagination?.has_more ?? false
      if (!hasMore) return { assets, complete: true }

      if (data.assets.length === 0) {
        console.warn(
          `[Jobs API] Job ${jobId} assets page reported has_more with an empty page; stopping pagination`
        )
        return { assets, complete: false }
      }

      offset += data.assets.length
    }
  } catch (error) {
    console.error(`Failed to fetch assets for job ${jobId}:`, error)
    return { assets, complete: false }
  }

  console.warn(
    `[Jobs API] Job ${jobId} assets pagination hit the ${JOB_ASSETS_MAX_PAGES}-page cap; returning a truncated list`
  )
  return { assets, complete: false }
}

export async function extractWorkflow(
  job: JobDetail | undefined
): Promise<ComfyWorkflowJSON | undefined> {
  const parsed = zWorkflowContainer.safeParse(job?.workflow)
  if (!parsed.success) return undefined
  const rawWorkflow = parsed.data.extra_data?.extra_pnginfo?.workflow
  if (!rawWorkflow) return undefined
  const validated = await validateComfyWorkflow(rawWorkflow, (error) => {
    console.warn('[extractWorkflow] Workflow validation failed:', error)
  })
  return validated ?? undefined
}

export function extractApiPrompt(job: JobDetail | undefined): unknown {
  const parsed = zWorkflowContainer.safeParse(job?.workflow)
  if (!parsed.success) return undefined
  const embeddedWorkflow = parsed.data.extra_data?.extra_pnginfo?.workflow
  if (embeddedWorkflow !== undefined && embeddedWorkflow !== null) {
    return undefined
  }
  return parsed.data.prompt
}
