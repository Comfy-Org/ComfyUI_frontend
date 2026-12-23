import type { JobOutputAsset } from '@comfyorg/api-client/jobs/jobTypes'
import type { ResultItemType } from '@comfyorg/api-client/resultItemTypeSchema'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import type { AssetItem } from '@comfyorg/assets-core/schema'

import type { OutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { getOutputKey } from '@/platform/assets/utils/outputKeyUtil'
import { isCloud } from '@/platform/distribution/types'
import {
  getJobAssets,
  getJobDetail,
  getPreviewableOutputsFromJobDetail,
} from '@/platform/queue/services/jobOutputCache'
import { resultItemPreviewUrl, resultItemUrl } from '@/utils/resultItemUrl'

const storedOutputIdentityKey = Symbol('storedOutputIdentity')

type StoredOutputIdentity = {
  type: ResultItemType
  hash?: string
}

type WithStoredOutputIdentity = {
  [storedOutputIdentityKey]?: StoredOutputIdentity
}

function withStoredOutputIdentity(
  item: AssetItem,
  { type, hash }: AugmentedResultItem,
): AssetItem {
  if (!type) return item
  const identity: StoredOutputIdentity = { type, hash }
  return Object.assign(item, { [storedOutputIdentityKey]: identity })
}

export function getStoredOutputIdentity(
  asset: AssetItem & WithStoredOutputIdentity,
): StoredOutputIdentity | undefined {
  return asset[storedOutputIdentityKey]
}

type OutputAssetMapOptions = {
  jobId: string
  outputs: readonly AugmentedResultItem[]
  createdAt?: string
  executionTimeInSeconds?: number
  workflow?: OutputAssetMetadata['workflow']
  excludeOutputKey?: string
}

type ResolveOutputAssetItemsOptions = {
  createdAt?: string
  excludeOutputKey?: string
  fallbackItems?: AssetItem[]
}

function shouldLoadFullOutputs(
  outputCount: OutputAssetMetadata['outputCount'],
  outputsLength: number,
): boolean {
  return (
    typeof outputCount === 'number' &&
    outputCount > 1 &&
    outputsLength < outputCount
  )
}

function mapOutputsToAssetItems({
  jobId,
  outputs,
  createdAt,
  executionTimeInSeconds,
  workflow,
  excludeOutputKey,
}: OutputAssetMapOptions): AssetItem[] {
  const createdAtValue = createdAt ?? new Date().toISOString()
  const seenOutputKeys = new Set<string>()

  return outputs.reduce<AssetItem[]>((items, output) => {
    const outputKey = getOutputKey(output)
    if (!output.filename || !outputKey || outputKey === excludeOutputKey) {
      return items
    }
    if (seenOutputKeys.has(outputKey)) {
      return items
    }
    seenOutputKeys.add(outputKey)

    const item: AssetItem = {
      id: output.assetId || `${jobId}-${outputKey}`,
      name: output.filename,
      display_name: output.display_name,
      size: 0,
      created_at: createdAtValue,
      updated_at: createdAtValue,
      tags: ['output'],
      thumbnail_url: resultItemPreviewUrl(output),
      preview_url: resultItemUrl(output),
      user_metadata: {
        jobId,
        nodeId: output.nodeId,
        subfolder: output.subfolder,
        executionTimeInSeconds,
        workflow,
      },
    }
    items.push(withStoredOutputIdentity(item, output))

    return items
  }, [])
}

function overlayJobAsset(item: AssetItem, asset: JobOutputAsset): AssetItem {
  return {
    ...item,
    id: asset.id,
    size: asset.size ?? item.size,
    mime_type: asset.mime_type ?? item.mime_type,
    preview_url: asset.preview_url ?? item.preview_url,
    thumbnail_url: item.thumbnail_url ?? asset.preview_url ?? undefined,
  }
}

function nodeScopedName(name: string, nodeId: unknown): string | null {
  return typeof nodeId === 'string' || typeof nodeId === 'number'
    ? JSON.stringify([name, String(nodeId)])
    : null
}

function createUniquePairing(
  items: readonly AssetItem[],
  jobAssets: readonly JobOutputAsset[],
  keyOfItem: (item: AssetItem) => string | null,
  keyOfAsset: (asset: JobOutputAsset) => string | null,
): (key: string | null) => JobOutputAsset | null {
  const assetsByKey = new Map<string, JobOutputAsset[]>()
  for (const asset of jobAssets) {
    const key = keyOfAsset(asset)
    if (key === null) continue
    const existing = assetsByKey.get(key)
    if (existing) {
      existing.push(asset)
    } else {
      assetsByKey.set(key, [asset])
    }
  }

  const itemCounts = new Map<string, number>()
  for (const item of items) {
    const key = keyOfItem(item)
    if (key === null) continue
    itemCounts.set(key, (itemCounts.get(key) ?? 0) + 1)
  }

  return (key) => {
    if (key === null) return null
    const candidates = assetsByKey.get(key)
    return candidates?.length === 1 && itemCounts.get(key) === 1
      ? candidates[0]
      : null
  }
}

async function enrichWithJobAssets(
  jobId: string,
  items: AssetItem[],
): Promise<AssetItem[]> {
  if (!items.length) return items

  let jobAssets: JobOutputAsset[]
  try {
    jobAssets = await getJobAssets(jobId)
  } catch (error) {
    console.error(`Failed to enrich job ${jobId} with assets:`, error)
    return items
  }
  if (!jobAssets.length) return items

  const matchByName = createUniquePairing(
    items,
    jobAssets,
    (item) => item.name,
    (asset) => asset.name,
  )
  const matchByNodeScopedName = createUniquePairing(
    items,
    jobAssets,
    (item) => nodeScopedName(item.name, item.user_metadata?.nodeId),
    (asset) => nodeScopedName(asset.name, asset.node_id),
  )

  return items.map((item) => {
    const match =
      matchByName(item.name) ??
      matchByNodeScopedName(
        nodeScopedName(item.name, item.user_metadata?.nodeId),
      )
    return match ? overlayJobAsset(item, match) : item
  })
}

export async function resolveOutputAssetItems(
  metadata: OutputAssetMetadata,
  {
    createdAt,
    excludeOutputKey,
    fallbackItems,
  }: ResolveOutputAssetItemsOptions = {},
): Promise<AssetItem[]> {
  let outputsToDisplay = metadata.allOutputs ?? []
  if (shouldLoadFullOutputs(metadata.outputCount, outputsToDisplay.length)) {
    const jobDetail = await getJobDetail(metadata.jobId)
    if (!jobDetail && fallbackItems) return fallbackItems
    const previewableOutputs = getPreviewableOutputsFromJobDetail(jobDetail)
    if (previewableOutputs.length) {
      outputsToDisplay = previewableOutputs
    }
  }

  const items = mapOutputsToAssetItems({
    jobId: metadata.jobId,
    outputs: [...outputsToDisplay].reverse(),
    createdAt,
    executionTimeInSeconds: metadata.executionTimeInSeconds,
    workflow: metadata.workflow,
    excludeOutputKey,
  })

  return isCloud ? enrichWithJobAssets(metadata.jobId, items) : items
}
