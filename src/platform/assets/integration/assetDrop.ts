import { zResultItem } from '@comfyorg/api-client/executionTypes'
import type { MediaKind } from '@comfyorg/assets-core/media'
import { zMediaKindSchema } from '@comfyorg/assets-core/media'
import { z } from 'zod'

import { MIME_ASSET_INFO } from '@/platform/assets/constants/assetDrag'
import type { DroppedFile } from '@/utils/eventUtils'
import {
  fetchDroppedFile,
  fileNameFromUri,
  getDroppedFiles,
  getDroppedUri,
} from '@/utils/eventUtils'

const zDraggedAssetInfo = zResultItem.and(
  z.object({
    stored_name: z.string().optional(),
    attachment_ref: z.string().min(1).optional(),
    media_kind: zMediaKindSchema.optional(),
    preview_url: z.url().optional(),
    media_url: z.url().optional(),
  }),
)

export function parseAssetInfo(dataTransfer: DataTransfer) {
  const assetString = dataTransfer.getData(MIME_ASSET_INFO)
  try {
    return zDraggedAssetInfo.safeParse(JSON.parse(assetString)).data
  } catch {
    return undefined
  }
}

export interface DroppedAsset extends DroppedFile {
  storedName?: string
  kind?: MediaKind
  previewUrl?: string
  mediaUrl?: string
}

export function getDroppedAsset(
  dataTransfer: DataTransfer,
): DroppedAsset | undefined {
  const asset = parseAssetInfo(dataTransfer)
  const name = asset?.display_name ?? asset?.filename
  const uri = getDroppedUri(dataTransfer)
  const ref = asset?.attachment_ref
  const fallbackName = ref ?? (uri && fileNameFromUri(uri))
  if (!fallbackName) return undefined

  return {
    name: name || fallbackName,
    storedName: asset?.stored_name || (ref && asset.filename) || undefined,
    uri,
    ref,
    kind: asset?.media_kind,
    previewUrl: asset?.preview_url,
    mediaUrl: asset?.media_url,
  }
}

const uriOnlyFiles = new WeakSet<File>()

export function isUriOnlyDrop(file: File): boolean {
  return uriOnlyFiles.has(file)
}

export async function extractFilesFromDragEvent(
  event: DragEvent,
): Promise<File[]> {
  if (!event.dataTransfer) return []

  const files = getDroppedFiles(event.dataTransfer)
  if (files.length > 0) return files

  const asset = getDroppedAsset(event.dataTransfer)
  if (!asset) return []

  const uriOnly = !parseAssetInfo(event.dataTransfer)
  const file = await fetchDroppedFile(asset, { inferJsonType: uriOnly })
  if (file && uriOnly) uriOnlyFiles.add(file)
  return file ? [file] : []
}
