import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { isImageResult } from '@comfyorg/api-client/results/resultItem'
import { isHdrImageFilename } from '@comfyorg/shared-frontend-utils/formatUtil'

import { appendCloudResParam } from '@/platform/distribution/cloudPreviewUtil'
import { isCloud } from '@/platform/distribution/types'
import { api } from '@/scripts/api'
import { hdrPreviewAssetUrl } from '@/utils/hdrFormatUtil'

function resultItemUrlParams(item: AugmentedResultItem): URLSearchParams {
  const params = new URLSearchParams()
  params.set('filename', item.filename)
  params.set('type', item.type ?? '')
  params.set('subfolder', item.subfolder)
  if (item.format) params.set('format', item.format)
  if (item.frame_rate) params.set('frame_rate', item.frame_rate.toString())
  return params
}

export function resultItemUrl(item: AugmentedResultItem): string {
  if (item.url !== undefined) return item.url
  if (!item.filename) return ''
  return api.apiURL('/view?' + resultItemUrlParams(item))
}

interface ResultItemPreviewUrlOptions {
  fullRes?: boolean
  localThumbnailSize?: number
  previewFormat?: string
  rand?: string
}

export function resultItemPreviewUrl(
  item: AugmentedResultItem,
  options: ResultItemPreviewUrlOptions = {},
): string {
  if (isHdrImageFilename(item.filename))
    return (
      item.previewUrl ??
      (item.preview_id ? hdrPreviewAssetUrl(item.preview_id) : '')
    )
  if (options.fullRes) return resultItemUrl(item)
  if (item.previewUrl !== undefined) return item.previewUrl
  if (item.url !== undefined) return item.url
  const params = resultItemUrlParams(item)
  if (isImageResult(item)) {
    if (
      !isCloud &&
      options.localThumbnailSize &&
      /\.(?:jpe?g|png)$/i.test(item.filename) &&
      api.serverSupportsFeature('view_image_resize')
    ) {
      params.set('res', String(options.localThumbnailSize))
    } else {
      appendCloudResParam(params, item.filename)
    }
  }
  const url = item.filename ? api.apiURL('/view?' + params) : ''
  return url + (options.previewFormat ?? '') + (options.rand ?? '')
}

export function resultItemVhsAdvancedPreviewUrl(
  item: AugmentedResultItem,
): string {
  return api.apiURL('/viewvideo?' + resultItemUrlParams(item))
}

export function resultItemUrlWithTimestamp(item: AugmentedResultItem): string {
  return `${resultItemUrl(item)}&t=${+new Date()}`
}

export function findResultIndexByUrl(
  items: readonly AugmentedResultItem[],
  url?: string,
): number {
  if (!url) return 0
  const idx = items.findIndex((item) => resultItemUrl(item) === url)
  return idx >= 0 ? idx : 0
}
