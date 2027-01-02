import { useResizeObserver } from '@vueuse/core'
import type { Ref } from 'vue'
import { effectScope } from 'vue'

/**
 * Calls `onResize` when the canvas CSS size changes.
 * Returns a function that stops the subscription.
 *
 * Device pixel ratio changes at the same CSS size (moving the window to a
 * monitor with different scaling) are not handled here: `LGraphCanvas.draw`
 * compares the live ratio with its own `dpr` at the start of every frame and
 * re-applies the viewport through `canvasViewport.ts`. Keep that the single
 * owner of DPR changes.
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
