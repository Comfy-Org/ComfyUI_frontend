import type {
  ImageFilterRequest,
  ImageFilterResponse,
} from '@/core/graph/preview/imageFilterMessages'
import { applyFilter } from '@/core/graph/preview/imageFilters'

self.onmessage = ({ data }: MessageEvent<ImageFilterRequest>) => {
  const filtered: ImageFilterResponse = applyFilter(
    data.pixels,
    data.filter,
    data.params,
  )
  self.postMessage(filtered, {
    transfer: filtered ? [filtered.data.buffer] : [],
  })
}

self.onmessageerror = () =>
  self.reportError(
    new Error('The image filter worker could not read its request'),
  )
