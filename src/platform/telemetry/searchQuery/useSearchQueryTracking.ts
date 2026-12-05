import { debounce } from 'es-toolkit/compat'
import { onScopeDispose, watch } from 'vue'
import type { Ref } from 'vue'

import { useTelemetry } from '@comfyorg/telemetry'
import type { SearchSurface } from '@comfyorg/telemetry/types'

const DEBOUNCE_MS = 500
const MAX_QUERY_CHARS = 100

export function useSearchQueryTracking(
  surface: SearchSurface,
  query: Ref<string>,
  results: Ref<{ length: number }>
): void {
  const fire = debounce((value: string) => {
    const trimmed = value.trim()
    if (!trimmed) return
    const count = results.value.length
    useTelemetry()?.trackSearchQuery({
      surface,
      query: trimmed.slice(0, MAX_QUERY_CHARS),
      query_length: trimmed.length,
      result_count: count,
      has_results: count > 0
    })
  }, DEBOUNCE_MS)

  watch(query, fire)
  onScopeDispose(() => fire.cancel())
}
