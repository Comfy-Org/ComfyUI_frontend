import { useDevicePixelRatio, useResizeObserver } from '@vueuse/core'
import type { Ref } from 'vue'
import { watch } from 'vue'

/** Calls `onResize` on a canvas CSS size change or a device pixel ratio change. */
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
