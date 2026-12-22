import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'

import { visibleCanvasViewport } from '@/composables/canvas/visibleCanvasViewport'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'

/** Keeps pointers and "in view" checks clear of the floating top bar and canvas menu. */
const CHROME_INSET = { top: 88, right: 16, bottom: 72, left: 16 }

export interface ScreenRect {
  x: number
  y: number
  width: number
  height: number
}

export function toScreen(
  canvas: LGraphCanvas,
  [x, y]: readonly [number, number],
): { x: number; y: number } {
  const { offset, scale } = canvas.ds
  return { x: (x + offset[0]) * scale, y: (y + offset[1]) * scale }
}

/** The node's bounds, title included, in pixels relative to the canvas element. */
export function nodeScreenRect(
  canvas: LGraphCanvas,
  nodeId: NodeId,
): ScreenRect | null {
  const node = canvas.graph?.getNodeById(nodeId)
  if (!node) return null
  const [x, y, width, height] = node.boundingRect
  const topLeft = toScreen(canvas, [x, y])
  const scale = canvas.ds.scale
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: width * scale,
    height: height * scale,
  }
}

/** The part of the canvas the person can actually see, in canvas pixels. */
export function visibleScreenRect(canvas: LGraphCanvas): ScreenRect {
  const [x, y, width, height]: ReadOnlyRect = visibleCanvasViewport(canvas)
  return {
    x: x + CHROME_INSET.left,
    y: y + CHROME_INSET.top,
    width: Math.max(0, width - CHROME_INSET.left - CHROME_INSET.right),
    height: Math.max(0, height - CHROME_INSET.top - CHROME_INSET.bottom),
  }
}

/** True when at least a third of the node is in view. */
export function isNodeInView(canvas: LGraphCanvas, nodeId: NodeId): boolean {
  const rect = nodeScreenRect(canvas, nodeId)
  if (!rect) return false
  const view = visibleScreenRect(canvas)
  const overlapX =
    Math.min(rect.x + rect.width, view.x + view.width) -
    Math.max(rect.x, view.x)
  const overlapY =
    Math.min(rect.y + rect.height, view.y + view.height) -
    Math.max(rect.y, view.y)
  if (overlapX <= 0 || overlapY <= 0) return false
  return overlapX * overlapY >= (rect.width * rect.height) / 3
}

export type EdgeSide = 'left' | 'right' | 'top' | 'bottom'

/** Gap between the pointer and the edge of the visible canvas. */
const EDGE_MARGIN = 12

/**
 * Pins a pointer to the edge of the visible canvas on the side the target is,
 * level with the target where the edge allows.
 */
export function pinToEdge(
  view: ScreenRect,
  target: ScreenRect,
  halfPointer: { width: number; height: number },
): { side: EdgeSide; x: number; y: number } {
  const cx = view.x + view.width / 2
  const cy = view.y + view.height / 2
  const tx = target.x + target.width / 2
  const ty = target.y + target.height / 2
  const clamp = (v: number, lo: number, hi: number) =>
    Math.min(Math.max(v, lo), Math.max(lo, hi))
  const horizontal =
    Math.abs(tx - cx) / Math.max(1, view.width) >=
    Math.abs(ty - cy) / Math.max(1, view.height)
  if (horizontal) {
    const y = clamp(
      ty,
      view.y + halfPointer.height,
      view.y + view.height - halfPointer.height,
    )
    return tx > cx
      ? { side: 'right', x: view.x + view.width - EDGE_MARGIN, y }
      : { side: 'left', x: view.x + EDGE_MARGIN, y }
  }
  const x = clamp(
    tx,
    view.x + halfPointer.width,
    view.x + view.width - halfPointer.width,
  )
  return ty > cy
    ? { side: 'bottom', x, y: view.y + view.height - EDGE_MARGIN }
    : { side: 'top', x, y: view.y + EDGE_MARGIN }
}
