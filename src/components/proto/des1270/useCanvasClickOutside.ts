import { useEventListener } from '@vueuse/core'
import type { MaybeRefOrGetter } from 'vue'
import { toValue } from 'vue'

const CLICK_SLOP = 4

/**
 * Calls `handler` for a click outside `target`, including on the litegraph
 * canvas, which stops `pointerdown` from bubbling. Listens in the capture
 * phase, ignores drags (so panning doesn't count) and clicks that start
 * inside `target`, in an open menu, or on an element matching `ignore`.
 */
export function useCanvasClickOutside(
  target: MaybeRefOrGetter<HTMLElement | null | undefined>,
  handler: () => void,
  ignore?: string
): void {
  let start: { x: number; y: number } | null = null

  const outside = (event: PointerEvent): boolean => {
    const el = toValue(target)
    const node = event.target as Element | null
    if (!el || !node) return false
    if (el.contains(node) || node.closest('[role="menu"]')) return false
    return !(ignore && node.closest(ignore))
  }

  useEventListener(
    document,
    'pointerdown',
    (event: PointerEvent) => {
      start = outside(event) ? { x: event.clientX, y: event.clientY } : null
    },
    { capture: true }
  )
  useEventListener(
    document,
    'pointerup',
    (event: PointerEvent) => {
      const from = start
      start = null
      if (!from || !outside(event)) return
      const moved = Math.hypot(event.clientX - from.x, event.clientY - from.y)
      if (moved <= CLICK_SLOP) handler()
    },
    { capture: true }
  )
}
