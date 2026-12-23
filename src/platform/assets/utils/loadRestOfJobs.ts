import type { AssetItem } from '@comfyorg/assets-core/schema'
import { toValue } from 'vue'

import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import type { PagedList } from '@/utils/pagedList'

/**
 * Pages `list` until the job cards in `assets` hold all their files. Undefined
 * when a page fails to load.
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
  const mayContinue = () => {
    const last = toValue(list.items).at(-1)
    return last !== undefined && jobIds.has(last.id)
  }

  const isComplete = () => toValue(list.isComplete) ?? !toValue(list.hasMore)
  const wasInterrupted = () =>
    toValue(list.isComplete) !== undefined && toValue(list.hasMore)

  while (!isComplete() && mayContinue()) {
    if (!(await list.loadMore()) && !wasInterrupted()) return undefined
  }

  const jobs = new Map(
    toValue(list.items)
      .filter(({ id }) => jobIds.has(id))
      .map((job) => [job.id, job]),
  )
  return assets.map((asset) => jobs.get(asset.id) ?? asset)
}
