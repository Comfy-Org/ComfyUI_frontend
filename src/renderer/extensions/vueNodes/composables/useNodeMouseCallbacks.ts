import { useEventListener } from '@vueuse/core'
import { toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { allowsNodeInteraction } from '@/renderer/core/canvas/allowsNodeInteraction'
import type { CanvasMouseEvent } from '@comfyorg/graph-model/events'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { cancelNodePress } from '@/renderer/extensions/vueNodes/composables/useNodePointerInteractions'

interface DeliveredEvents {
  onDblClick: MouseEvent
  onMouseDown: PointerEvent
  onMouseEnter: PointerEvent
  onMouseLeave: PointerEvent
  onMouseMove: PointerEvent
  onMouseUp: PointerEvent
}

type MouseCallback = keyof DeliveredEvents

type CanvasEventFor<C extends MouseCallback> = DeliveredEvents[C] &
  CanvasMouseEvent

const invokers: {
  [C in MouseCallback]: (
    node: LGraphNode,
    event: CanvasEventFor<C>,
    pos: Point,
    canvas: LGraphCanvas
  ) => boolean | void
} = {
  onMouseEnter: (node, event) => node.onMouseEnter?.(event),
  onMouseMove: (node, event, pos, canvas) =>
    node.onMouseMove?.(event, pos, canvas),
  onMouseLeave: (node, event) => node.onMouseLeave?.(event),
  onMouseDown: (node, event, pos, canvas) =>
    node.onMouseDown?.(event, pos, canvas),
  onMouseUp: (node, event, pos, canvas) => node.onMouseUp?.(event, pos, canvas),
  onDblClick: (node, event, pos, canvas) =>
    node.onDblClick?.(event, pos, canvas)
}

const OWN_DOUBLE_CLICK_TARGETS = '.lg-slot, .lg-node-widget'

const reportedFailures = new Set<string>()

function toCanvasEvent<E extends MouseEvent>(
  canvas: LGraphCanvas,
  event: E
): E & CanvasMouseEvent {
  canvas.adjustMouseEvent(event)
  return event
}

function whenPointerEnds(
  pointerId: number,
  onEnd: (event: PointerEvent) => void
) {
  const end = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return
    window.removeEventListener('pointerup', end, true)
    window.removeEventListener('pointercancel', end, true)
    onEnd(event)
  }
  window.addEventListener('pointerup', end, true)
  window.addEventListener('pointercancel', end, true)
}

function holdCanvasPointerUntilRelease(
  canvas: LGraphCanvas,
  pointerId: number
) {
  if (canvas.pointer.isDown) return
  canvas.pointer.isDown = true
  whenPointerEnds(pointerId, () => {
    canvas.pointer.isDown = false
  })
}

function reportMouseCallbackFailure(
  error: unknown,
  node: LGraphNode,
  callback: MouseCallback
) {
  const key = `${node.type}:${callback}`
  if (reportedFailures.has(key)) return
  reportedFailures.add(key)
  reportError(error, {
    surface: 'graph',
    errorType: 'failure_invoking_node_mouse_callback',
    tags: { node_type: node.type, callback }
  })
}

/** Calls a node's classic `onMouseEnter`, `onMouseMove`, `onMouseLeave`, `onMouseDown`, `onMouseUp` and `onDblClick` callbacks for pointer input on its Vue node element, as the canvas renderer does. `onMouseUp` follows only a press that `onMouseDown` took. */
export function useNodeMouseCallbacks(
  nodeId: MaybeRefOrGetter<NodeId>,
  target: MaybeRefOrGetter<HTMLElement | null>
) {
  const canvasStore = useCanvasStore()
  let hoveredNode: LGraphNode | undefined

  function deliver<C extends MouseCallback>(
    node: LGraphNode | undefined,
    callback: C,
    domEvent: DeliveredEvents[C]
  ): boolean {
    const canvas = canvasStore.canvas
    if (!canvas || !node?.[callback]) return false
    canvas.setDirty(true)
    const event = toCanvasEvent(canvas, domEvent)
    try {
      const pos: Point = [
        event.canvasX - node.pos[0],
        event.canvasY - node.pos[1]
      ]
      return invokers[callback](node, event, pos, canvas) === true
    } catch (error) {
      reportMouseCallbackFailure(error, node, callback)
      return false
    }
  }

  useEventListener(target, 'pointerenter', (event: PointerEvent) => {
    hoveredNode =
      canvasStore.canvas?.graph?.getNodeById(toValue(nodeId)) ?? undefined
    deliver(hoveredNode, 'onMouseEnter', event)
  })

  useEventListener(
    target,
    'pointermove',
    (event: PointerEvent) => deliver(hoveredNode, 'onMouseMove', event),
    { capture: true }
  )

  function editableCanvas() {
    const canvas = canvasStore.canvas
    if (!canvas || canvasStore.isReadOnly || canvas.selectOnly) return
    return canvas
  }

  function interactiveNode(canvas: LGraphCanvas) {
    const node = canvas.graph?.getNodeById(toValue(nodeId)) ?? undefined
    if (allowsNodeInteraction(canvas, node)) return node
  }

  useEventListener(target, 'pointerdown', (event: PointerEvent) => {
    const canvas = editableCanvas()
    if (!canvas || event.button !== 0) return
    const node = interactiveNode(canvas)
    if (!node?.onMouseDown) return
    holdCanvasPointerUntilRelease(canvas, event.pointerId)
    if (!deliver(node, 'onMouseDown', event)) return
    cancelNodePress(event.pointerId)
    whenPointerEnds(event.pointerId, (end) => {
      if (end.type === 'pointerup') deliver(node, 'onMouseUp', end)
    })
  })

  useEventListener(target, 'dblclick', (event: MouseEvent) => {
    const canvas = editableCanvas()
    if (!canvas) return
    if (
      event.target instanceof Element &&
      event.target.closest(OWN_DOUBLE_CLICK_TARGETS)
    )
      return
    deliver(interactiveNode(canvas), 'onDblClick', event)
  })

  useEventListener(target, 'pointerleave', (event: PointerEvent) => {
    const node = hoveredNode
    hoveredNode = undefined
    deliver(node, 'onMouseLeave', event)
  })
}
