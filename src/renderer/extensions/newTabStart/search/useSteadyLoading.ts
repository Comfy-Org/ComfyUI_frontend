import { onScopeDispose, ref, watch } from 'vue'
import type { Ref } from 'vue'

/** A loading flag that skips quick loads and, once shown, stays up long enough not to flash. */
export function useSteadyLoading(
  isLoading: Readonly<Ref<boolean>>,
  { delayMs, minVisibleMs }: { delayMs: number; minVisibleMs: number }
): Readonly<Ref<boolean>> {
  const shown = ref(false)
  let shownAt = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  function schedule(callback: () => void, ms: number): void {
    clearTimeout(timer)
    timer = setTimeout(callback, ms)
  }

  watch(
    isLoading,
    (loading) => {
      if (loading) {
        if (shown.value) return clearTimeout(timer)
        schedule(() => {
          shown.value = true
          shownAt = Date.now()
        }, delayMs)
        return
      }
      if (!shown.value) return clearTimeout(timer)
      const remaining = minVisibleMs - (Date.now() - shownAt)
      schedule(() => (shown.value = false), Math.max(remaining, 0))
    },
    { immediate: true }
  )
  onScopeDispose(() => clearTimeout(timer))

  return shown
}
