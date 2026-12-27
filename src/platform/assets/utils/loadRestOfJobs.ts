import type { AssetItem } from '@comfyorg/assets-core/schema'
import { promiseTimeout } from '@vueuse/core'
import { chunk } from 'es-toolkit'
import { toValue } from 'vue'

import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { isCloud } from '@/platform/distribution/types'
import { api } from '@/scripts/api'
import type { PagedList } from '@/utils/pagedList'

const MAX_PAGES = 20
const MAX_INTERRUPTIONS = 1000
const PAGE_TIMEOUT_MS = 30_000
const MAX_CONCURRENT_JOB_READS = 4

async function listJobFileTimes(jobIds: string[]) {
  const times: number[] = []
  for (const batch of chunk(jobIds, MAX_CONCURRENT_JOB_READS)) {
    const jobs = await Promise.race([
      Promise.all(batch.map((id) => api.getJobAssets(id))),
      promiseTimeout(PAGE_TIMEOUT_MS).then(() => undefined),
    ])
    if (!jobs?.every(({ complete }) => complete)) return undefined
    for (const { assets } of jobs)
      times.push(
        ...assets.flatMap(({ created_at }) =>
          created_at ? [Date.parse(created_at)] : [],
        ),
      )
  }
  return times
}

/**
 * Pages `list`, sorted by date in `order`, until the job cards in `assets` hold all their files.
 * Undefined when a page or a job's files fail to load, a job is unlisted, or it takes too many pages.
 */
export async function loadRestOfJobs(
  list: PagedList<AssetItem>,
  assets: AssetItem[],
  order: 'asc' | 'desc' = 'desc',
): Promise<AssetItem[] | undefined> {
  const jobIds = new Set(
    assets
      .filter(
        ({ id, user_metadata }) =>
          getOutputAssetMetadata(user_metadata)?.jobId === id,
      )
      .map(({ id }) => id),
  )
  const listedJobs = () =>
    new Map(
      toValue(list.items)
        .filter(({ id }) => jobIds.has(id))
        .map((job) => [job.id, job]),
    )
  const isAnyUnlisted = () => listedJobs().size < jobIds.size
  const isComplete = () => toValue(list.isComplete) ?? !toValue(list.hasMore)
  const fileTimes =
    isCloud && !isComplete() ? await listJobFileTimes([...jobIds]) : []
  if (!fileTimes) return undefined
  const isWithinJobTimes = ({ created_at }: AssetItem) =>
    order === 'asc'
      ? Date.parse(created_at) <= Math.max(...fileTimes)
      : Date.parse(created_at) >= Math.min(...fileTimes)
  const mayContinue = () => {
    const last = toValue(list.items).at(-1)
    return (
      isAnyUnlisted() ||
      (last !== undefined && (jobIds.has(last.id) || isWithinJobTimes(last)))
    )
  }

  const wasInterrupted = () =>
    toValue(list.isComplete) !== undefined && toValue(list.hasMore)

  let pagesLoaded = 0
  let interruptions = 0
  while (!isComplete() && mayContinue()) {
    if (pagesLoaded === MAX_PAGES || interruptions === MAX_INTERRUPTIONS)
      return undefined
    const advanced = await Promise.race([
      list.loadMore(),
      promiseTimeout(PAGE_TIMEOUT_MS).then(() => 'stalled' as const),
    ])
    if (advanced === 'stalled') return undefined
    if (advanced) pagesLoaded++
    else if (isComplete() || wasInterrupted()) interruptions++
    else return undefined
  }
  if (isAnyUnlisted()) return undefined

  const jobs = listedJobs()
  return assets.map((asset) => jobs.get(asset.id) ?? asset)
}
