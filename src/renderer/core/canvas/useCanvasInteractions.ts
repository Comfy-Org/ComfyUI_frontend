import { computed } from 'vue'

import {
  isMiddleButtonEvent,
  isMiddleButtonHeld,
  isMiddlePointerInput,
} from '@/base/pointerUtils'
import { isCanvasGestureWheel } from '@/base/wheelGestures'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

export function useCanvasInteractions() {
  const settingStore = useSettingStore()
  const canvasStore = useCanvasStore()

  const isStandardNavMode = computed(
    () => settingStore.get('Comfy.Canvas.NavigationMode') === 'standard',
  )

  const shouldHandleNodePointerEvents = computed(() => !canvasStore.isReadOnly)

  const wheelCapturedByFocusedElement = (event: WheelEvent): boolean => {
    const target = event.target as HTMLElement | null
    const captureElement = target?.closest('[data-capture-wheel="true"]')
    const active = document.activeElement

    return !!(captureElement && active && captureElement.contains(active))
  }

  const shouldForwardWheelEvent = (event: WheelEvent): boolean =>
    !wheelCapturedByFocusedElement(event) || isCanvasGestureWheel(event)

  const handleWheel = (event: WheelEvent) => {
    if (!shouldForwardWheelEvent(event)) return

    if (isStandardNavMode.value) {
      if (isCanvasGestureWheel(event)) forwardEventToCanvas(event)
      return
    }

    forwardEventToCanvas(event)
  }

  const forwardMiddlePointerIfNeeded = (
    event: PointerEvent,
    isMiddleInput: (event: PointerEvent) => boolean,
  ) => {
    if (isMiddleInput(event)) {
      forwardEventToCanvas(event)
      return true
    }

    return false
  }

  const handleLeftButtonReadOnlyPointer = (event: PointerEvent) => {
    if (canvasStore.canvas?.read_only && event.buttons === 1) {
      event.preventDefault()
      event.stopPropagation()
      forwardEventToCanvas(event)
    }
  }

  const handlePointerDown = (event: PointerEvent) => {
    if (forwardMiddlePointerIfNeeded(event, isMiddlePointerInput)) return
    handleLeftButtonReadOnlyPointer(event)
  }

  const handlePointerMove = (event: PointerEvent) => {
    if (forwardMiddlePointerIfNeeded(event, isMiddleButtonHeld)) return
    handleLeftButtonReadOnlyPointer(event)
  }

  const handlePointerUp = (event: PointerEvent) => {
    if (forwardMiddlePointerIfNeeded(event, isMiddleButtonEvent)) return
    handleLeftButtonReadOnlyPointer(event)
  }

  const forwardEventToCanvas = (
    event: WheelEvent | PointerEvent | MouseEvent,
  ) => {
    if (event instanceof WheelEvent && !shouldForwardWheelEvent(event)) return

    const canvasEl = canvasStore.canvas?.canvas
    if (!canvasEl) return
    event.preventDefault()
    event.stopPropagation()

    if (event instanceof WheelEvent) {
      const { clientX, clientY, deltaX, deltaY, ctrlKey, metaKey, shiftKey } =
        event
      canvasEl.dispatchEvent(
        new WheelEvent('wheel', {
          clientX,
          clientY,
          deltaX,
          deltaY,
          ctrlKey,
          metaKey,
          shiftKey,
        }),
      )
      return
    }

    if (event instanceof PointerEvent) {
      canvasEl.dispatchEvent(new PointerEvent(event.type, event))
      return
    }

    canvasEl.dispatchEvent(new MouseEvent(event.type, event))
  }

  return {
    handleWheel,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    forwardEventToCanvas,
    shouldHandleNodePointerEvents,
  }
}
