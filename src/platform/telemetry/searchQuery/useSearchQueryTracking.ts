import { debounce } from 'es-toolkit/compat'
import { onScopeDispose, watch } from 'vue'
import type { Ref } from 'vue'

import { useTelemetry } from '@comfyorg/telemetry'
import type { SearchSurface } from '@comfyorg/telemetry/types'

const DEBOUNCE_MS = 500
const MAX_QUERY_CHARS = 100

export function trackSearchQuery(
  surface: SearchSurface,
  query: string,
  resultCount: number,
): void {
  const trimmed = query.trim()
  if (!trimmed) return
  useTelemetry()?.trackSearchQuery({
    surface,
    query: trimmed.slice(0, MAX_QUERY_CHARS),
    query_length: trimmed.length,
    result_count: resultCount,
    has_results: resultCount > 0,
  })
}

export function useSearchQueryTracking(
  surface: SearchSurface,
  query: Ref<string>,
  results: Ref<{ length: number }>,
  enabled: () => boolean = () => true,
): void {
  const fire = debounce((value: string) => {
    if (enabled()) trackSearchQuery(surface, value, results.value.length)
  }, DEBOUNCE_MS)

  watch(query, fire)
  onScopeDispose(() => fire.cancel())
}
