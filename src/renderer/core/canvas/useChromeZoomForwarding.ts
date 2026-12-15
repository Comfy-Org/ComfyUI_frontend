import { useEventListener } from '@vueuse/core'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'
import { isRendered } from '@/utils/modalUtil'

const OVERLAY_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '.p-dialog',
  '.p-popover',
  '[data-reka-popper-content-wrapper]',
  // Legacy ComfyDialog (e.g. clipspace) and litegraph context menus
  '.comfy-modal',
  '.litecontextmenu'
].join(',')

const isInsideOverlay = (target: EventTarget | null) =>
  (target instanceof Element && !!target.closest(OVERLAY_SELECTOR)) ||
  Array.from(document.querySelectorAll('[aria-modal="true"]')).some(isRendered)

/**
 * Forwards ctrl-wheel (trackpad pinch) made over the editor chrome to the
 * graph canvas instead of letting the browser zoom the page. Overlays,
 * open modals, app mode and already-handled gestures are left alone.
 */
export function useChromeZoomForwarding() {
  const canvasStore = useCanvasStore()
  const { forwardEventToCanvas } = useCanvasInteractions()

  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented || !event.ctrlKey) return
    if (canvasStore.linearMode) return

    const canvasEl = canvasStore.canvas?.canvas
    if (!canvasEl || event.target === canvasEl) return
    if (isInsideOverlay(event.target)) return

    forwardEventToCanvas(event)
  }

  useEventListener(window, 'wheel', onWheel, { passive: false })

  return { onWheel }
}
