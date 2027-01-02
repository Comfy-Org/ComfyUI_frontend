import {
  getAssetFileUrl,
  getAssetUrl,
} from '@/platform/assets/utils/assetUrlUtil'
import { isCloud } from '@/platform/distribution/types'

/** File URL of an attached asset: by its input filename on Cloud or without an asset id, else by its asset id. */
export function attachmentFileUrl({
  ref,
  id,
}: {
  ref: string
  id?: string
}): string {
  if (!id || isCloud) return getAssetUrl({ name: ref, tags: ['input'] })
  return getAssetFileUrl(
    { id, name: ref, tags: ['input'] },
    { disposition: 'inline' },
  )
}
