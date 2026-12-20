import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { shallowRef } from 'vue'

import { isCloud } from '@/platform/distribution/types'
import {
  catalogTemplatesUsageSource,
  catalogTemplatesEndpoint,
  fetchCatalogTemplatePage,
  serverHasTemplateCatalog,
} from '@/platform/workflow/templates/repositories/catalogTemplateSource'

const CATALOG_TEMPLATES_FLAG = 'catalog_templates_enabled'
const RETRY_DELAYS_MS = [5_000, 15_000, 60_000, 120_000, 120_000]
const MAX_RETRIES_PER_SESSION = 5
const RETRY_TIMEOUT_MS = 30_000
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1

type TemplateSource = 'catalog' | 'static'

interface CatalogFailure {
  reason: string
  status?: number
  retryAfterMs?: number
}

let flagEnabled = false
let sessionSource: TemplateSource | undefined
let startedOnCatalog = false
let catalogAnswered = false
let retriesSent = 0
let catalogAttempt = 0
let retryTimer: ReturnType<typeof setTimeout> | undefined
let retryDueAt = 0
const sourceChanges = shallowRef(0)

function scheduleRetry(retryAfterMs?: number): void {
  clearTimeout(retryTimer)
  if (retriesSent >= MAX_RETRIES_PER_SESSION) return
  const delay = Math.max(RETRY_DELAYS_MS[retriesSent], retryAfterMs ?? 0)
  startRetryTimer(Date.now() + delay)
}

function startRetryTimer(dueAt: number): void {
  clearTimeout(retryTimer)
  retryTimer = undefined
  if (dueAt - Date.now() > MAX_TIMER_DELAY_MS) return
  retryDueAt = dueAt
  retryTimer = setTimeout(() => {
    retryTimer = undefined
    void retryCatalog().catch(() => scheduleRetry())
  }, dueAt - Date.now())
}

function deferRetry(retryAfterMs: number | undefined): void {
  if (!retryTimer || retryAfterMs === undefined) return
  const dueAt = Date.now() + retryAfterMs
  if (dueAt > retryDueAt) startRetryTimer(dueAt)
}

async function retryCatalog(): Promise<void> {
  retriesSent += 1
  const result = await fetchCatalogTemplatePage(
    { limit: 1 },
    'en',
    new AbortController().signal,
    RETRY_TIMEOUT_MS,
  )
  if (sessionSource !== 'static') return
  if (result.ok && result.value.items.length > 0) {
    catalogAnswered = true
    return
  }
  scheduleRetry(
    !result.ok && result.failure.reason === 'http'
      ? result.failure.retryAfterMs
      : undefined,
  )
}

/** Follows the PostHog flag on Cloud. Start it before PostHog's first flag delivery. */
export async function watchCatalogTemplatesFlag(): Promise<void> {
  if (__DISTRIBUTION__ !== 'cloud') return
  if (!isCloud) return
  try {
    const { default: posthog } = await import('posthog-js')
    posthog.onFeatureFlags((_flags, _variants, context) => {
      if (context?.errorsLoading) return
      flagEnabled =
        posthog.isFeatureEnabled(CATALOG_TEMPLATES_FLAG, { fresh: true }) ===
        true
    })
  } catch (error) {
    reportError(error, {
      errorType: 'failure_watching_catalog_templates_flag',
      surface: 'platform',
    })
  }
}

/** The template source for this page session: the first read fixes it, and an unknown flag means static. A catalog session that falls back retries the catalog and returns to it at the next safe point. */
export function useCatalogTemplateSource() {
  function source(): TemplateSource {
    void sourceChanges.value
    if (sessionSource) return sessionSource
    const usesCatalog = isCloud ? flagEnabled : serverHasTemplateCatalog()
    if (usesCatalog === undefined) return 'static'
    sessionSource = usesCatalog ? 'catalog' : 'static'
    startedOnCatalog = sessionSource === 'catalog'
    if (startedOnCatalog) useTelemetry()?.trackCatalogTemplatesSessionStarted()
    return sessionSource
  }

  function fallBackToStatic(failure: CatalogFailure): void {
    if (sessionSource === 'catalog') {
      reportError(new Error('Catalog templates fell back to the static list'), {
        errorType: 'catalog_templates_fallback',
        surface: 'platform',
        tags: { reason: failure.reason, http_status: failure.status },
      })
      catalogAnswered = false
      scheduleRetry(failure.retryAfterMs)
    } else {
      deferRetry(failure.retryAfterMs)
    }
    sessionSource = 'static'
    sourceChanges.value += 1
  }

  /** At a safe point (a new query or an input change), returns to the catalog if a retry succeeded. True when the source is the catalog. */
  function resumeCatalog(): boolean {
    if (source() === 'catalog') return true
    if (!startedOnCatalog || !catalogAnswered) return false
    catalogAnswered = false
    sessionSource = 'catalog'
    catalogAttempt += 1
    sourceChanges.value += 1
    useTelemetry()?.trackCatalogTemplatesRecovered()
    return true
  }

  function retryCatalog(): void {
    sessionSource = startedOnCatalog ? 'catalog' : undefined
    catalogAttempt += 1
    sourceChanges.value += 1
  }

  return {
    source,
    fallBackToStatic,
    resumeCatalog,
    retryCatalog,
    attempt: () => catalogAttempt,
    endpointUrl: catalogTemplatesEndpoint(),
    usageSource: catalogTemplatesUsageSource(),
  }
}
