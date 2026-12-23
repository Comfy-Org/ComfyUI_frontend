import { getMediaTypeFromFilename } from '@/utils/formatUtil'

import { isCloud } from './types'

export function appendCloudResParam(
  params: URLSearchParams,
  filename?: string,
): void {
  if (!isCloud) return
  if (
    filename &&
    (getMediaTypeFromFilename(filename) !== 'image' ||
      filename.toLowerCase().endsWith('.svg'))
  )
    return
  params.set('res', '512')
}
