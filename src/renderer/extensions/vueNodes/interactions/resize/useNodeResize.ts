import {
  hasNorthEdge,
  hasWestEdge,
  resizeBox,
} from '@comfyorg/graph-model/arrange/cornerResize'
import type { ResizeBoxOptions } from '@comfyorg/graph-model/arrange/cornerResize'
import type { Positionable } from '@comfyorg/graph-model/interfaces'
import type {
  Bounds,
  CompassCorners,
  Point2D as Point,
  Size2D as Size,
} from '@comfyorg/shared-frontend-utils/geometry'
import { tryOnScopeDispose, useEventListener } from '@vueuse/core'
import { attempt } from 'es-toolkit'
import { ref } from 'vue'

import { startResizeSnap } from '@/lib/litegraph/src/canvas/gestureSnap'
import {
  idleGesture,
  reduceGesture,
} from '@/lib/litegraph/src/canvas/reduceGesture'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { useTransformState } from '@/renderer/core/layout/transform/useTransformState'
import { removeNodeTitleHeight } from '@/renderer/core/layout/utils/nodeSizeUtil'
import { useNodeSnap } from '@/renderer/extensions/vueNodes/composables/useNodeSnap'
import { useShiftKeySync } from '@/renderer/extensions/vueNodes/composables/useShiftKeySync'
import { measureNodeMinimum } from '@/renderer/extensions/vueNodes/interactions/resize/nodeMinimumSize'

interface ResizeOrigin {
  element: HTMLElement
  position: Point
  minAt?: ResizeBoxOptions['minAt']
  snapItem?: Positionable
  fit?: (size: Size, start: Size) => Size | undefined
  onDrag?: () => void
  clickTolerance?: number
}

export interface ResizeCallbackPayload {
  size: Size
  position?: Point
}

export function useNodeResize(
  resizeCallback: (
    payload: ResizeCallbackPayload,
    element: HTMLElement,
  ) => void,
) {
  const transformState = useTransformState()

  const isResizing = ref(false)
  const resizeStartPointer = ref<Point | null>(null)
  const resizeStartSize = ref<Size | null>(null)
  const resizeStartPosition = ref<Point | null>(null)
  const resizeCorner = ref<CompassCorners>('SE')

  const { shouldSnap, gridSize } = useNodeSnap()

  const { trackShiftKey } = useShiftKeySync()

  const canvasStore = useCanvasStore()

  let endActiveResize: (() => void) | undefined
  tryOnScopeDispose(() => endActiveResize?.())

  const startResize = (
    event: PointerEvent,
    corner: CompassCorners,
    {
      element: nodeElement,
      position,
      minAt = (width) =>
        measureNodeMinimum(nodeElement, width, {
          scale: transformState.camera.z,
          rowSlack: 0,
        }),
      snapItem,
      fit,
      onDrag,
      clickTolerance = 0,
    }: ResizeOrigin,
  ) => {
    event.stopPropagation()

    const target = event.currentTarget
    if (!(target instanceof HTMLElement)) return

    endActiveResize?.()

    const rect = nodeElement.getBoundingClientRect()
    const scale = transformState.camera.z

    const startSize: Size = {
      width: rect.width / scale,
      height: rect.height / scale,
    }

    const { canvas } = canvasStore
    const resizeSnap =
      canvas && snapItem ? startResizeSnap(canvas, snapItem) : undefined
    const startPosition: Point = { ...position }

    const stopShiftSync = trackShiftKey(event.shiftKey)

    target.setPointerCapture(event.pointerId)

    resizeStartPointer.value = { x: event.clientX, y: event.clientY }
    resizeStartSize.value = startSize
    resizeStartPosition.value = startPosition
    resizeCorner.value = corner

    let gesture = reduceGesture(idleGesture, {
      type: 'down',
      position: { x: event.clientX, y: event.clientY },
      timeStamp: event.timeStamp,
      button: event.button,
      policy: { maxClickDrift: clickTolerance, doubleClickTime: 0 },
    }).state

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return
      const result = reduceGesture(gesture, {
        type: 'move',
        position: { x: moveEvent.clientX, y: moveEvent.clientY },
      })
      gesture = result.state
      if (gesture.phase !== 'dragging') return
      if (result.effects.includes('startDrag')) {
        layoutStore.isResizingVueNodes.value = true
        isResizing.value = true
        onDrag?.()
      }
      if (
        !resizeStartPointer.value ||
        !resizeStartSize.value ||
        !resizeStartPosition.value
      ) {
        return
      }

      const scale = transformState.camera.z
      const deltaX =
        (moveEvent.clientX - resizeStartPointer.value.x) / (scale || 1)
      const deltaY =
        (moveEvent.clientY - resizeStartPointer.value.y) / (scale || 1)

      const activeCorner = resizeCorner.value
      const snapToGrid = shouldSnap(moveEvent)
      function snapBody(box: Bounds, min: Size): Bounds {
        if (!resizeSnap) return box
        const titleBand = box.height - removeNodeTitleHeight(box.height)
        const snapped = resizeSnap.resize(
          { ...box, height: box.height - titleBand },
          activeCorner,
          { snapToGrid, min: { ...min, height: min.height - titleBand } },
        )
        return { ...snapped, height: snapped.height + titleBand }
      }
      const resized = resizeBox(
        { ...resizeStartPosition.value, ...resizeStartSize.value },
        activeCorner,
        { x: deltaX, y: deltaY },
        {
          grid: snapToGrid ? gridSize.value : 0,
          sizeRounding: 'ceil',
          minAt,
          snap: snapBody,
        },
      )
      const fitted = fit?.(resized, resizeStartSize.value)
      const {
        x: newX,
        y: newY,
        width: newWidth,
        height: newHeight,
      } = fitted
        ? {
            ...fitted,
            x: hasWestEdge(activeCorner)
              ? resized.x + resized.width - fitted.width
              : resized.x,
            y: hasNorthEdge(activeCorner)
              ? resized.y + resized.height - fitted.height
              : resized.y,
          }
        : resized

      const payload: ResizeCallbackPayload = {
        size: { width: newWidth, height: newHeight },
      }

      if (activeCorner !== 'SE') {
        payload.position = { x: newX, y: newY }
      }

      resizeCallback(payload, nodeElement)
    }

    const cleanup = () => {
      if (endActiveResize !== cleanup) return
      endActiveResize = undefined
      attempt(() => target.releasePointerCapture(event.pointerId))
      isResizing.value = false
      layoutStore.isResizingVueNodes.value = false
      resizeStartPointer.value = null
      resizeStartSize.value = null
      resizeStartPosition.value = null
      resizeSnap?.stop()

      stopShiftSync()

      stopMoveListen()
      stopUpListen()
      stopCancelListen()
      stopLostCaptureListen()
    }

    const stopMoveListen = useEventListener('pointermove', handlePointerMove)
    const finish = (finishEvent: PointerEvent) => {
      if (finishEvent.pointerId === event.pointerId) cleanup()
    }
    const stopUpListen = useEventListener('pointerup', finish)
    const stopCancelListen = useEventListener('pointercancel', finish)
    const stopLostCaptureListen = useEventListener(
      target,
      'lostpointercapture',
      finish,
    )
    endActiveResize = cleanup
  }

  return {
    startResize,
    isResizing,
  }
}
