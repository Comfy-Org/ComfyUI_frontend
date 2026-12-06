import type {
  Bounds as PlacementRect,
  RectEdges
} from '@comfyorg/shared-frontend-utils/geometry'
import { boundsToEdges } from '@comfyorg/shared-frontend-utils/geometry'

interface PlacementOffset {
  dx: number
  dy: number
}

interface PlacementInput {
  existing: readonly PlacementRect[]
  viewport: PlacementRect | null
  incoming: readonly PlacementRect[]
  moveCollisions?: boolean
  connectedBatch?: boolean
}

export const DISCONNECTED_GAP_PX = 600
export const PLACEMENT_GUTTER_PX = 80

function hull(rects: readonly PlacementRect[]): RectEdges {
  return rects.map(boundsToEdges).reduce((a, b) => ({
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom)
  }))
}

function intersects(a: RectEdges, b: RectEdges): boolean {
  return (
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  )
}

function collides(
  existing: readonly PlacementRect[],
  incoming: readonly PlacementRect[]
): boolean {
  const existingBounds = existing.map(boundsToEdges)
  return incoming.some((rect) => {
    const bounds = boundsToEdges(rect)
    return existingBounds.some((other) => intersects(bounds, other))
  })
}

type TranslationInterval = [start: number, end: number]

function nearestFreeDistance(intervals: TranslationInterval[]): number {
  intervals.sort(([a], [b]) => a - b)
  let distance = 0
  for (const [start, end] of intervals) {
    if (start >= distance) break
    distance = Math.max(distance, end)
  }
  return distance
}

function nearestCollisionOffset(
  existing: readonly PlacementRect[],
  incoming: readonly PlacementRect[]
): PlacementOffset {
  const horizontal: TranslationInterval[] = []
  const vertical: TranslationInterval[] = []
  const obstacles = existing.map(boundsToEdges)
  const gutter = PLACEMENT_GUTTER_PX
  for (const rect of incoming.map(boundsToEdges)) {
    for (const obstacle of obstacles) {
      if (rect.top < obstacle.bottom && obstacle.top < rect.bottom)
        horizontal.push([
          obstacle.left - rect.right - gutter,
          obstacle.right - rect.left + gutter
        ])
      if (rect.left < obstacle.right && obstacle.left < rect.right)
        vertical.push([
          obstacle.top - rect.bottom - gutter,
          obstacle.bottom - rect.top + gutter
        ])
    }
  }
  const right = nearestFreeDistance(horizontal)
  const left = nearestFreeDistance(
    horizontal.map(([start, end]) => [-end, -start])
  )
  const down = nearestFreeDistance(vertical)
  const up = nearestFreeDistance(vertical.map(([start, end]) => [-end, -start]))
  const distance = Math.min(right, left, down, up)
  if (distance === right) return { dx: right, dy: 0 }
  if (distance === left) return { dx: -left, dy: 0 }
  if (distance === down) return { dx: 0, dy: down }
  return { dx: 0, dy: -up }
}

/** Returns a batch translation, or null when its coordinates stay unchanged. */
export function placementOffset(input: PlacementInput): PlacementOffset | null {
  if (input.existing.length === 0 || input.incoming.length === 0) return null
  const anchor = hull(input.existing)
  const batch = hull(input.incoming)
  const offset = {
    dx: anchor.right + PLACEMENT_GUTTER_PX - batch.left,
    dy: anchor.top - batch.top
  }
  if (input.moveCollisions && collides(input.existing, input.incoming))
    return input.connectedBatch
      ? nearestCollisionOffset(input.existing, input.incoming)
      : offset
  const inflated = {
    left: anchor.left - DISCONNECTED_GAP_PX,
    top: anchor.top - DISCONNECTED_GAP_PX,
    right: anchor.right + DISCONNECTED_GAP_PX,
    bottom: anchor.bottom + DISCONNECTED_GAP_PX
  }
  if (intersects(inflated, batch)) return null
  if (input.viewport && intersects(boundsToEdges(input.viewport), batch))
    return null
  return offset
}
