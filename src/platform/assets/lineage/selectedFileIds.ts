import type { AssetItem } from '@comfyorg/assets-core/schema'
import { compact, uniq } from 'es-toolkit'

import { getCloudAssetId } from '@/platform/assets/composables/useCloudAssetIdentity'
import type { OutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { api } from '@/scripts/api'

function listedOutputIds({
  allOutputs = [],
  outputCount = 0,
}: OutputAssetMetadata): string[] {
  const ids = compact(allOutputs.map(({ assetId }) => assetId))
  return ids.length >= outputCount ? ids : []
}

async function findFileIds(asset: AssetItem): Promise<string[] | undefined> {
  const metadata = getOutputAssetMetadata(asset.user_metadata)
  const ownIds = compact([getCloudAssetId(asset)])
  if (!metadata) return ownIds

  const isJobCard = metadata.outputCount !== undefined
  const knownIds = isJobCard ? listedOutputIds(metadata) : ownIds
  if (knownIds.length > 0) return knownIds

  const { assets, complete } = await api.getJobAssets(metadata.jobId)
  if (!complete) return undefined
  if (isJobCard) return assets.map(({ id }) => id)

  const shownName = asset.display_name ?? asset.name
  const matches = assets.filter(({ name }) => name === shownName)
  return matches.length > 1 ? undefined : matches.map(({ id }) => id)
}

/**
 * The Cloud ids of every file the selected cards stand for, each once, or
 * undefined when some could not be read. A file with no Cloud asset is left out.
 */
export async function resolveSelectedFileIds(
  assets: AssetItem[],
): Promise<string[] | undefined> {
  const idsByCard = await Promise.all(assets.map(findFileIds))
  const readableIds = idsByCard.filter((ids) => ids !== undefined)
  return readableIds.length === assets.length
    ? uniq(readableIds.flat())
    : undefined
}
