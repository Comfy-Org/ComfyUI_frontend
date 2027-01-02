import type { ResultItemType } from '@comfyorg/api-client/resultItemTypeSchema'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { getAssetSubfolder, getAssetType } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import {
  getMediaTypeFromFilename,
  isHdrImageFilename,
} from '@comfyorg/shared-frontend-utils/formatUtil'

import { isGeneratedTempOutput } from '@/platform/assets/adapters/outputAssetMappers'
import { getStoredOutputIdentity } from '@/platform/assets/adapters/outputAssetResolver'
import { getAssetInlineMediaUrl } from '@/platform/assets/utils/assetUrlUtil'
import { isCloud } from '@/platform/distribution/types'
import { isResultItemType } from '@/utils/typeGuardUtil'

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
  asset: Pick<AssetItem, 'name'>,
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
  '3d',
]

/** Whether the details modal shows this asset; other types keep their own dialog. */
export function isHostedInDetailsModal(asset: Pick<AssetItem, 'name'>) {
  return DETAILS_MODAL_VIEWERS.includes(resolveAssetViewer(asset))
}

function resultItemRoot(asset: AssetItem): ResultItemType {
  if (isGeneratedTempOutput(asset)) return 'temp'
  const root = getStoredOutputIdentity(asset)?.type ?? getAssetType(asset)
  return isResultItemType(root) ? root : 'output'
}

/** The asset in the shape the queue's result viewers take. */
export function assetToResultItem(asset: AssetItem): AugmentedResultItem {
  const mediaType = getMediaTypeFromFilename(asset.name)
  return {
    filename: asset.name,
    subfolder: getAssetSubfolder(asset),
    type: resultItemRoot(asset),
    nodeId: '0',
    mediaType: mediaType === 'image' ? 'images' : mediaType,
    url: getAssetInlineMediaUrl(asset),
    filenameIsDisplayName: isCloud,
  }
}
