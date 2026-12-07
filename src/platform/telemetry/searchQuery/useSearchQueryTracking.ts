import { debounce } from 'es-toolkit/compat'
import { onScopeDispose, watch } from 'vue'
import type { Ref } from 'vue'

import { useTelemetry } from '@comfyorg/telemetry'
import type { SearchSurface } from '@comfyorg/telemetry/types'

const DEBOUNCE_MS = 500
const MAX_QUERY_CHARS = 100

function trackSearchQuery(
  surface: SearchSurface,
  query: string,
  resultCount: number
): void {
  const trimmed = query.trim()
  if (!trimmed) return
  useTelemetry()?.trackSearchQuery({
    surface,
    query: trimmed.slice(0, MAX_QUERY_CHARS),
    query_length: trimmed.length,
    result_count: resultCount,
    has_results: resultCount > 0
  })
}

/**
 * Fires `app:search_query` for the given surface, debounced 500ms.
 * Empty queries are skipped. `results` is read at fire time and only its
 * `.length` is observed, so callers can pass any reactive array (filtered
 * suggestions, displayed results, etc.). The pending debounced call is
 * cancelled on scope dispose so a user who types-and-closes within the
 * window doesn't emit a stale event.
 *
 * The captured `query` is truncated to MAX_QUERY_CHARS to cap PII
 * exposure (mirrors GTM provider's sanitizeProperties cap). `query_length`
 * remains the full pre-truncation length so we keep the distributional
 * signal.
 */
export function useSearchQueryTracking(
  surface: SearchSurface,
  query: Ref<string>,
  results: Ref<{ length: number }>,
  ready?: Ref<boolean>
): void {
  let waiting: string | undefined
  const fire = debounce((value: string) => {
    if (ready && !ready.value) {
      waiting = value
      return
    }
    trackSearchQuery(surface, value, results.value.length)
  }, DEBOUNCE_MS)

  watch(query, (value) => {
    waiting = undefined
    fire(value)
  })
  if (ready)
    watch(ready, (isReady) => {
      if (!isReady || waiting === undefined) return
      const value = waiting
      waiting = undefined
      trackSearchQuery(surface, value, results.value.length)
    })
  onScopeDispose(() => fire.cancel())
}
