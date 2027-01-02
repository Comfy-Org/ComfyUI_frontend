import { getAssetType } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'

import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { getOutputKey } from '@/platform/assets/utils/outputKeyUtil'

type SelectedJobOutputs = {
  expectedCount: number
  outputKeys: Set<string>
}

export function getAssetOutputCount(
  asset: Pick<AssetItem, 'user_metadata'>,
): number {
  const count = asset.user_metadata?.outputCount
  return typeof count === 'number' && count > 0 ? count : 1
}

export function getTotalAssetOutputCount(assets: readonly AssetItem[]): number {
  const individualCounts = new Map<string, number>()
  const outputsByJobId = new Map<string, SelectedJobOutputs>()

  for (const asset of assets) {
    const assetType = getAssetType(asset)
    const isJobOutput = assetType === 'output' || assetType === 'temp'
    const metadata = isJobOutput
      ? getOutputAssetMetadata(asset.user_metadata)
      : null

    if (!metadata) {
      individualCounts.set(
        asset.id,
        isJobOutput ? getAssetOutputCount(asset) : 1,
      )
      continue
    }

    let selectedOutputs = outputsByJobId.get(metadata.jobId)
    if (!selectedOutputs) {
      selectedOutputs = { expectedCount: 0, outputKeys: new Set<string>() }
      outputsByJobId.set(metadata.jobId, selectedOutputs)
    }

    selectedOutputs.expectedCount = Math.max(
      selectedOutputs.expectedCount,
      getAssetOutputCount(asset),
    )
    selectedOutputs.outputKeys.add(
      getOutputKey({
        nodeId: metadata.nodeId,
        subfolder: metadata.subfolder,
        filename: asset.name,
      }) ?? `asset:${asset.id}`,
    )
  }

  let total = 0
  for (const count of individualCounts.values()) total += count
  for (const { expectedCount, outputKeys } of outputsByJobId.values()) {
    total += Math.max(expectedCount, outputKeys.size)
  }
  return total
}
