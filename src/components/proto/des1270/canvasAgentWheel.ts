import { useEventListener } from '@vueuse/core'
import type { MaybeRefOrGetter } from 'vue'
import { toValue } from 'vue'

import { isCanvasGestureWheel } from '@/base/wheelGestures'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'

/** The thread under the wheel that can scroll, between `target` and `boundary`. */
export function scrollableThreadAt(
  target: EventTarget | null,
  boundary: Element
): HTMLElement | undefined {
  const thread =
    target instanceof Element
      ? target.closest<HTMLElement>('[data-wheel-scroll]')
      : null
  if (!thread || !boundary.contains(thread)) return undefined
  return thread.scrollHeight > thread.clientHeight ? thread : undefined
}

/**
 * Whether a wheel over the canvas agent's overlays stays with them. Only a
 * plain vertical wheel over a thread that can scroll stays; zoom, pinch and
 * horizontal swipes always reach the canvas.
 */
export function keepsWheel(event: WheelEvent, boundary: Element): boolean {
  if (isCanvasGestureWheel(event)) return false
  return scrollableThreadAt(event.target, boundary) !== undefined
}

/** Passes wheel events over `el` to the canvas, as if the overlays weren't there. */
export function useWheelToCanvas(
  el: MaybeRefOrGetter<HTMLElement | null | undefined>
): void {
  const { forwardEventToCanvas } = useCanvasInteractions()
  useEventListener(
    el,
    'wheel',
    (event: WheelEvent) => {
      const boundary = toValue(el)
      if (boundary && keepsWheel(event, boundary)) return
      forwardEventToCanvas(event)
    },
    { passive: false }
  )
}
