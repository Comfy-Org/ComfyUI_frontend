import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import type { Rect } from '@comfyorg/shared-frontend-utils/geometry'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import {
  LGraphCanvas,
  LGraphGroup,
  LGraphNode,
} from '@/lib/litegraph/src/litegraph'
import { createTestCanvasElement } from '@/utils/__tests__/canvasTestUtils'

export type Modifiers = Partial<
  Pick<MouseEventInit, 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>
>

export type PointerEventOptions = Modifiers & {
  bubbles?: boolean
  cancelable?: boolean
  isPrimary?: boolean
  button?: number
  buttons?: number
  pointerId?: number
  timeStamp?: number
}

export type PointerEventType =
  | 'pointerdown'
  | 'pointermove'
  | 'pointerup'
  | 'pointercancel'

export function createCanvas(graph: LGraph): LGraphCanvas {
  const canvasElement = createTestCanvasElement({ cssSize: [800, 600] })
  document.body.append(canvasElement)
  return new LGraphCanvas(canvasElement, graph, { skip_render: true })
}

export function addNode(graph: LGraph, title: string, x: number, y: number) {
  const node = new LGraphNode(title)
  node.pos = [x, y]
  node.size = [100, 60]
  node.updateArea()
  graph.add(node)
  return node
}

export function addGroup(graph: LGraph, title: string, bounds: Rect) {
  const group = new LGraphGroup(title)
  group._bounding.set(bounds)
  graph.add(group)
  return group
}

export function pointerEvent(
  type: PointerEventType,
  x: number,
  y: number,
  {
    button = 0,
    buttons,
    pointerId = 1,
    timeStamp,
    ...eventInit
  }: PointerEventOptions = {},
): CanvasPointerEvent {
  const pressed = type === 'pointerdown' || type === 'pointermove'
  const event = new PointerEvent(type, {
    button,
    buttons: buttons ?? (pressed ? (button === 2 ? 2 : 1) : 0),
    clientX: x,
    clientY: y,
    isPrimary: true,
    pointerId,
    ...eventInit,
  })
  if (timeStamp !== undefined) {
    Object.defineProperty(event, 'timeStamp', { value: timeStamp })
  }
  return Object.assign(event, {
    x,
    y,
    canvasX: x,
    canvasY: y,
    deltaX: 0,
    deltaY: 0,
    safeOffsetX: x,
    safeOffsetY: y,
  })
}

export function loseCapture(element: Element, pointerId = 1): void {
  element.releasePointerCapture(pointerId)
  element.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId }))
}

export function keyEvent(
  type: 'keydown' | 'keyup',
  key: string,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  const event = new KeyboardEvent(type, { ...init, key })
  Object.defineProperty(event, 'target', { value: { localName: 'div' } })
  return event
}

export function selectedTitles(canvas: LGraphCanvas): string[] {
  return [...canvas.selectedItems]
    .map((item) => ('title' in item ? String(item.title) : String(item)))
    .sort()
}
