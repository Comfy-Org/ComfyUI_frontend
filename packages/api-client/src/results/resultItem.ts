import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import {
  getMediaTypeFromFilename,
  isHdrImageFilename
} from '@comfyorg/shared-frontend-utils/formatUtil'

export interface AugmentedResultItem extends ResultItem {
  filename: string
  mediaType: string
  mediaTypeIsResolved?: boolean
  nodeId: SerializedNodeId
  subfolder: string
  assetId?: string
  hash?: string
  display_name?: string
  content?: string
  format?: string
  frame_rate?: number
  url?: string
  filenameIsDisplayName?: boolean
  previewUrl?: string
}

const isVideoBySuffix = (item: AugmentedResultItem): boolean =>
  getMediaTypeFromFilename(item.filename) === 'video'
const isImageBySuffix = (item: AugmentedResultItem): boolean =>
  getMediaTypeFromFilename(item.filename) === 'image'
const isAudioBySuffix = (item: AugmentedResultItem): boolean =>
  getMediaTypeFromFilename(item.filename) === 'audio'

const hasResolvedMediaType = (item: AugmentedResultItem): boolean =>
  item.mediaTypeIsResolved === true

export function isVhsFormat(item: AugmentedResultItem): boolean {
  return !!item.format && !!item.frame_rate
}

export function isVideoResult(item: AugmentedResultItem): boolean {
  if (hasResolvedMediaType(item)) return item.mediaType === 'video'
  const isVideoByType =
    item.mediaType === 'video' || !!item.format?.startsWith('video/')
  return (
    isVideoBySuffix(item) ||
    (isVideoByType && !isImageBySuffix(item) && !isAudioBySuffix(item))
  )
}
export function isHdrResult(item: AugmentedResultItem): boolean {
  return isHdrImageFilename(item.filename)
}

export function hasStoredVideoPreview(
  item: AugmentedResultItem
): item is AugmentedResultItem & { preview_id: string } {
  return !!item.preview_id && isVideoResult(item)
}

export function isImageResult(item: AugmentedResultItem): boolean {
  if (hasResolvedMediaType(item)) return item.mediaType === 'images'
  return (
    isImageBySuffix(item) ||
    (item.mediaType === 'images' &&
      !isVideoBySuffix(item) &&
      !isAudioBySuffix(item))
  )
}

export function isAudioResult(item: AugmentedResultItem): boolean {
  if (hasResolvedMediaType(item)) return item.mediaType === 'audio'
  const isAudioByType =
    item.mediaType === 'audio' || !!item.format?.startsWith('audio/')
  return (
    isAudioBySuffix(item) ||
    (isAudioByType && !isImageBySuffix(item) && !isVideoBySuffix(item))
  )
}

export function is3DResult(item: AugmentedResultItem): boolean {
  return getMediaTypeFromFilename(item.filename) === '3D'
}

export function isTextResult(item: AugmentedResultItem): boolean {
  return (
    item.mediaType === 'text' ||
    getMediaTypeFromFilename(item.filename) === 'text'
  )
}

export function resultItemHtmlVideoType(
  item: AugmentedResultItem
): string | undefined {
  if (item.filename.endsWith('.webm')) return 'video/webm'
  if (item.filename.endsWith('.mp4')) return 'video/mp4'
  if (item.filename.endsWith('.mov')) return 'video/quicktime'
  if (isVhsFormat(item)) {
    if (item.format?.endsWith('webm')) return 'video/webm'
    if (item.format?.endsWith('mp4')) return 'video/mp4'
  }
  return undefined
}

export function resultItemHtmlAudioType(
  item: AugmentedResultItem
): string | undefined {
  if (item.filename.endsWith('.mp3')) return 'audio/mpeg'
  if (item.filename.endsWith('.wav')) return 'audio/wav'
  if (item.filename.endsWith('.ogg')) return 'audio/ogg'
  if (item.filename.endsWith('.flac')) return 'audio/flac'
  return undefined
}

export function resultItemSupportsPreview(item: AugmentedResultItem): boolean {
  return (
    isImageResult(item) ||
    isVideoResult(item) ||
    isAudioResult(item) ||
    is3DResult(item) ||
    isTextResult(item)
  )
}

export function filterPreviewableResults(
  items: readonly AugmentedResultItem[]
): AugmentedResultItem[] {
  return items.filter(resultItemSupportsPreview)
}
