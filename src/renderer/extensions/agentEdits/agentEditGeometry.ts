import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'

/** Space between a node and its outline. */
export const OUTLINE_GAP = 4

const CHROME_INSET = { top: 88, right: 16, bottom: 72, left: 16 }
const VIEW_ZOOM = 0.75
const POINTER_SIZE = 24
const LABEL_OFFSET = { x: 16, y: 19 }
const LABEL_HEIGHT = 26
/** How far the tip rests inside a node's bottom-right corner. */
const CORNER_OVERLAP = 8
/** How much of a node has to show, across and down: this many pixels, or a third of a small node. */
const MIN_VISIBLE = 32
/** The share of that which is enough for the node the cursor is on, so it does not flicker at the limit. */
const HOLD_SHARE = 0.6
/** How far past each edge the tip goes, so that pointer and label are out of view before they disappear. */
const EXIT_MARGIN = { top: 100, right: 50, bottom: 50, left: 200 }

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

interface CursorState {
  /** The cursor is on the node, or on its way there. */
  hasCursor: boolean
}

/** True once enough of the node shows in `view` for the cursor to rest on it. */
export function isInView(
  rect: ScreenRect,
  view: ScreenRect,
  { hasCursor }: CursorState = { hasCursor: false },
): boolean {
  const share = hasCursor ? HOLD_SHARE : 1
  const needed = (size: number) => Math.min(MIN_VISIBLE, size / 3) * share
  const across =
    Math.min(rect.x + rect.width, view.x + view.width) -
    Math.max(rect.x, view.x)
  const down =
    Math.min(rect.y + rect.height, view.y + view.height) -
    Math.max(rect.y, view.y)
  return across >= needed(rect.width) && down >= needed(rect.height)
}

/** Where the tip rests on a node: just inside its bottom-right corner, or as close as the open areas allow. Null when no open area shows enough of the node. */
export function seatOn(
  rect: ScreenRect,
  scale: number,
  areas: readonly ScreenRect[],
  state: CursorState,
): Point | null {
  const overlap = CORNER_OVERLAP * Math.min(1, scale)
  const corner = {
    x: rect.x + rect.width - overlap,
    y: rect.y + rect.height - overlap,
  }
  const open = areas.filter((area) => isInView(rect, area, state))
  if (open.length === 0) return null
  return placeCursor(corner, { width: 0, height: LABEL_HEIGHT }, open).pointer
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

export function centerOf({ x, y, width, height }: ScreenRect): Point {
  return { x: x + width / 2, y: y + height / 2 }
}

export function containsPoint(area: ScreenRect, { x, y }: Point): boolean {
  return (
    x >= area.x &&
    x <= area.x + area.width &&
    y >= area.y &&
    y <= area.y + area.height
  )
}

/** Where the line from `from` through `toward` has taken the whole cursor out of `area`. */
export function pointPastEdge(
  area: ScreenRect,
  from: Point,
  toward: Point,
): Point {
  const dx = toward.x - from.x
  const dy = toward.y - from.y
  const edgeX =
    dx > 0 ? area.x + area.width + EXIT_MARGIN.right : area.x - EXIT_MARGIN.left
  const edgeY =
    dy > 0
      ? area.y + area.height + EXIT_MARGIN.bottom
      : area.y - EXIT_MARGIN.top
  const reach = Math.min(
    dx === 0 ? Infinity : (edgeX - from.x) / dx,
    dy === 0 ? Infinity : (edgeY - from.y) / dy,
  )
  if (!Number.isFinite(reach) || reach <= 0) return from
  return { x: from.x + dx * reach, y: from.y + dy * reach }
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

/** A glide over the edge of the canvas. `pull` is how much the cursor keeps of the shift it has at the glide's `inner` end. */
export interface CursorCrossing {
  inner: Point
  pull: number
}

interface Size {
  width: number
  height: number
}

/** Puts the cursor in the area where the pointer moves least from `tip`, then the label. At the right edge the label slides under the pointer first, so the pointer keeps marking its spot. */
export function placeCursor(
  tip: Point,
  label: Size,
  areas: readonly ScreenRect[],
): CursorPlace {
  const [nearest] = areas
    .map((area) => placeWithin(area, tip, label))
    .sort((a, b) => a.moved - b.moved || a.labelMoved - b.labelMoved)
  return nearest
}

/** Places a cursor that passes the edge: a straight line that nothing holds back. */
export function placeCrossing(
  tip: Point,
  { inner, pull }: CursorCrossing,
  label: Size,
  areas: readonly ScreenRect[],
): CursorPlace {
  const held = placeCursor(inner, label, areas)
  const shift = (place: Point, offset: Point) => ({
    x: tip.x + offset.x + (place.x - inner.x - offset.x) * pull,
    y: tip.y + offset.y + (place.y - inner.y - offset.y) * pull,
  })
  return {
    pointer: shift(held.pointer, { x: 0, y: 0 }),
    label: shift(held.label, LABEL_OFFSET),
  }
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
    moved: tip.x - pointer.x + (tip.y - pointer.y),
    labelMoved: labelX - shiftedX,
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
