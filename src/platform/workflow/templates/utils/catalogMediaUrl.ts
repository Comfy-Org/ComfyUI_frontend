import { api } from '@/scripts/api'

const CATALOG_MEDIA_PREFIX = '/api/v1/catalog/media/'

/** The URL of a catalog media path, or undefined for any path that is not a plain catalog media path. */
export function catalogMediaUrl(path: string | undefined): string | undefined {
  if (!path?.startsWith(CATALOG_MEDIA_PREFIX)) return undefined
  const normalized = new URL(path, 'https://catalog.invalid').pathname
  return normalized === path ? api.fileURL(path) : undefined
}
