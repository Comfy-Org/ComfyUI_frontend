import { useDevicePixelRatio, useResizeObserver } from '@vueuse/core'
import type { Ref } from 'vue'
import { effectScope, watch } from 'vue'

/**
 * Calls `onResize` on a canvas CSS size change or a device pixel ratio change.
 * Returns a function that stops both subscriptions.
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

    const { pixelRatio } = useDevicePixelRatio()
    watch(pixelRatio, () => {
      if (target.value) onResize(target.value)
    })
  })
  return () => scope.stop()
}
