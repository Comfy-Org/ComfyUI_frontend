import type { z } from 'zod'

import {
  combineAbortSignals,
  createTimeoutSignal
} from '@comfyorg/api-client/abortSignal'
import type { ListCatalogTemplatesData } from '@comfyorg/ingest-types'
import {
  zCatalogTemplatesFullList,
  zCatalogTemplatesPage,
  zListCatalogTemplatesQuery
} from '@comfyorg/ingest-types/zod'
import { api } from '@/scripts/api'

/** Whether the endpoint accepts this search text; a longer one would be refused with 400. */
export function isSendableSearch(q: string): boolean {
  return zListCatalogTemplatesQuery.shape.q.safeParse(q).success
}

const TIMEOUT_MS = 5000
const SURFACE = 'cloud_templates'

export const CATALOG_TEMPLATES_USAGE_SOURCE = 'comfy-cloud'

export function catalogTemplatesEndpoint(): string {
  return api.fileURL('/api/v1/catalog/templates')
}

type EndpointQuery = ListCatalogTemplatesData['query']

export type CatalogTemplateQuery = Omit<
  EndpointQuery,
  'surface' | 'view' | 'locale' | 'comfyui_version' | 'distribution'
>

export type CatalogLocale = NonNullable<EndpointQuery['locale']>

/** The app locale as the endpoint accepts it; English for a locale it does not list. */
export function toCatalogLocale(locale: string): CatalogLocale {
  const parsed = zListCatalogTemplatesQuery.shape.locale.safeParse(locale)
  return parsed.success ? parsed.data : 'en'
}

export type CatalogFetchFailure =
  | { reason: 'timeout' | 'offline' | 'parse' | 'aborted' }
  | { reason: 'http'; status: number; retryAfterMs?: number }

export type CatalogTemplatesPage = z.output<typeof zCatalogTemplatesPage>
type CatalogTemplatesFullList = z.output<typeof zCatalogTemplatesFullList>

type CatalogFetchResult<T> =
  | { ok: true; value: T }
  | { ok: false; failure: CatalogFetchFailure }

function codeUnitOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function searchParams(query: Record<string, unknown>): URLSearchParams {
  const params = new URLSearchParams()
  for (const key of Object.keys(query).sort(codeUnitOrder)) {
    const value = query[key]
    const values = Array.isArray(value)
      ? value.map(String).sort(codeUnitOrder)
      : [value]
    for (const item of values) {
      if (item !== undefined) params.append(key, String(item))
    }
  }
  return params
}

function retryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  const date = Date.parse(header)
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now())
}

async function fetchCatalog<T>(
  query: Record<string, unknown>,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  timeoutMs = TIMEOUT_MS
): Promise<CatalogFetchResult<T>> {
  const timeout = createTimeoutSignal(timeoutMs)
  const stopped = (): CatalogFetchResult<T> | undefined => {
    if (signal.aborted) return { ok: false, failure: { reason: 'aborted' } }
    if (timeout.aborted) return { ok: false, failure: { reason: 'timeout' } }
    return undefined
  }
  let response: Response
  try {
    response = await fetch(
      `${catalogTemplatesEndpoint()}?${searchParams(query)}`,
      {
        credentials: 'omit',
        headers: { 'Comfy-Usage-Source': CATALOG_TEMPLATES_USAGE_SOURCE },
        signal: combineAbortSignals([signal, timeout])
      }
    )
  } catch {
    return stopped() ?? { ok: false, failure: { reason: 'offline' } }
  }
  if (!response.ok) {
    return {
      ok: false,
      failure: {
        reason: 'http',
        status: response.status,
        retryAfterMs: retryAfterMs(response.headers.get('Retry-After'))
      }
    }
  }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    return stopped() ?? { ok: false, failure: { reason: 'parse' } }
  }
  const parsed = schema.safeParse(body)
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, failure: { reason: 'parse' } }
}

/** One query-mode page of Cloud templates, checked against the endpoint schema. */
export function fetchCatalogTemplatePage(
  query: CatalogTemplateQuery,
  locale: CatalogLocale,
  signal: AbortSignal,
  timeoutMs?: number
): Promise<CatalogFetchResult<CatalogTemplatesPage>> {
  return fetchCatalog(
    { ...query, surface: SURFACE, locale },
    zCatalogTemplatesPage,
    signal,
    timeoutMs
  )
}

/** Every Cloud template in one answer (full-list mode), checked against the endpoint schema. */
export function fetchCatalogTemplateIndex(
  locale: CatalogLocale,
  signal: AbortSignal
): Promise<CatalogFetchResult<CatalogTemplatesFullList>> {
  return fetchCatalog(
    { surface: SURFACE, view: 'full', locale },
    zCatalogTemplatesFullList,
    signal
  )
}
