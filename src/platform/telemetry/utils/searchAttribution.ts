import type { WorkflowOpenSource } from '@comfyorg/telemetry/types'

const MAX_SEARCH_ATTRIBUTION_ID_LENGTH = 128
const SEARCH_ATTRIBUTION_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/

export interface SearchAttribution {
  searchId?: string
  searchSessionId?: string
}

export function isValidSearchAttributionId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_SEARCH_ATTRIBUTION_ID_LENGTH &&
    SEARCH_ATTRIBUTION_ID_PATTERN.test(value)
  )
}

export function normalizeSearchAttribution(input?: {
  searchId?: unknown
  searchSessionId?: unknown
}): SearchAttribution {
  if (!input) return {}
  const searchId = isValidSearchAttributionId(input.searchId)
    ? input.searchId
    : undefined
  const searchSessionId = isValidSearchAttributionId(input.searchSessionId)
    ? input.searchSessionId
    : undefined
  return {
    ...(searchId && { searchId }),
    ...(searchSessionId && { searchSessionId })
  }
}

const URL_TEMPLATE_OPEN_SOURCES = new Set<WorkflowOpenSource>([
  'template',
  'launcher_search'
])

export function parseTemplateUrlOpenSource({
  rawOpenSource,
  hasSearchAttribution
}: {
  rawOpenSource: unknown
  hasSearchAttribution: boolean
}): WorkflowOpenSource | undefined {
  if (
    typeof rawOpenSource === 'string' &&
    URL_TEMPLATE_OPEN_SOURCES.has(rawOpenSource as WorkflowOpenSource)
  ) {
    return rawOpenSource as WorkflowOpenSource
  }
  if (rawOpenSource !== undefined) {
    return undefined
  }
  return hasSearchAttribution ? 'launcher_search' : undefined
}
