import { useEventListener } from '@vueuse/core'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'

/**
 * Overlays that keep the browser's own zoom handling: an open dialog,
 * popover, menu or dropdown owns the pointer, so the graph must not move.
 */
const OVERLAY_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '.p-dialog',
  '.p-popover',
  '[data-reka-popper-content-wrapper]'
].join(',')

/**
 * Sends zoom gestures made over the editor chrome (sidebars, top bar,
 * panels) to the graph canvas instead of letting the browser zoom the page.
 *
 * Pinch-to-zoom on a trackpad and ctrl+wheel arrive as a wheel event with
 * `ctrlKey` set. Over the canvas and over Vue nodes these already zoom the
 * graph; over the chrome the browser default scales the whole page, which
 * hides the sidebars and fixed UI until the user resets the page zoom.
 *
 * Handlers that use the gesture themselves (image zoom, thumbnail zoom)
 * call `preventDefault()` first and are left alone. Keyboard page zoom
 * (ctrl +/-) is untouched, so browser zoom stays available.
 */
export function useChromeZoomForwarding() {
  const canvasStore = useCanvasStore()
  const { forwardEventToCanvas } = useCanvasInteractions()

  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented || !event.ctrlKey) return
    if (canvasStore.linearMode) return

    const canvasEl = canvasStore.canvas?.canvas
    if (!canvasEl || event.target === canvasEl) return
    if (
      event.target instanceof Element &&
      event.target.closest(OVERLAY_SELECTOR)
    )
      return

    forwardEventToCanvas(event)
  }

  useEventListener(window, 'wheel', onWheel, { passive: false })

  return { onWheel }
}
