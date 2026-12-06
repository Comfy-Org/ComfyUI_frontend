import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { isCloud } from '@/platform/distribution/types'
import {
  CATALOG_TEMPLATES_USAGE_SOURCE,
  catalogTemplatesEndpoint
} from '@/platform/workflow/templates/repositories/catalogTemplateSource'

const CATALOG_TEMPLATES_FLAG = 'catalog_templates_enabled'

type TemplateSource = 'catalog' | 'static'

let flagEnabled = false
let sessionSource: TemplateSource | undefined

/** Follows the PostHog flag on Cloud. Start it before PostHog's first flag delivery. */
export async function watchCatalogTemplatesFlag(): Promise<void> {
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
      errorType: 'catalog_templates_flag_watch_failure',
      surface: 'platform'
    })
  }
}

/** The template source for this page session: the first read fixes it, and an unknown flag means static. */
export function useCatalogTemplateSource() {
  function source(): TemplateSource {
    if (sessionSource) return sessionSource
    const forced = import.meta.env.VITE_FORCE_CATALOG_TEMPLATES === 'true'
    sessionSource = isCloud && (flagEnabled || forced) ? 'catalog' : 'static'
    if (sessionSource === 'catalog')
      useTelemetry()?.trackCatalogTemplatesSessionStarted()
    return sessionSource
  }

  function fallBackToStatic(reason: string, httpStatus?: number): void {
    if (sessionSource === 'catalog') {
      reportError(new Error('Catalog templates fell back to the static list'), {
        errorType: 'catalog_templates_fallback',
        surface: 'platform',
        tags: { reason, http_status: httpStatus }
      })
    }
    sessionSource = 'static'
  }

  return {
    source,
    fallBackToStatic,
    endpointUrl: catalogTemplatesEndpoint(),
    usageSource: CATALOG_TEMPLATES_USAGE_SOURCE
  }
}
