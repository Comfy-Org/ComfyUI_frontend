import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'

const CHROME_INSET = { top: 88, right: 16, bottom: 72, left: 16 }
const VIEW_ZOOM = 0.75
const POINTER_SIZE = 24
const LABEL_OFFSET = { x: 16, y: 19 }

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

export interface CanvasView {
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

export function toCanvasPoint({ offset, scale }: CanvasView, { x, y }: Point) {
  return { x: x / scale - offset[0], y: y / scale - offset[1] }
}

export function insideChrome([x, y, width, height]: ReadOnlyRect): ScreenRect {
  return {
    x: x + CHROME_INSET.left,
    y: y + CHROME_INSET.top,
    width: Math.max(0, width - CHROME_INSET.left - CHROME_INSET.right),
    height: Math.max(0, height - CHROME_INSET.top - CHROME_INSET.bottom),
  }
}

/** True once a third of the node, or a third of the view for a larger node, is on screen. */
export function isInView(rect: ScreenRect, view: ScreenRect): boolean {
  const overlapX =
    Math.min(rect.x + rect.width, view.x + view.width) -
    Math.max(rect.x, view.x)
  const overlapY =
    Math.min(rect.y + rect.height, view.y + view.height) -
    Math.max(rect.y, view.y)
  if (overlapX <= 0 || overlapY <= 0) return false
  const smallerArea = Math.min(
    rect.width * rect.height,
    view.width * view.height,
  )
  return overlapX * overlapY >= smallerArea / 3
}

/** The parts of `visible` beside and above a panel in its bottom-right corner. */
export function areasAround(
  visible: ScreenRect,
  panel: ScreenRect | null,
): ScreenRect[] {
  if (!panel) return [visible]
  const { x, y, width, height } = visible
  return [
    { x, y, width: Math.min(width, panel.x - x), height },
    { x, y, width, height: Math.min(height, panel.y - y) },
  ]
}

export interface CursorPlace {
  pointer: Point
  label: Point
}

interface Size {
  width: number
  height: number
}

/** Puts the cursor in the area where it moves least from `tip`. At the right edge the label slides under the pointer first, so the pointer keeps marking its spot. */
export function placeCursor(
  tip: Point,
  label: Size,
  areas: readonly ScreenRect[],
): CursorPlace {
  const [nearest] = areas
    .map((area) => placeWithin(area, tip, label))
    .sort((a, b) => a.moved - b.moved)
  return nearest
}

function placeWithin(area: ScreenRect, tip: Point, label: Size) {
  const right = area.x + area.width
  const bottom = area.y + area.height
  const pointer = {
    x: Math.min(tip.x, right - POINTER_SIZE),
    y: Math.min(tip.y, bottom - LABEL_OFFSET.y - label.height),
  }
  const labelX = pointer.x + LABEL_OFFSET.x
  const shiftedX = Math.min(labelX, right - label.width)
  return {
    pointer,
    label: { x: shiftedX, y: pointer.y + LABEL_OFFSET.y },
    moved: tip.x - pointer.x + (tip.y - pointer.y) + (labelX - shiftedX),
  }
}

/** Rows from top to bottom, each from left to right. A node joins a row when it starts above the middle of the row's first node. */
export function inReadingOrder<T extends { rect: ScreenRect }>(
  items: readonly T[],
): T[] {
  const rows: T[][] = []
  for (const item of [...items].sort((a, b) => a.rect.y - b.rect.y)) {
    const row = rows.at(-1)
    const first = row?.[0].rect
    if (row && first && item.rect.y < first.y + first.height / 2) row.push(item)
    else rows.push([item])
  }
  return rows.flatMap((row) => row.sort((a, b) => a.rect.x - b.rect.x))
}

/** Framing that fits `bounds` in the view without zooming in past 100%. */
export function framingFor(
  [x, y, width, height]: ReadOnlyRect,
  viewport: ReadOnlyRect,
): { bounds: ReadOnlyRect; zoom: number; viewport: ReadOnlyRect } {
  const paddedWidth = Math.max(width, viewport[2] * VIEW_ZOOM)
  const paddedHeight = Math.max(height, viewport[3] * VIEW_ZOOM)
  return {
    bounds: [
      x - (paddedWidth - width) / 2,
      y - (paddedHeight - height) / 2,
      paddedWidth,
      paddedHeight,
    ],
    zoom: VIEW_ZOOM,
    viewport,
  }
}
