import { useResizeObserver } from '@vueuse/core'
import type { Ref } from 'vue'
import { effectScope } from 'vue'

/**
 * Calls `onResize` when the canvas CSS size changes; DPR-only changes are
 * handled by `LGraphCanvas.draw`. Returns a function that stops observing.
 */
export function useCanvasResize(
  target: Ref<HTMLCanvasElement | undefined>,
  onResize: (canvas: HTMLCanvasElement) => void,
): () => void {
  const scope = effectScope(true)
  scope.run(() => {
    useResizeObserver(target, ([entry]) => {
      if (entry.target instanceof HTMLCanvasElement) onResize(entry.target)
    })
  })
  return () => scope.stop()
}
