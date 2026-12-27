import type { AssetItem } from '@comfyorg/assets-core/schema'
import { promiseTimeout } from '@vueuse/core'
import { toValue } from 'vue'

import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import type { PagedList } from '@/utils/pagedList'

const MAX_PAGES = 20
const MAX_INTERRUPTIONS = 1000
const PAGE_TIMEOUT_MS = 30_000

/**
 * Pages `list` until the job cards in `assets` hold all their files. Undefined
 * when a page fails to load or stalls, a job is no longer listed, or it takes too many pages.
 */
export async function loadRestOfJobs(
  list: PagedList<AssetItem>,
  assets: AssetItem[],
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
  const mayContinue = () => {
    const last = toValue(list.items).at(-1)
    return isAnyUnlisted() || (last !== undefined && jobIds.has(last.id))
  }

  const isComplete = () => toValue(list.isComplete) ?? !toValue(list.hasMore)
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
