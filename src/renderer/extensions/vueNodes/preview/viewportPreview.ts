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

function exposedImageNodeAreas(
  frontToBack: readonly PreviewNode[],
  viewport: RectEdges,
  images: ReadonlyMap<NodeId, unknown>
): { id: NodeId; area: number }[] {
  const covers: RectEdges[] = []
  const areas: { id: NodeId; area: number }[] = []
  for (const { id, bounds, collapsed } of frontToBack) {
    const clipped = intersectRects(bounds, viewport)
    if (!clipped) continue
    if (!collapsed && images.has(id)) {
      const area = exposedArea(clipped, covers)
      if (area > 0) areas.push({ id, area })
    }
    covers.push(clipped)
  }
  return areas
}

/** Full-resolution grants: the viewport-dominant node for any image, then the largest visible nodes for the reported image whose size fits the pixel budget. */
export function selectFullResolutionGrants(
  frontToBack: readonly PreviewNode[],
  viewport: RectEdges,
  images: ReadonlyMap<NodeId, { source: string; pixels: number }>
): Map<NodeId, true | string> {
  const dominant = findViewportPreviewNode(frontToBack, viewport)
  const selected = new Map<NodeId, true | string>()
  let total = 0
  if (dominant !== undefined) {
    selected.set(dominant, true)
    total += images.get(dominant)?.pixels ?? 0
  }
  if (!images.size) return selected
  const largestFirst = exposedImageNodeAreas(
    frontToBack,
    viewport,
    images
  ).sort((a, b) => b.area - a.area)
  for (const { id } of largestFirst) {
    const image = images.get(id)
    if (selected.has(id) || !image) continue
    const { source, pixels } = image
    if (!fitsImageBudget(pixels) || total + pixels > MAX_TOTAL_PIXELS) continue
    selected.set(id, source)
    total += pixels
  }
  return selected
}
