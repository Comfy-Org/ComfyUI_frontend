import type { AssetItem } from '@comfyorg/assets-core/schema'
import { compact, uniq } from 'es-toolkit'

import { resolveCloudAssetId } from '@/platform/assets/composables/useCloudAssetIdentity'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { expandAssetsForDownload } from '@/platform/assets/utils/assetExportPlan'

function listedOutputIds(asset: AssetItem): string[] | undefined {
  const { allOutputs = [], outputCount = 0 } =
    getOutputAssetMetadata(asset.user_metadata) ?? {}
  const ids = compact(allOutputs.map(({ assetId }) => assetId))
  const listsEveryOutput = outputCount > 1 && ids.length >= outputCount
  return listsEveryOutput ? ids : undefined
}

async function findOutputIds(asset: AssetItem): Promise<string[]> {
  const files = await expandAssetsForDownload([asset])
  return compact(await Promise.all(files.map(resolveCloudAssetId)))
}

/** The Cloud ids of every file the selected cards stand for, each once. A file without one is left out. */
export async function resolveSelectedFileIds(
  assets: AssetItem[],
): Promise<string[]> {
  const ids = await Promise.all(
    assets.map((asset) => listedOutputIds(asset) ?? findOutputIds(asset)),
  )
  return uniq(ids.flat())
}
