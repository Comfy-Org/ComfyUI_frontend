import { appendCloudResParam } from '@/platform/distribution/cloudPreviewUtil'
import { parseAnnotatedPath } from '@/utils/createAnnotatedPath'

const GRID_THUMBNAIL_PREVIEW_FORMAT = 'webp;75'

export function getGridThumbnailUrl(url: string): string {
  if (!url) return url
  let parsed: URL
  try {
    parsed = new URL(url, window.location.origin)
  } catch {
    return url
  }
  if (!parsed.pathname.endsWith('/view')) return url

  const { searchParams } = parsed
  const filename = searchParams.get('filename') ?? undefined
  const serverCannotRasterizePreview =
    !!filename && filename.toLowerCase().endsWith('.svg')
  appendCloudResParam(searchParams, filename)
  if (!serverCannotRasterizePreview && !searchParams.has('preview'))
    searchParams.set('preview', GRID_THUMBNAIL_PREVIEW_FORMAT)

  return url.startsWith('http')
    ? parsed.toString()
    : `${parsed.pathname}${parsed.search}`
}

export function extractWidgetStringValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (
    value &&
    typeof value === 'object' &&
    'filename' in value &&
    typeof value.filename === 'string'
  )
    return value.filename
  return undefined
}

export function parseImageWidgetValue(raw: string): {
  filename: string
  subfolder: string
  type: string
} {
  const { filepath, rootFolder: type } = parseAnnotatedPath(raw)
  const path = filepath.replaceAll('\\', '/')
  const slashIndex = path.lastIndexOf('/')
  return {
    filename: path.slice(slashIndex + 1),
    subfolder: path.slice(0, Math.max(slashIndex, 0)),
    type,
  }
}

export const is_all_same_aspect_ratio = (imgs: HTMLImageElement[]): boolean => {
  if (!imgs.length || imgs.length === 1) return true

  const ratio = imgs[0].naturalWidth / imgs[0].naturalHeight

  for (let i = 1; i < imgs.length; i++) {
    const this_ratio = imgs[i].naturalWidth / imgs[i].naturalHeight
    if (ratio != this_ratio) return false
  }

  return true
}

export const fitDimensionsToNodeWidth = (
  width: number,
  height: number,
  nodeWidth: number,
  minHeight: number = 64,
): { minHeight: number; minWidth: number } => {
  const intrinsicAspectRatio = width / height
  if (!intrinsicAspectRatio || isNaN(intrinsicAspectRatio))
    return { minHeight: 0, minWidth: 0 }

  const minWidth = nodeWidth
  const calculatedHeight = Math.max(minWidth / intrinsicAspectRatio, minHeight)

  return { minHeight: calculatedHeight, minWidth }
}
