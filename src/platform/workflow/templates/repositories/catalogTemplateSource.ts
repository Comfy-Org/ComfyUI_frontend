import {
  combineAbortSignals,
  createTimeoutSignal,
} from '@comfyorg/api-client/abortSignal'
import type { ListCatalogTemplatesData } from '@comfyorg/ingest-types'
import {
  zCatalogTemplatesFullList,
  zCatalogTemplatesPage,
  zListCatalogTemplatesQuery,
} from '@comfyorg/ingest-types/zod'
import { until } from '@vueuse/core'
import { z } from 'zod'

import { isCloud, isDesktop } from '@/platform/distribution/types'
import { ServerFeatureFlag } from '@/platform/remoteConfig/serverFeatureFlag'
import { templateDistributions } from '@/platform/workflow/templates/utils/templateDistributions'
import { api } from '@/scripts/api'
import { useSystemStatsStore } from '@/stores/systemStatsStore'

/** Whether the endpoint accepts this search text; a longer one would be refused with 400. */
export function isSendableSearch(q: string): boolean {
  return zListCatalogTemplatesQuery.shape.q.safeParse(q).success
}

const TIMEOUT_MS = 5000
const SURFACE = isCloud ? 'cloud_templates' : 'local_templates'

export function catalogTemplatesUsageSource() {
  if (isCloud) return 'comfy-cloud'
  return isDesktop || window.__comfyDesktop2 !== undefined
    ? 'comfy-desktop'
    : 'comfy-local'
}

export function serverHasTemplateCatalog(): boolean | undefined {
  if (isCloud) return false
  return api.getServerFeature<boolean | undefined>(
    ServerFeatureFlag.TEMPLATE_CATALOG,
  )
}

export async function refreshTemplateCatalog(): Promise<
  { ok: true } | { ok: false; error: unknown }
> {
  try {
    const response = await api.fetchApi('/templates/refresh', {
      method: 'POST',
    })
    return response.ok
      ? { ok: true }
      : {
          ok: false,
          error: new Error(
            `Template catalog refresh failed with HTTP ${response.status}`,
          ),
        }
  } catch (error) {
    return { ok: false, error }
  }
}

export async function untilServerFeaturesSettled(): Promise<void> {
  if (!api.serverFeatureFlagsSettled.value)
    await until(api.serverFeatureFlagsSettled).toBe(true)
}

export function catalogTemplatesEndpoint(): string {
  return api.fileURL('/api/v1/catalog/templates')
}

type EndpointQuery = ListCatalogTemplatesData['query']

export type CatalogTemplateQuery = Omit<
  EndpointQuery,
  'surface' | 'view' | 'locale' | 'comfyui_version'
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
export type CatalogTemplatesFullList = z.output<
  typeof zCatalogTemplatesFullList
>

export function catalogDistribution(
  serverOs: () => string | undefined,
): EndpointQuery['distribution'] {
  if (isCloud) return undefined
  const parsed = zListCatalogTemplatesQuery.shape.distribution.safeParse(
    templateDistributions(serverOs),
  )
  return parsed.success ? parsed.data : undefined
}

type CatalogFetchResult<T> =
  | { ok: true; value: T }
  | { ok: false; failure: CatalogFetchFailure }

export type CatalogListOrigin = {
  source: 'catalog' | 'cache'
  fetchedAt?: number
  snapshotId?: string
}

const zListSource = z.enum(['catalog', 'cache'])

function listOrigin(headers: Headers): CatalogListOrigin {
  const source = zListSource.safeParse(headers.get('X-Comfy-Template-Source'))
  const fetchedAt = Number(headers.get('X-Comfy-Template-Fetched-At'))
  return {
    source: source.success ? source.data : 'catalog',
    fetchedAt: fetchedAt > 0 ? fetchedAt : undefined,
    snapshotId: headers.get('X-Catalog-Snapshot') ?? undefined,
  }
}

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

function cloudComfyuiVersion(): EndpointQuery['comfyui_version'] {
  if (!isCloud) return undefined
  const running = useSystemStatsStore().systemStats?.system.comfyui_version
  const parsed = zListCatalogTemplatesQuery.shape.comfyui_version.safeParse(
    running?.replace(/^v/, '')
  )
  return parsed.success ? parsed.data : undefined
}

async function fetchCatalog<T>(
  query: Record<string, unknown>,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  timeoutMs = TIMEOUT_MS,
): Promise<
  | { ok: true; value: T; headers: Headers }
  | { ok: false; failure: CatalogFetchFailure }
> {
  const timeout = createTimeoutSignal(timeoutMs)
  const stopped = ():
    | { ok: false; failure: CatalogFetchFailure }
    | undefined => {
    if (signal.aborted) return { ok: false, failure: { reason: 'aborted' } }
    if (timeout.aborted) return { ok: false, failure: { reason: 'timeout' } }
    return undefined
  }
  let response: Response
  try {
    response = await fetch(
      `${catalogTemplatesEndpoint()}?${searchParams({
        ...query,
        comfyui_version: cloudComfyuiVersion()
      })}`,
      {
        credentials: 'omit',
        headers: { 'Comfy-Usage-Source': catalogTemplatesUsageSource() },
        signal: combineAbortSignals([signal, timeout]),
      },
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
        retryAfterMs: retryAfterMs(response.headers.get('Retry-After')),
      },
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
    ? { ok: true, value: parsed.data, headers: response.headers }
    : { ok: false, failure: { reason: 'parse' } }
}

/** One query-mode page of this install's templates, checked against the endpoint schema. */
export async function fetchCatalogTemplatePage(
  query: CatalogTemplateQuery,
  locale: CatalogLocale,
  signal: AbortSignal,
  timeoutMs?: number,
): Promise<CatalogFetchResult<CatalogTemplatesPage>> {
  const result = await fetchCatalog(
    { ...query, surface: SURFACE, locale },
    zCatalogTemplatesPage,
    signal,
    timeoutMs,
  )
  return result.ok ? { ok: true, value: result.value } : result
}

/** Every template of this install in one answer (full-list mode), checked against the endpoint schema. */
export async function fetchCatalogTemplateIndex(
  locale: CatalogLocale,
  signal: AbortSignal,
): Promise<
  | { ok: true; value: CatalogTemplatesFullList; origin: CatalogListOrigin }
  | { ok: false; failure: CatalogFetchFailure }
> {
  const result = await fetchCatalog(
    { surface: SURFACE, view: 'full', locale },
    zCatalogTemplatesFullList,
    signal,
  )
  return result.ok
    ? { ok: true, value: result.value, origin: listOrigin(result.headers) }
    : result
}
