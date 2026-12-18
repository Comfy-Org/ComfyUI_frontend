import { api } from '@/scripts/api'

const CATALOG_MEDIA_PATH = /^\/api\/v1\/catalog\/media(?:\/[A-Za-z0-9_-]+)+$/

/** The URL of a catalog media path, or undefined for any other link. */
export function catalogMediaUrl(path: string | undefined): string | undefined {
  return path !== undefined && CATALOG_MEDIA_PATH.test(path)
    ? api.fileURL(path)
    : undefined
}
