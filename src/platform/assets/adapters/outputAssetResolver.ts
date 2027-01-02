import type {
  JobAssetsResult,
  JobOutputAsset,
} from '@comfyorg/api-client/jobs/jobTypes'
import type { ResultItemType } from '@comfyorg/api-client/resultItemTypeSchema'
import { filterPreviewableResults } from '@comfyorg/api-client/results/resultItem'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import type { AssetItem } from '@comfyorg/assets-core/schema'

import { getHistoryOutputSource } from '@/platform/assets/composables/historyOutputRequests'
import type { OutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { getOutputKey } from '@/platform/assets/utils/outputKeyUtil'
import { isCloud } from '@/platform/distribution/types'
import {
  getJobAssets,
  getJobAssetsResult,
  getJobDetail,
  getPreviewableOutputsFromJobDetail,
} from '@/platform/queue/services/jobOutputCache'
import { resultItemPreviewUrl, resultItemUrl } from '@/utils/resultItemUrl'

const storedOutputIdentityKey = Symbol('storedOutputIdentity')

type StoredOutputIdentity = {
  type: ResultItemType
  assetId?: string
  hash?: string
}

type WithStoredOutputIdentity = {
  [storedOutputIdentityKey]?: StoredOutputIdentity
}

function withStoredOutputIdentity(
  item: AssetItem,
  { type, assetId, hash }: AugmentedResultItem,
): AssetItem {
  if (!type) return item
  const identity: StoredOutputIdentity = { type, assetId, hash }
  return Object.assign(item, { [storedOutputIdentityKey]: identity })
}

/** Root, asset ID and stored hash of the grouped output an expanded stack item was built from. */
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
  excludeAssetId?: string
  excludeOutputKey?: string
}

type ResolveOutputAssetItemsOptions = {
  createdAt?: string
  excludeAssetId?: string
  excludeOutputKey?: string
  fallbackItems?: AssetItem[]
  requireComplete?: boolean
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

function unresolvedOutputId(jobId: string, outputKey: string) {
  return `${jobId}-${outputKey}`
}

export function isUnresolvedOutput(
  asset: AssetItem,
  metadata: OutputAssetMetadata,
) {
  const key = getOutputKey({
    nodeId: metadata.nodeId,
    subfolder: metadata.subfolder,
    filename: asset.name,
  })
  return key !== null && asset.id === unresolvedOutputId(metadata.jobId, key)
}

/**
 * Maps a job's outputs to AssetItems with ids derived from the composite
 * `[nodeId, subfolder, filename]` key. Records sharing a composite key are
 * dropped after the first to keep `:key` unique in VirtualGrid — colliding
 * ids cause Vue to reuse one DOM node and visibly duplicate the asset on
 * scroll.
 *
 * The dedupe key ignores `type`/`mediaType`/`format`/`frame_rate` because
 * those fields don't appear in `AssetItem.id`, so widening the key would
 * just let the collision propagate. The kept copy is the first one seen;
 * callers that reverse the input (e.g. `resolveOutputAssetItems`) retain
 * the last record in the API's original order.
 */
function mapOutputsToAssetItems({
  jobId,
  outputs,
  createdAt,
  executionTimeInSeconds,
  workflow,
  excludeAssetId,
  excludeOutputKey,
}: OutputAssetMapOptions): AssetItem[] {
  const createdAtValue = createdAt ?? new Date().toISOString()
  const seenOutputKeys = new Set<string>()

  return outputs.reduce<AssetItem[]>((items, output) => {
    const outputKey = getOutputKey(output)
    if (!output.filename || !outputKey || outputKey === excludeOutputKey) {
      return items
    }
    if (output.assetId && output.assetId === excludeAssetId) {
      return items
    }
    if (seenOutputKeys.has(outputKey)) {
      return items
    }
    seenOutputKeys.add(outputKey)

    const item: AssetItem = {
      id: output.assetId || unresolvedOutputId(jobId, outputKey),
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

/**
 * Overlays a resolved job asset onto a synthesized output item, linking it to
 * the asset system: the placeholder `<jobId>-<outputKey>` id becomes the real
 * asset id, and size/mime/preview are filled from the endpoint.
 *
 * `user_metadata` is left untouched. Its `nodeId` and `subfolder` come from
 * the same output entry and are read back as a pair — `useOutputStacks` rebuilds
 * `getOutputKey({ nodeId, subfolder, filename })` to exclude the output already
 * on screen — so overwriting only `nodeId` with the endpoint's (hash-correlated,
 * possibly disagreeing) `node_id` would describe an output that does not exist.
 * The endpoint's `node_id` is used to disambiguate matches instead, not to
 * relabel an item whose own `nodeId` is already required to be present.
 */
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

/**
 * Composite `(filename, node id)` key. The node id is stringified because the
 * output side carries a `SerializedNodeId` (`string | number`) while the
 * endpoint always sends a string, and `9` must pair with `'9'`.
 */
function nodeScopedName(name: string, nodeId: unknown): string | null {
  return typeof nodeId === 'string' || typeof nodeId === 'number'
    ? JSON.stringify([name, String(nodeId)])
    : null
}

/**
 * Indexes items and assets under a shared key and returns a lookup that pairs
 * them only when the key identifies exactly one of each. A null key (the field
 * it needs is absent) is never indexed, so it can never pair.
 */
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

/**
 * Resolves persisted job outputs to real asset entities via
 * GET /api/jobs/{job_id}/assets, matching by filename (the stable identifier
 * across the history and asset id spaces). Cloud-only; degrades to the
 * unresolved items when the endpoint returns nothing (e.g. not yet deployed).
 *
 * An output that already carries an asset ID is matched only on that ID.
 *
 * A filename duplicated on either side — among the outputs or among the
 * returned assets — falls back to `(filename, node_id)`, which separates the
 * common collision of one filename written by two different nodes. An output
 * still ambiguous under that pair, or whose asset carries no `node_id`, is
 * left unresolved: `zJobOutputAsset` carries no subfolder and the endpoint's
 * ordering is unspecified, so nothing else pairs duplicates reliably, and a
 * wrong pairing would render one file's preview under another's identity.
 */
async function enrichWithJobAssets(
  jobId: string,
  items: AssetItem[],
  loadAssets: LoadAssets,
): Promise<OutputAssetResolution> {
  if (!items.length) return { items, complete: true }

  let jobAssets: JobOutputAsset[]
  let complete: boolean
  try {
    const result = await loadAssets(jobId)
    if (Array.isArray(result)) {
      jobAssets = result
      complete = false
    } else {
      jobAssets = result.assets
      complete = result.complete
    }
  } catch (error) {
    console.error(`Failed to enrich job ${jobId} with assets:`, error)
    return { items, complete: false }
  }
  if (!jobAssets.length) return { items, complete: false }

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

  const enriched = items.map((item) => {
    const knownAssetId = getStoredOutputIdentity(item)?.assetId
    if (knownAssetId) {
      const ownAsset = jobAssets.find(({ id }) => id === knownAssetId)
      return ownAsset ? overlayJobAsset(item, ownAsset) : item
    }
    const match =
      matchByName(item.name) ??
      matchByNodeScopedName(
        nodeScopedName(item.name, item.user_metadata?.nodeId),
      )
    return match ? overlayJobAsset(item, match) : item
  })
  return { items: enriched, complete }
}

export function mapResolvedHistoryAssetItems(
  asset: AssetItem,
  metadata: OutputAssetMetadata,
  outputs: AugmentedResultItem[],
): AssetItem[] {
  return mapOutputsToAssetItems({
    jobId: metadata.jobId,
    outputs: [...filterPreviewableResults(outputs)].reverse(),
    createdAt: asset.created_at,
    executionTimeInSeconds: metadata.executionTimeInSeconds,
    workflow: metadata.workflow,
  })
}

async function loadFullOutputs(
  metadata: OutputAssetMetadata,
): Promise<AugmentedResultItem[] | undefined> {
  const source = getHistoryOutputSource(metadata)
  if (source) {
    const resolved = await source.load()
    return resolved && filterPreviewableResults(resolved)
  }
  const detail = await getJobDetail(metadata.jobId)
  return detail?.outputs === undefined
    ? undefined
    : getPreviewableOutputsFromJobDetail(detail)
}

type OutputAssetResolution = {
  items: AssetItem[]
  /** False when outputs or asset enrichment fell back to partial data. */
  complete: boolean
}

/** Resolves a job's outputs and reports whether the result is complete. */
export async function resolveOutputAssetResolution(
  metadata: OutputAssetMetadata,
  options: ResolveOutputAssetItemsOptions = {},
): Promise<OutputAssetResolution> {
  return resolveOutputs(metadata, getJobAssetsResult, options)
}

type LoadAssets = (jobId: string) => Promise<JobAssetsResult | JobOutputAsset[]>

async function resolveOutputs(
  metadata: OutputAssetMetadata,
  loadAssets: LoadAssets,
  {
    createdAt,
    excludeAssetId,
    excludeOutputKey,
    fallbackItems,
    requireComplete,
  }: ResolveOutputAssetItemsOptions = {},
): Promise<OutputAssetResolution> {
  let outputsToDisplay = metadata.allOutputs ?? []
  if (shouldLoadFullOutputs(metadata.outputCount, outputsToDisplay.length)) {
    const resolved = await loadFullOutputs(metadata)
    if (resolved !== undefined) {
      if (resolved.length) outputsToDisplay = resolved
    } else if (requireComplete && getHistoryOutputSource(metadata))
      return { items: [], complete: false }
    else if (fallbackItems) return { items: fallbackItems, complete: false }
    else return { ...(await mapAndEnrich()), complete: false }
  }
  return mapAndEnrich()

  async function mapAndEnrich() {
    const items = mapOutputsToAssetItems({
      jobId: metadata.jobId,
      outputs: [...outputsToDisplay].reverse(),
      createdAt,
      executionTimeInSeconds: metadata.executionTimeInSeconds,
      workflow: metadata.workflow,
      excludeAssetId,
      excludeOutputKey,
    })
    return isCloud
      ? enrichWithJobAssets(metadata.jobId, items, loadAssets)
      : { items, complete: true }
  }
}

export async function resolveOutputAssetItems(
  metadata: OutputAssetMetadata,
  options: ResolveOutputAssetItemsOptions = {},
): Promise<AssetItem[]> {
  return (await resolveOutputs(metadata, getJobAssets, options)).items
}
