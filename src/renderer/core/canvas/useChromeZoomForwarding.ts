import { useEventListener } from '@vueuse/core'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'
import { isRendered } from '@/utils/modalUtil'

const OVERLAY_SELECTOR = [
  '[role="alertdialog"]',
  '[role="dialog"]',
  '[role="listbox"]',
  '[role="menu"]',
  '[data-reka-popper-content-wrapper]',
  '[data-slot="dialog-overlay"]',
  '.comfy-modal',
  '.graphdialog',
  '.litecontextmenu',
].join(',')

function isInsideOverlay(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(OVERLAY_SELECTOR) !== null
}

/** Forwards unhandled chrome pinch gestures to the graph outside overlays and app mode. */
export function useChromeZoomForwarding() {
  const canvasStore = useCanvasStore()
  const { forwardEventToCanvas } = useCanvasInteractions()

  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented || !event.ctrlKey) return
    if (canvasStore.linearMode) return

    const canvasEl = canvasStore.canvas?.canvas
    if (!canvasEl || event.target === canvasEl) return
    if (isInsideOverlay(event.target)) return

    const hasOpenModal = Array.from(
      document.querySelectorAll('[aria-modal="true"]'),
    ).some(isRendered)
    if (hasOpenModal) return

    forwardEventToCanvas(event)
  }

  useEventListener(window, 'wheel', onWheel, { passive: false })
}
