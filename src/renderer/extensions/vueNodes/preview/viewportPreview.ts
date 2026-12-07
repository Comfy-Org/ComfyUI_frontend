import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RectEdges } from '@comfyorg/shared-frontend-utils/geometry'
import {
  intersectRects,
  rectArea,
  subtractRect
} from '@comfyorg/shared-frontend-utils/geometry'

const MIN_VIEWPORT_SHARE = 1 / 3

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
  const minArea = rectArea(viewport) * MIN_VIEWPORT_SHARE
  const covers: RectEdges[] = []
  let soleVisible: NodeId | undefined
  let multipleVisible = false
  let largest: { id: NodeId; area: number } | undefined

  for (const { id, bounds, collapsed } of frontToBack) {
    const clipped = intersectRects(bounds, viewport)
    if (!clipped) continue

    if (collapsed || (multipleVisible && rectArea(clipped) < minArea)) {
      covers.push(clipped)
      continue
    }

    const visible = exposedArea(clipped, covers)
    if (visible === 0) continue
    if (visible >= minArea && visible > (largest?.area ?? 0))
      largest = { id, area: visible }

    multipleVisible = soleVisible !== undefined
    soleVisible ??= id
    covers.push(clipped)
  }

  if (largest) return largest.id
  return multipleVisible ? undefined : soleVisible
}

const MEGAPIXEL = 1024 * 1024
const MAX_IMAGE_PIXELS = 8 * MEGAPIXEL
const MAX_TOTAL_PIXELS = 32 * MEGAPIXEL

/** Whether one image is small enough to show at full resolution without filling the viewport. */
export function fitsImageBudget(pixels: number): boolean {
  return pixels <= MAX_IMAGE_PIXELS
}

function exposedNodeAreas(
  frontToBack: readonly PreviewNode[],
  viewport: RectEdges
): { id: NodeId; area: number }[] {
  const covers: RectEdges[] = []
  const areas: { id: NodeId; area: number }[] = []
  for (const { id, bounds, collapsed } of frontToBack) {
    const clipped = intersectRects(bounds, viewport)
    if (!clipped) continue
    if (!collapsed) {
      const area = exposedArea(clipped, covers)
      if (area > 0) areas.push({ id, area })
    }
    covers.push(clipped)
  }
  return areas
}

/** Nodes whose single image shows at full resolution: the viewport-dominant node, then the largest visible nodes whose known image sizes fit the pixel budget. */
export function selectFullResolutionNodes(
  frontToBack: readonly PreviewNode[],
  viewport: RectEdges,
  imagePixels: ReadonlyMap<NodeId, number>
): Set<NodeId> {
  const dominant = findViewportPreviewNode(frontToBack, viewport)
  const selected = new Set<NodeId>()
  let total = 0
  if (dominant !== undefined) {
    selected.add(dominant)
    total += imagePixels.get(dominant) ?? 0
  }
  const largestFirst = exposedNodeAreas(frontToBack, viewport).sort(
    (a, b) => b.area - a.area
  )
  for (const { id } of largestFirst) {
    const pixels = imagePixels.get(id)
    if (selected.has(id) || pixels === undefined) continue
    if (!fitsImageBudget(pixels) || total + pixels > MAX_TOTAL_PIXELS) continue
    selected.add(id)
    total += pixels
  }
  return selected
}
