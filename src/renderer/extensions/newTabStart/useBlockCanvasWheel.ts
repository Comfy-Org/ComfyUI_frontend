import { toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

/** Swallows wheel events aimed at the canvas while active so the blank graph behind the start screen cannot zoom or pan. */
export function useBlockCanvasWheel(
  active: MaybeRefOrGetter<boolean>,
  canvas: MaybeRefOrGetter<HTMLCanvasElement | null | undefined>
): void {
  function onWheel(event: WheelEvent): void {
    const element = toValue(canvas)
    if (!element || event.target !== element) return
    event.preventDefault()
    event.stopPropagation()
  }

  watch(
    () => toValue(active),
    (isActive, _, onCleanup) => {
      if (!isActive) return
      document.addEventListener('wheel', onWheel, {
        capture: true,
        passive: false
      })
      onCleanup(() => {
        document.removeEventListener('wheel', onWheel, { capture: true })
      })
    },
    { immediate: true, flush: 'sync' }
  )
}
