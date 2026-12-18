import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { getAssetSubfolder } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import {
  getMediaTypeFromFilename,
  isHdrImageFilename
} from '@comfyorg/shared-frontend-utils/formatUtil'

import { getAssetInlineMediaUrl } from '@/platform/assets/utils/assetUrlUtil'
import { isCloud } from '@/platform/distribution/types'

export type AssetViewerKind =
  | 'image'
  | 'video'
  | 'audio'
  | 'text'
  | 'hdr'
  | '3d'
  | 'none'

/** Which viewer shows this asset's file. */
export function resolveAssetViewer(
  asset: Pick<AssetItem, 'name'>
): AssetViewerKind {
  if (isHdrImageFilename(asset.name)) return 'hdr'
  const mediaType = getMediaTypeFromFilename(asset.name)
  if (mediaType === '3D') return '3d'
  if (mediaType === 'other') return 'none'
  return mediaType
}

const DETAILS_MODAL_VIEWERS: readonly AssetViewerKind[] = [
  'image',
  'video',
  'audio',
  'text',
  'hdr',
  '3d'
]

/** Whether the details modal shows this asset; other types keep their own dialog. */
export function isHostedInDetailsModal(asset: Pick<AssetItem, 'name'>) {
  return DETAILS_MODAL_VIEWERS.includes(resolveAssetViewer(asset))
}

/** The asset in the shape the queue's result viewers take. */
export function assetToResultItem(asset: AssetItem): AugmentedResultItem {
  const mediaType = getMediaTypeFromFilename(asset.name)
  return {
    filename: asset.name,
    subfolder: getAssetSubfolder(asset),
    type: 'output',
    nodeId: '0',
    mediaType: mediaType === 'image' ? 'images' : mediaType,
    url: getAssetInlineMediaUrl(asset),
    preview_id: asset.preview_id ?? undefined,
    filenameIsDisplayName: isCloud
  }
}
