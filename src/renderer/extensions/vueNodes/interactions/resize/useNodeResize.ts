import { tryOnScopeDispose, useEventListener } from '@vueuse/core'
import { attempt } from 'es-toolkit'
import { ref } from 'vue'

import type {
  Bounds,
  CompassCorners,
  Point2D as Point,
  Size2D as Size
} from '@comfyorg/shared-frontend-utils/geometry'
import type { Positionable } from '@comfyorg/graph-model/interfaces'
import { CanvasPointer } from '@/lib/litegraph/src/CanvasPointer'
import { captureGesture } from '@/lib/litegraph/src/canvas/captureGesture'
import type { GestureEvent } from '@/lib/litegraph/src/canvas/reduceGesture'
import {
  idleGesture,
  reduceGesture
} from '@/lib/litegraph/src/canvas/reduceGesture'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { resizeBox } from '@comfyorg/graph-model/arrange/cornerResize'
import type { ResizeBoxOptions } from '@comfyorg/graph-model/arrange/cornerResize'
import { startResizeSnap } from '@/lib/litegraph/src/canvas/gestureSnap'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { removeNodeTitleHeight } from '@/renderer/core/layout/utils/nodeSizeUtil'
import { useNodeSnap } from '@/renderer/extensions/vueNodes/composables/useNodeSnap'
import { measureNodeMinimum } from '@/renderer/extensions/vueNodes/interactions/resize/nodeMinimumSize'
import { useShiftKeySync } from '@/renderer/extensions/vueNodes/composables/useShiftKeySync'
import { useTransformState } from '@/renderer/core/layout/transform/useTransformState'

interface ResizeOrigin {
  element: HTMLElement
  position: Point
  minAt?: ResizeBoxOptions['minAt']
  snapItem?: Positionable
}

export interface ResizeCallbackPayload {
  size: Size
  position?: Point
}

function clientPoint(event: PointerEvent): Point {
  return { x: event.clientX, y: event.clientY }
}

export function useNodeResize(
  resizeCallback: (payload: ResizeCallbackPayload, element: HTMLElement) => void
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

  function beginResize(
    event: PointerEvent,
    corner: CompassCorners,
    {
      element: nodeElement,
      position,
      minAt = (width) =>
        measureNodeMinimum(nodeElement, width, {
          scale: transformState.camera.z,
          rowSlack: 0
        }),
      snapItem
    }: ResizeOrigin,
    target: HTMLElement
  ) {
    endActiveResize?.()

    const rect = nodeElement.getBoundingClientRect()
    const scale = transformState.camera.z

    const startSize: Size = {
      width: rect.width / scale,
      height: rect.height / scale
    }

    const { canvas } = canvasStore
    const resizeSnap =
      canvas && snapItem ? startResizeSnap(canvas, snapItem) : undefined
    const startPosition: Point = { ...position }

    const stopShiftSync = trackShiftKey(event.shiftKey)

    target.setPointerCapture(event.pointerId)

    layoutStore.isResizingVueNodes.value = true
    isResizing.value = true
    resizeStartPointer.value = { x: event.clientX, y: event.clientY }
    resizeStartSize.value = startSize
    resizeStartPosition.value = startPosition
    resizeCorner.value = corner

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (
        !isResizing.value ||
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
          { snapToGrid, min: { ...min, height: min.height - titleBand } }
        )
        return { ...snapped, height: snapped.height + titleBand }
      }
      const {
        x: newX,
        y: newY,
        width: newWidth,
        height: newHeight
      } = resizeBox(
        { ...resizeStartPosition.value, ...resizeStartSize.value },
        activeCorner,
        { x: deltaX, y: deltaY },
        {
          grid: snapToGrid ? gridSize.value : 0,
          sizeRounding: 'ceil',
          minAt,
          snap: snapBody
        }
      )

      const payload: ResizeCallbackPayload = {
        size: { width: newWidth, height: newHeight }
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
    }

    const stopMoveListen = useEventListener('pointermove', handlePointerMove)
    const stopUpListen = useEventListener('pointerup', cleanup)
    const stopCancelListen = useEventListener('pointercancel', cleanup)
    endActiveResize = cleanup
    return handlePointerMove
  }

  function startResize(
    event: PointerEvent,
    corner: CompassCorners,
    origin: ResizeOrigin
  ) {
    event.stopPropagation()
    const target = event.currentTarget
    if (!(target instanceof HTMLElement)) return
    beginResize(event, corner, origin, target)
  }

  function pressResize(
    event: PointerEvent,
    corner: CompassCorners,
    origin: ResizeOrigin,
    onClick: () => void
  ) {
    const { currentTarget } = event
    if (!(currentTarget instanceof HTMLElement)) return
    const handle = currentTarget

    endActiveResize?.()
    const releaseCapture = captureGesture(handle, event.pointerId, endPress)
    let gesture = reduceGesture(idleGesture, {
      type: 'down',
      position: clientPoint(event),
      timeStamp: event.timeStamp,
      button: event.button,
      policy: CanvasPointer.gesturePolicy()
    }).state

    function step(pointerEvent: PointerEvent, gestureEvent: GestureEvent) {
      if (pointerEvent.pointerId !== event.pointerId) return
      const { state, effects } = reduceGesture(gesture, gestureEvent)
      gesture = state
      if (state.phase === 'pressed') return
      endPress()
      if (effects.includes('startDrag'))
        beginResize(event, corner, origin, handle)(pointerEvent)
      if (effects.includes('endDrag')) endActiveResize?.()
      if (effects.includes('click')) onClick()
    }

    function endPress() {
      endActiveResize = undefined
      stopMoveListen()
      stopUpListen()
      stopCancelListen()
      releaseCapture()
    }

    const stopMoveListen = useEventListener('pointermove', (e) =>
      step(e, { type: 'move', position: clientPoint(e) })
    )
    const stopUpListen = useEventListener('pointerup', (e) =>
      step(e, {
        type: 'up',
        position: clientPoint(e),
        acceptsDoubleClick: false
      })
    )
    const stopCancelListen = useEventListener('pointercancel', (e) =>
      step(e, { type: 'cancel' })
    )
    endActiveResize = endPress
  }

  tryOnScopeDispose(() => endActiveResize?.())

  return {
    startResize,
    pressResize,
    isResizing
  }
}
