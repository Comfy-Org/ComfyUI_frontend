import { useDevicePixelRatio, useResizeObserver } from '@vueuse/core'
import type { Ref } from 'vue'
import { watch } from 'vue'

/**
 * Calls `onResize` when the canvas element changes CSS size or when the
 * display's device pixel ratio changes.
 *
 * A ResizeObserver alone misses a DPR change at the same CSS size (moving the
 * window to a monitor with different scaling), which leaves the backing store
 * sized for the old ratio.
 */
export function useCanvasResize(
  target: Ref<HTMLCanvasElement | undefined>,
  onResize: (canvas: HTMLCanvasElement) => void
): void {
  useResizeObserver(target, ([entry]) => {
    if (entry.target instanceof HTMLCanvasElement) onResize(entry.target)
  })

  const { pixelRatio } = useDevicePixelRatio()
  watch(pixelRatio, () => {
    if (target.value) onResize(target.value)
  })
}
