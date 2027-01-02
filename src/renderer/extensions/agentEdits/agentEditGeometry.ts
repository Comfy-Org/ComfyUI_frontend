import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'

/** Space between a node and its outline. */
export const OUTLINE_GAP = 4

const CHROME_INSET = { top: 88, right: 16, bottom: 72, left: 16 }
const VIEW_ZOOM = 0.75
const MIN_VISIBLE_PX = 32

export interface ScreenRect {
  x: number
  y: number
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

interface CanvasView {
  offset: readonly [number, number]
  scale: number
}

export function toScreenRect(
  { offset, scale }: CanvasView,
  [x, y, width, height]: ReadOnlyRect,
): ScreenRect {
  return {
    x: (x + offset[0]) * scale,
    y: (y + offset[1]) * scale,
    width: width * scale,
    height: height * scale,
  }
}

export function toScreenPoint({ offset, scale }: CanvasView, { x, y }: Point) {
  return { x: (x + offset[0]) * scale, y: (y + offset[1]) * scale }
}

export function insideChrome([x, y, width, height]: ReadOnlyRect): ScreenRect {
  return {
    x: x + CHROME_INSET.left,
    y: y + CHROME_INSET.top,
    width: Math.max(0, width - CHROME_INSET.left - CHROME_INSET.right),
    height: Math.max(0, height - CHROME_INSET.top - CHROME_INSET.bottom),
  }
}

/** True once enough of the node shows in `view`. */
export function isInView(rect: ScreenRect, view: ScreenRect): boolean {
  const needed = (size: number) => Math.min(MIN_VISIBLE_PX, size / 3)
  const across =
    Math.min(rect.x + rect.width, view.x + view.width) -
    Math.max(rect.x, view.x)
  const down =
    Math.min(rect.y + rect.height, view.y + view.height) -
    Math.max(rect.y, view.y)
  return across >= needed(rect.width) && down >= needed(rect.height)
}

/** True while any part of the outline around `rect` is in `area`. */
export function isOutlineVisible(rect: ScreenRect, area: ScreenRect): boolean {
  return (
    rect.x - OUTLINE_GAP < area.x + area.width &&
    rect.x + rect.width + OUTLINE_GAP > area.x &&
    rect.y - OUTLINE_GAP < area.y + area.height &&
    rect.y + rect.height + OUTLINE_GAP > area.y
  )
}

/** DragAndScale never frames bounds smaller than this. */
const LITEGRAPH_BOUNDS_FLOOR = 300

/** Framing that fits `bounds` in the view without zooming in past 100%. */
export function framingFor(
  [x, y, width, height]: ReadOnlyRect,
  viewport: ReadOnlyRect,
): { bounds: ReadOnlyRect; zoom: number; viewport: ReadOnlyRect } {
  const paddedWidth = Math.max(width, viewport[2] * VIEW_ZOOM)
  const paddedHeight = Math.max(height, viewport[3] * VIEW_ZOOM)
  const wanted = Math.min(
    (VIEW_ZOOM * viewport[2]) / paddedWidth,
    (VIEW_ZOOM * viewport[3]) / paddedHeight,
  )
  const floored = Math.min(
    viewport[2] / Math.max(paddedWidth, LITEGRAPH_BOUNDS_FLOOR),
    viewport[3] / Math.max(paddedHeight, LITEGRAPH_BOUNDS_FLOOR),
  )
  return {
    bounds: [
      x - (paddedWidth - width) / 2,
      y - (paddedHeight - height) / 2,
      paddedWidth,
      paddedHeight,
    ],
    // fitToBounds treats bounds under 300 as 300; undo that so a small node
    // in a small area still lands at the scale it would fill a large one.
    zoom: wanted / floored,
    viewport,
  }
}
