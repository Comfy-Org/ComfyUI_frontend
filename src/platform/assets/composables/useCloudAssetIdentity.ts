import type { AssetItem } from '@comfyorg/assets-core/schema'
import { readonly, shallowRef, toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'
import { z } from 'zod'

import {
  getStoredOutputIdentity,
  resolveOutputAssetItems,
} from '@/platform/assets/adapters/outputAssetResolver'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { getAssetContentId } from '@/platform/assets/utils/assetUrlUtil'
import { getOutputKey } from '@/platform/assets/utils/outputKeyUtil'
import { getJobAssets } from '@/platform/queue/services/jobOutputCache'

interface CloudAssetIdentity {
  id: string
  hash?: string
}

const cloudIdSchema = z.uuid()

const CANONICAL_OR_STORAGE_KEY_HASH =
  /^(?:blake3:)?([a-f0-9]{64})(?:\.[^/.]{1,32})?$/

function toContentHash(storedHash: string | null | undefined) {
  const digest = storedHash?.match(CANONICAL_OR_STORAGE_KEY_HASH)?.[1]
  return digest && `blake3:${digest}`
}

function getCloudAssetId(asset: AssetItem): string | undefined {
  const id = getStoredOutputIdentity(asset)?.assetId ?? getAssetContentId(asset)
  const jobId = getOutputAssetMetadata(asset.user_metadata)?.jobId
  if (id === jobId || id === asset.job_id) return undefined
  return cloudIdSchema.safeParse(id).data
}

function getOwnIdentity(asset: AssetItem): CloudAssetIdentity | undefined {
  const id = getCloudAssetId(asset)
  if (!id) return undefined
  const storedHash = asset.hash ?? getStoredOutputIdentity(asset)?.hash
  return { id, hash: toContentHash(storedHash) }
}

async function findJobOutputIdentity(
  asset: AssetItem,
): Promise<CloudAssetIdentity | undefined> {
  const metadata = getOutputAssetMetadata(asset.user_metadata)
  if (!metadata) return undefined
  const outputKey = getOutputKey({ ...metadata, filename: asset.name })
  if (!outputKey) return undefined
  const outputs = await resolveOutputAssetItems(metadata, { fallbackItems: [] })
  const output = outputs.find(
    ({ name, user_metadata }) =>
      getOutputKey({
        ...getOutputAssetMetadata(user_metadata),
        filename: name,
      }) === outputKey,
  )
  return output && getOwnIdentity(output)
}

async function findJobAssetHash(
  asset: AssetItem,
  id: string,
): Promise<string | undefined> {
  const jobId = getOutputAssetMetadata(asset.user_metadata)?.jobId
  if (!jobId) return undefined
  const jobAssets = await getJobAssets(jobId).catch(() => [])
  return toContentHash(jobAssets.find((jobAsset) => jobAsset.id === id)?.hash)
}

/**
 * The Cloud id and `blake3:<hex>` content hash of the file an item shows, or
 * undefined when it has no Cloud asset. Never a job id or a client-made id.
 */
export async function resolveCloudAssetIdentity(
  asset: AssetItem,
): Promise<CloudAssetIdentity | undefined> {
  const identity = getOwnIdentity(asset) ?? (await findJobOutputIdentity(asset))
  if (!identity || identity.hash) return identity
  const { id } = identity
  return { id, hash: await findJobAssetHash(asset, id) }
}

/** The Cloud id of the file an item shows, without looking up its hash. */
export async function resolveCloudAssetId(
  asset: AssetItem,
): Promise<string | undefined> {
  return getCloudAssetId(asset) ?? (await findJobOutputIdentity(asset))?.id
}

/** Tracks {@link resolveCloudAssetIdentity} for the current asset; no asset, no lookup. */
export function useCloudAssetIdentity(
  asset: MaybeRefOrGetter<AssetItem | undefined>,
) {
  const identity = shallowRef<CloudAssetIdentity>()

  watch(
    () => toValue(asset),
    async (current) => {
      const own = current && getOwnIdentity(current)
      identity.value = own
      if (!current || own?.hash) return
      const resolved = await resolveCloudAssetIdentity(current)
      if (toValue(asset) === current) identity.value = resolved
    },
    { immediate: true },
  )

  return readonly(identity)
}
