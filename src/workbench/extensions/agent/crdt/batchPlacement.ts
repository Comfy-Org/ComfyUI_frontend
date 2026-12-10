import { nearestClearOffset } from '@comfyorg/graph-model/arrange/clearArea'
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

function edgesToBounds({ left, top, right, bottom }: RectEdges): PlacementRect {
  return { x: left, y: top, width: right - left, height: bottom - top }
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

/**
 * Per-node translations that pull apart nodes of one batch which land on each
 * other. The Agent plans a batch from nominal sizes, so a node that measures
 * taller than planned, such as a Partner node with many widgets, can cover the
 * next one down. Nodes are visited in order and only a node that overlaps
 * existing content or an earlier batch node moves, to the nearest clear spot;
 * everything else keeps its planned position.
 */
export function separateBatch(
  existing: readonly PlacementRect[],
  incoming: readonly PlacementRect[]
): PlacementOffset[] {
  const obstacles = [...existing]
  return incoming.map((rect) => {
    const { x, y } = nearestClearOffset([rect], obstacles, PLACEMENT_GUTTER_PX)
    obstacles.push({ ...rect, x: rect.x + x, y: rect.y + y })
    return { dx: x, dy: y }
  })
}

/** Returns a batch translation, or null when its coordinates stay unchanged. */
export function placementOffset(input: PlacementInput): PlacementOffset | null {
  if (input.existing.length === 0 || input.incoming.length === 0) return null
  const anchor = hull(input.existing)
  const batch = hull(input.incoming)
  if (input.moveCollisions && collides(input.existing, input.incoming)) {
    const { x, y } = nearestClearOffset(
      input.connectedBatch ? input.incoming : [edgesToBounds(batch)],
      input.existing,
      PLACEMENT_GUTTER_PX
    )
    return { dx: x, dy: y }
  }
  const inflated = {
    left: anchor.left - DISCONNECTED_GAP_PX,
    top: anchor.top - DISCONNECTED_GAP_PX,
    right: anchor.right + DISCONNECTED_GAP_PX,
    bottom: anchor.bottom + DISCONNECTED_GAP_PX
  }
  if (intersects(inflated, batch)) return null
  if (input.viewport && intersects(boundsToEdges(input.viewport), batch))
    return null
  return {
    dx: anchor.right + PLACEMENT_GUTTER_PX - batch.left,
    dy: anchor.top - batch.top
  }
}
