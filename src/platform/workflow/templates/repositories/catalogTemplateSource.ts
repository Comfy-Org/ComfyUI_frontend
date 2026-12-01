import type { z } from 'zod'

import {
  combineAbortSignals,
  createTimeoutSignal
} from '@comfyorg/api-client/abortSignal'
import type { ListCatalogTemplatesData } from '@comfyorg/ingest-types'
import {
  zCatalogTemplatesFullList,
  zCatalogTemplatesPage
} from '@comfyorg/ingest-types/zod'
import { useCatalogTemplateSource } from '@/platform/workflow/templates/composables/useCatalogTemplateSource'

const TIMEOUT_MS = 5000
const SURFACE = 'cloud_templates'

type EndpointQuery = ListCatalogTemplatesData['query']

export type CatalogTemplateQuery = Omit<
  EndpointQuery,
  'surface' | 'view' | 'locale' | 'comfyui_version' | 'distribution'
>

export type CatalogLocale = NonNullable<EndpointQuery['locale']>

export type CatalogFetchFailure =
  | { reason: 'timeout' | 'offline' | 'parse' | 'aborted' }
  | { reason: 'http'; status: number }

export type CatalogTemplatesPage = z.output<typeof zCatalogTemplatesPage>
export type CatalogTemplatesFullList = z.output<
  typeof zCatalogTemplatesFullList
>

export type CatalogFetchResult<T> =
  | { ok: true; value: T }
  | { ok: false; failure: CatalogFetchFailure }

function searchParams(query: Record<string, unknown>): URLSearchParams {
  const params = new URLSearchParams()
  for (const key of Object.keys(query).sort((a, b) => (a < b ? -1 : 1))) {
    const value = query[key]
    const values = Array.isArray(value)
      ? value.map(String).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      : [value]
    for (const item of values) {
      if (item !== undefined) params.append(key, String(item))
    }
  }
  return params
}

async function fetchCatalog<T>(
  query: Record<string, unknown>,
  schema: z.ZodType<T>,
  signal: AbortSignal
): Promise<CatalogFetchResult<T>> {
  const { endpointUrl, usageSource } = useCatalogTemplateSource()
  const timeout = createTimeoutSignal(TIMEOUT_MS)
  let response: Response
  try {
    response = await fetch(`${endpointUrl}?${searchParams(query)}`, {
      credentials: 'omit',
      headers: { 'Comfy-Usage-Source': usageSource },
      signal: combineAbortSignals([signal, timeout])
    })
  } catch {
    if (signal.aborted) return { ok: false, failure: { reason: 'aborted' } }
    if (timeout.aborted) return { ok: false, failure: { reason: 'timeout' } }
    return { ok: false, failure: { reason: 'offline' } }
  }
  if (!response.ok) {
    return { ok: false, failure: { reason: 'http', status: response.status } }
  }
  const body: unknown = await response.json().catch(() => undefined)
  const parsed = schema.safeParse(body)
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, failure: { reason: 'parse' } }
}

/** One query-mode page of Cloud templates, checked against the endpoint schema. */
export function fetchCatalogTemplatePage(
  query: CatalogTemplateQuery,
  locale: CatalogLocale,
  signal: AbortSignal
): Promise<CatalogFetchResult<CatalogTemplatesPage>> {
  return fetchCatalog(
    { ...query, surface: SURFACE, locale },
    zCatalogTemplatesPage,
    signal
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
