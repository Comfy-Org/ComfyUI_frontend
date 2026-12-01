import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RectEdges } from '@comfyorg/shared-frontend-utils/geometry'
import {
  intersectRects,
  rectArea,
  subtractRect
} from '@comfyorg/shared-frontend-utils/geometry'

const MAJORITY = 2 / 3

interface PreviewNode {
  id: NodeId
  bounds: RectEdges
  collapsed?: boolean
}

function exposedArea(clipped: RectEdges, covers: readonly RectEdges[]): number {
  let exposed = [clipped]
  for (const cover of covers) {
    exposed = exposed.flatMap((rect) => subtractRect(rect, cover))
    if (!exposed.length) return 0
  }
  return exposed.reduce((sum, rect) => sum + rectArea(rect), 0)
}

export function findViewportPreviewNode(
  frontToBack: readonly PreviewNode[],
  viewport: RectEdges
): NodeId | undefined {
  const majorityArea = rectArea(viewport) * MAJORITY
  const covers: RectEdges[] = []
  let soleVisible: NodeId | undefined
  let multipleVisible = false

  for (const { id, bounds, collapsed } of frontToBack) {
    const clipped = intersectRects(bounds, viewport)
    if (!clipped) continue

    if (collapsed || (multipleVisible && rectArea(clipped) < majorityArea)) {
      covers.push(clipped)
      continue
    }

    const visible = exposedArea(clipped, covers)
    if (visible === 0) continue
    if (visible >= majorityArea) return id

    multipleVisible = soleVisible !== undefined
    soleVisible ??= id
    covers.push(clipped)
  }

  return multipleVisible ? undefined : soleVisible
}
