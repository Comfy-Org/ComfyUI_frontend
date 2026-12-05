export interface ShareExample {
  kind: 'image' | 'video'
  src: string
}

export interface ShareCover {
  thumbnail_type?: string
  thumbnail_url: string
  thumbnail_comparison_url?: string
}

interface CoverFields {
  thumbnail_type?: unknown
  thumbnail_url?: unknown
  thumbnail_comparison_url?: unknown
}

const HUB_ASSETS_HOST = 'comfy-hub-assets.comfy.org'
const HUB_RESIZE_PATH = '/cdn-cgi/image/width=640,format=auto,quality=82'

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function parsedUrl(url: string): URL | undefined {
  try {
    return new URL(url)
  } catch {
    return undefined
  }
}

function resizedHubImageUrl(url: string): string {
  const parsed = parsedUrl(url)
  if (
    parsed?.hostname !== HUB_ASSETS_HOST ||
    parsed.pathname.startsWith('/cdn-cgi/')
  )
    return url
  return `${parsed.origin}${HUB_RESIZE_PATH}${parsed.pathname}`
}

export function shareCover(share: CoverFields): ShareCover | undefined {
  const url = nonEmptyString(share.thumbnail_url)
  if (!url) return undefined
  const type = nonEmptyString(share.thumbnail_type)
  const comparison = nonEmptyString(share.thumbnail_comparison_url)
  return {
    thumbnail_url: url,
    ...(type && { thumbnail_type: type }),
    ...(comparison && { thumbnail_comparison_url: comparison })
  }
}

export function shareExample(share: CoverFields): ShareExample | undefined {
  const cover = nonEmptyString(share.thumbnail_url)
  if (share.thumbnail_type === 'video')
    return cover ? { kind: 'video', src: cover } : undefined
  const picture =
    share.thumbnail_type === 'image_comparison'
      ? (nonEmptyString(share.thumbnail_comparison_url) ?? cover)
      : cover
  return picture
    ? { kind: 'image', src: resizedHubImageUrl(picture) }
    : undefined
}
