import type { AssetItem } from '@comfyorg/assets-core/schema'
import { getAssetMetadataDimensions } from '@comfyorg/assets-core/metadata'
import type { ImageDimensions } from '@comfyorg/assets-core/metadata'
import type { MediaKind } from '@comfyorg/assets-core/media'
import { getAssetMediaType } from '@comfyorg/assets-core/media'
import { resolveMediaSrc } from '@/platform/assets/utils/assetUrlUtil'
import { iconForMediaType } from '@/platform/assets/utils/mediaIconUtil'
import { api } from '@/scripts/api'

export interface MediaPreview {
  src?: string
  icon: string
  mediaType: MediaKind
  dimensions?: ImageDimensions | 'unknown'
}

type PreviewSource = Pick<AssetItem, 'name'> &
  Partial<
    Pick<
      AssetItem,
      'preview_id' | 'preview_url' | 'thumbnail_url' | 'metadata' | 'mime_type'
    >
  >

export function assetPreview(asset: PreviewSource): MediaPreview {
  const hasThumbnail = Boolean(
    asset.preview_id ||
    (asset.thumbnail_url && asset.thumbnail_url !== asset.preview_url)
  )
  const mediaType = hasThumbnail ? 'image' : getAssetMediaType(asset)
  const src = asset.preview_id
    ? api.apiURL(`/assets/${asset.preview_id}/content?disposition=inline`)
    : resolveMediaSrc(asset.thumbnail_url || asset.preview_url) || undefined
  return {
    src,
    icon: iconForMediaType(getAssetMediaType(asset)),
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
