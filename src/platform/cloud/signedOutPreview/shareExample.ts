import { createTimeoutSignal } from '@comfyorg/api-client/abortSignal'

export const CATALOG_TIMEOUT_MS = 4_000

export interface ShareExample {
  kind: 'image' | 'video'
  src: string
  poster?: string
}

export interface CatalogShare {
  title?: string
  description?: string
  example?: ShareExample
}

type FetchImpl = (input: string, init?: RequestInit) => Promise<Response>

const MEDIA_PATH = /^\/catalog-media\/([0-9a-f-]+)\/([0-9a-f-]+)$/
const EXAMPLE_SOURCES: readonly (readonly [string, string?])[] = [
  ['$.examples[0].media', '$.examples[0].static_thumb'],
  ['$.hero', '$.static_thumb'],
  ['$.static_thumb']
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

export function catalogExample(
  record: Record<string, unknown>
): ShareExample | undefined {
  const paths = isRecord(record.website_media) ? record.website_media : {}
  const types = isRecord(record.website_media_types)
    ? record.website_media_types
    : {}
  for (const [key, still] of EXAMPLE_SOURCES) {
    const src = mediaUrl(paths, key)
    const kind = mediaKind(types, key)
    if (!src || !kind) continue
    const poster =
      kind === 'video' && still && mediaKind(types, still) === 'image'
        ? mediaUrl(paths, still)
        : undefined
    return poster ? { kind, src, poster } : { kind, src }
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
