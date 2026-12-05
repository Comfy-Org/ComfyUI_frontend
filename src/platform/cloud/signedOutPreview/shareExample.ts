import { createTimeoutSignal } from '@comfyorg/api-client/abortSignal'

export const CATALOG_TIMEOUT_MS = 4_000

export interface MediaSize {
  width: number
  height: number
}

export interface ShareExample {
  kind: 'image' | 'video'
  src: string
  still?: string
  size?: MediaSize
}

export interface CatalogShare {
  title?: string
  description?: string
  example?: ShareExample
}

type FetchImpl = (input: string, init?: RequestInit) => Promise<Response>

const MEDIA_PATH = /^\/catalog-media\/([0-9a-f-]+)\/([0-9a-f-]+)$/
const RECORD_STILL = '$.static_thumb'
const EXAMPLE_SOURCES: readonly (readonly [string, readonly string[]])[] = [
  ['$.examples[0].media', ['$.examples[0].static_thumb', RECORD_STILL]],
  ['$.hero', [RECORD_STILL]],
  [RECORD_STILL, []]
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function mediaUrl(
  paths: Record<string, unknown>,
  key: string
): string | undefined {
  const path = paths[key]
  const match = typeof path === 'string' ? MEDIA_PATH.exec(path) : null
  return match ? `/api/v1/catalog/media/${match[1]}/${match[2]}` : undefined
}

function mediaKind(
  types: Record<string, unknown>,
  key: string
): ShareExample['kind'] | undefined {
  const type = types[key]
  if (typeof type !== 'string') return undefined
  if (type.startsWith('video/')) return 'video'
  if (type.startsWith('image/')) return 'image'
  return undefined
}

function mediaSize(
  sizes: Record<string, unknown>,
  key: string
): MediaSize | undefined {
  const size = sizes[key]
  if (!Array.isArray(size) || size.length !== 2) return undefined
  const [width, height] = size
  if (typeof width !== 'number' || typeof height !== 'number') return undefined
  return width > 0 && height > 0 ? { width, height } : undefined
}

interface MediaMaps {
  paths: Record<string, unknown>
  types: Record<string, unknown>
  sizes: Record<string, unknown>
}

function mediaMaps(record: Record<string, unknown>): MediaMaps {
  const map = (value: unknown) => (isRecord(value) ? value : {})
  return {
    paths: map(record.website_media),
    types: map(record.website_media_types),
    sizes: map(record.website_media_sizes)
  }
}

function stillKey(
  { paths, types }: MediaMaps,
  keys: readonly string[]
): string | undefined {
  return keys.find(
    (key) => mediaKind(types, key) === 'image' && mediaUrl(paths, key)
  )
}

export function catalogExample(
  record: Record<string, unknown>
): ShareExample | undefined {
  const maps = mediaMaps(record)
  for (const [key, stillKeys] of EXAMPLE_SOURCES) {
    const src = mediaUrl(maps.paths, key)
    const kind = mediaKind(maps.types, key)
    if (!src || !kind) continue
    const still = stillKey(maps, stillKeys)
    const size =
      mediaSize(maps.sizes, key) ??
      (still ? mediaSize(maps.sizes, still) : undefined)
    return {
      kind,
      src,
      ...(still && { still: mediaUrl(maps.paths, still) }),
      ...(size && { size })
    }
  }
  return undefined
}

async function readJson(
  fetchImpl: FetchImpl,
  url: string,
  signal: AbortSignal
): Promise<unknown> {
  const response = await fetchImpl(url, { signal })
  return response.ok ? response.json() : undefined
}

function workflowSlug(target: unknown): string | undefined {
  if (!isRecord(target) || target.type !== 'workflow') return undefined
  return text(target.slug)
}

function firstRecord(page: unknown): Record<string, unknown> | undefined {
  const item =
    isRecord(page) && Array.isArray(page.items) ? page.items[0] : undefined
  return isRecord(item) && isRecord(item.data) ? item.data : undefined
}

async function readCatalogShare(
  shareId: string,
  fetchImpl: FetchImpl,
  signal: AbortSignal
): Promise<CatalogShare | undefined> {
  const slug = workflowSlug(
    await readJson(
      fetchImpl,
      `/api/v1/catalog/legacy/hub/${encodeURIComponent(shareId)}`,
      signal
    )
  )
  if (!slug) return undefined
  const query = new URLSearchParams({ type: 'workflow', slug })
  const record = firstRecord(
    await readJson(
      fetchImpl,
      `/api/v1/catalog/items?${query.toString()}`,
      signal
    )
  )
  if (!record) return undefined
  return {
    title: text(record.title),
    description: text(record.description),
    example: catalogExample(record)
  }
}

export async function fetchCatalogShare(
  shareId: string,
  fetchImpl: FetchImpl = (input, init) => fetch(input, init),
  timeoutMs = CATALOG_TIMEOUT_MS
): Promise<CatalogShare | undefined> {
  try {
    return await readCatalogShare(
      shareId,
      fetchImpl,
      createTimeoutSignal(timeoutMs)
    )
  } catch {
    return undefined
  }
}
