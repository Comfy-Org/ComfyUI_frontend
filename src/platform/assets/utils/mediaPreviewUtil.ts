import type { AssetItem } from '@comfyorg/assets-core/schema'
import { getAssetMetadataDimensions } from '@comfyorg/assets-core/metadata'
import type { ImageDimensions } from '@comfyorg/assets-core/metadata'
import type { MediaKind } from '@comfyorg/assets-core/media'
import { resolveMediaSrc } from '@/platform/assets/utils/assetUrlUtil'
import { iconForFilename } from '@/platform/assets/utils/mediaIconUtil'
import { getMediaTypeFromFilename } from '@/utils/formatUtil'
import {
  hdrPreviewAssetUrl,
  isHdrImageFilename,
  isHdrImageUrl
} from '@/utils/hdrFormatUtil'

export interface MediaPreview {
  src?: string
  icon: string
  mediaType: MediaKind
  dimensions?: ImageDimensions | 'unknown'
}

type PreviewSource = Pick<AssetItem, 'name'> &
  Partial<
    Pick<AssetItem, 'preview_id' | 'preview_url' | 'thumbnail_url' | 'metadata'>
  >

function previewSrc(
  asset: PreviewSource,
  mediaType: MediaKind
): string | undefined {
  if (isHdrImageFilename(asset.name))
    return asset.preview_id
      ? hdrPreviewAssetUrl(asset.preview_id)
      : [asset.thumbnail_url, asset.preview_url]
          .filter((url) => !isHdrImageUrl(url))
          .map(resolveMediaSrc)
          .find(Boolean)
  if (mediaType === 'image')
    return (
      resolveMediaSrc(asset.thumbnail_url || asset.preview_url) || undefined
    )
  if (mediaType === 'video')
    return resolveMediaSrc(asset.preview_url) || undefined
  return undefined
}

export function assetPreview(asset: PreviewSource): MediaPreview {
  const mediaType = getMediaTypeFromFilename(asset.name)
  const src = previewSrc(asset, mediaType)
  return {
    src,
    icon: iconForFilename(asset.name),
    mediaType,
    dimensions:
      getAssetMetadataDimensions(asset) ??
      (mediaType === 'image' &&
      src &&
      src !== resolveMediaSrc(asset.preview_url)
        ? 'unknown'
        : undefined)
  }
}
