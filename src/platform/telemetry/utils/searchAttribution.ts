import type { WorkflowOpenSource } from '@comfyorg/telemetry/types'

const MAX_SEARCH_ATTRIBUTION_ID_LENGTH = 128
const SEARCH_ATTRIBUTION_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/

export interface SearchAttribution {
  searchId?: string
  searchSessionId?: string
}

export type NormalizeSearchAttributionInput = {
  searchId?: unknown
  searchSessionId?: unknown
}

export type ParseTemplateUrlOpenSourceOptions = {
  rawOpenSource: unknown
  hasSearchAttribution: boolean
}

export function isValidSearchAttributionId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_SEARCH_ATTRIBUTION_ID_LENGTH &&
    SEARCH_ATTRIBUTION_ID_PATTERN.test(value)
  )
}

export function normalizeSearchAttribution(
  input?: NormalizeSearchAttributionInput,
): SearchAttribution {
  if (!input) return {}
  const searchId = isValidSearchAttributionId(input.searchId)
    ? input.searchId
    : undefined
  const searchSessionId =
    searchId && isValidSearchAttributionId(input.searchSessionId)
      ? input.searchSessionId
      : undefined
  return {
    ...(searchId && { searchId }),
    ...(searchSessionId && { searchSessionId }),
  }
}

export function parseTemplateUrlOpenSource({
  rawOpenSource,
  hasSearchAttribution,
}: ParseTemplateUrlOpenSourceOptions): WorkflowOpenSource | undefined {
  if (rawOpenSource === 'template' || rawOpenSource === 'launcher_search') {
    return rawOpenSource
  }
  if (rawOpenSource !== undefined) {
    return undefined
  }
  return hasSearchAttribution ? 'launcher_search' : undefined
}
