import type {
  Bounds,
  Point2D,
  RectEdges
} from '@comfyorg/shared-frontend-utils/geometry'

type Interval = [start: number, end: number]

function overlaps(a: Bounds, b: Bounds): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  )
}

function nearestFreeDistance(blocked: Interval[]): number {
  let distance = 0
  for (const [start, end] of blocked.sort(([a], [b]) => a - b)) {
    if (start >= distance) break
    distance = Math.max(distance, end)
  }
  return distance
}

function nearestFreeOffset(blocked: Interval[]): number {
  const forward = nearestFreeDistance([...blocked])
  const backward = nearestFreeDistance(
    blocked.map(([start, end]) => [-end, -start])
  )
  return forward <= backward ? forward : -backward
}

function blockedOffsets(
  area: Bounds,
  obstacle: Bounds,
  gutter: number
): RectEdges {
  return {
    left: obstacle.x - gutter - (area.x + area.width),
    right: obstacle.x + obstacle.width + gutter - area.x,
    top: obstacle.y - gutter - (area.y + area.height),
    bottom: obstacle.y + obstacle.height + gutter - area.y
  }
}

function nearestFirstThenRightward(a: number, b: number): number {
  return Math.abs(a) - Math.abs(b) || b - a
}

/**
 * The shortest translation that puts every area at least `gutter` away from
 * every obstacle. Zero when no area overlaps an obstacle.
 */
export function nearestClearOffset(
  areas: readonly Bounds[],
  obstacles: readonly Bounds[],
  gutter: number
): Point2D {
  const isOverlapped = (area: Bounds) =>
    obstacles.some((obstacle) => overlaps(area, obstacle))
  if (!areas.some(isOverlapped)) return { x: 0, y: 0 }

  const blocked = areas.flatMap((area) =>
    obstacles.map((obstacle) => blockedOffsets(area, obstacle, gutter))
  )
  const columns = [
    ...new Set([0, ...blocked.flatMap(({ left, right }) => [left, right])])
  ].sort(nearestFirstThenRightward)

  let nearest = { x: 0, y: 0, distance: Infinity }
  for (const x of columns) {
    if (Math.abs(x) >= nearest.distance) break
    const y = nearestFreeOffset(
      blocked
        .filter(({ left, right }) => left < x && x < right)
        .map(({ top, bottom }) => [top, bottom])
    )
    const distance = Math.hypot(x, y)
    if (distance < nearest.distance) nearest = { x, y, distance }
  }
  return { x: nearest.x, y: nearest.y }
}
