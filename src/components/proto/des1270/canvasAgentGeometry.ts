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

/** Which way a pin grows from its anchor: over its node, or past its right edge. */
export type PinSide = 'inside' | 'outside'

/**
 * Places a pin of `size` with its tail `gap` px above the anchor. Inside, the
 * pin's right edge lines up with the node's; outside, its left edge starts
 * `gap` px past it.
 */
export function pinBox(
  anchor: ScreenPoint,
  size: number,
  side: PinSide,
  gap = 4
): Box {
  return {
    left: side === 'inside' ? anchor.x - size : anchor.x + gap,
    top: anchor.y - gap - size,
    width: size,
    height: size
  }
}

/** Distance from a point to the nearest edge of a box; 0 when inside. */
export function distanceToBox(box: Box, point: ScreenPoint): number {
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
