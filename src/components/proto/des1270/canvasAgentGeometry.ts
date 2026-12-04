import type { PinStatus } from '@/workbench/extensions/agent/proto/des1270'

/** A screen-space box: left, top, width, height in CSS px. */
export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export interface ScreenPoint {
  x: number
  y: number
}

/** How the canvas maps to the screen: screen = (canvas + offset) × scale + origin. */
export interface CanvasView {
  scale: number
  offset: readonly [number, number]
  origin: ScreenPoint
}

/** Converts a point in canvas coordinates to screen px. */
export function toScreenPoint(
  [x, y]: readonly [number, number],
  { scale, offset, origin }: CanvasView
): ScreenPoint {
  return {
    x: (x + offset[0]) * scale + origin.x,
    y: (y + offset[1]) * scale + origin.y
  }
}

/** A node's top-right corner, title included, from its bounds `[x, y, width, height]` in canvas coordinates. */
export function nodeAnchor(
  bounds: ArrayLike<number>
): readonly [number, number] {
  return [bounds[0] + bounds[2], bounds[1]]
}

/** The top-right corner of the box around several nodes' bounds, so one pin marks the group. */
export function groupAnchor(
  bounds: readonly ArrayLike<number>[]
): readonly [number, number] {
  const right = Math.max(...bounds.map((b) => b[0] + b[2]))
  const top = Math.min(...bounds.map((b) => b[1]))
  return [right, top]
}

/** Places a pin of `size` just past the anchor: `gap` px right of it and `gap` px above. */
export function pinBox(anchor: ScreenPoint, size: number, gap = 4): Box {
  return {
    left: anchor.x + gap,
    top: anchor.y - gap - size,
    width: size,
    height: size
  }
}

/** Distance from a point to the nearest edge of a box; 0 when inside. */
function distanceToBox(box: Box, point: ScreenPoint): number {
  const dx = Math.max(box.left - point.x, 0, point.x - (box.left + box.width))
  const dy = Math.max(box.top - point.y, 0, point.y - (box.top + box.height))
  return Math.hypot(dx, dy)
}

/** Distance from a box to its nearest socket, or Infinity with no sockets. */
export function nearestSocketDistance(
  box: Box,
  sockets: readonly ScreenPoint[]
): number {
  return sockets.reduce(
    (min, socket) => Math.min(min, distanceToBox(box, socket)),
    Infinity
  )
}

/**
 * Moves a box up in `step` px until no socket is closer than `keepOut`.
 * Returns the placed box and its distance to the nearest socket.
 */
export function clearOfSockets(
  box: Box,
  sockets: readonly ScreenPoint[],
  { keepOut = 24, step = 8, maxSteps = 16 } = {}
): { box: Box; distance: number } {
  let placed = box
  for (let i = 0; i < maxSteps; i++) {
    const distance = nearestSocketDistance(placed, sockets)
    if (distance >= keepOut) return { box: placed, distance }
    placed = { ...placed, top: placed.top - step }
  }
  return { box: placed, distance: nearestSocketDistance(placed, sockets) }
}

/** Moves a box right of `obstacle` when the two overlap. */
export function clearOf(box: Box, obstacle: Box | undefined, gap = 4): Box {
  if (!obstacle) return box
  const overlaps =
    box.left < obstacle.left + obstacle.width &&
    obstacle.left < box.left + box.width &&
    box.top < obstacle.top + obstacle.height &&
    obstacle.top < box.top + box.height
  return overlaps ? { ...box, left: obstacle.left + obstacle.width + gap } : box
}

const PRIORITY: PinStatus[] = ['waiting', 'failed', 'working', 'done', 'seen']

/** The status a group of pins shows: the most urgent one. */
export function mostUrgent(statuses: readonly PinStatus[]): PinStatus {
  return PRIORITY.find((status) => statuses.includes(status)) ?? 'seen'
}

export interface PlacedPin {
  id: string
  x: number
  y: number
  status: PinStatus
}

export interface PinGroup {
  ids: string[]
  x: number
  y: number
  status: PinStatus
}

/** Merges pins whose anchors sit within `radius` px of a group's first pin. */
export function groupPins(
  pins: readonly PlacedPin[],
  radius: number
): PinGroup[] {
  const groups: PinGroup[] = []
  for (const pin of pins) {
    const group = groups.find(
      (g) => Math.hypot(g.x - pin.x, g.y - pin.y) <= radius
    )
    if (group) {
      group.ids.push(pin.id)
      group.status = mostUrgent([group.status, pin.status])
    } else
      groups.push({ ids: [pin.id], x: pin.x, y: pin.y, status: pin.status })
  }
  return groups
}

/** How far to move a span sideways so it sits `gutter` px inside `bounds`; the left edge wins when it can't fit. */
export function shiftIntoView(
  span: { left: number; right: number },
  bounds: { left: number; right: number },
  gutter = 8
): number {
  const fromLeft = bounds.left + gutter - span.left
  const fromRight = bounds.right - gutter - span.right
  return Math.max(fromLeft, Math.min(0, fromRight)) || 0
}

/**
 * Where the bottom-of-screen composer sits, in screen px: centred in the
 * visible canvas, as wide as `maxWidth` allows, and clear of the canvas
 * toolbar. When centring would make it narrower than `minWidth`, it slides
 * left instead of shrinking.
 */
export function bottomComposerSpan(
  visible: { left: number; right: number },
  toolbarLeft: number | undefined,
  { maxWidth = 560, minWidth = 320, gap = 8 } = {}
): { left: number; width: number } {
  const limitLeft = visible.left + gap
  const limitRight = Math.min(
    visible.right - gap,
    (toolbarLeft ?? Infinity) - gap
  )
  const centre = (visible.left + visible.right) / 2
  const half = Math.min(maxWidth / 2, centre - limitLeft, limitRight - centre)
  if (half * 2 >= minWidth) return { left: centre - half, width: half * 2 }
  const width = Math.max(0, Math.min(maxWidth, limitRight - limitLeft))
  const left = Math.min(
    Math.max(centre - width / 2, limitLeft),
    limitRight - width
  )
  return { left, width }
}
