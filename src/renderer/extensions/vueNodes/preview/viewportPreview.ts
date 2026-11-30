import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RectEdges } from '@comfyorg/shared-frontend-utils/geometry'
import type { ComputedRef, InjectionKey } from 'vue'

export const viewportPreviewKey: InjectionKey<ComputedRef<NodeId | undefined>> =
  Symbol('viewportPreview')

const MAJORITY = 2 / 3

interface PreviewNode {
  id: NodeId
  bounds: RectEdges
}

function intersect(a: RectEdges, b: RectEdges): RectEdges | undefined {
  const left = Math.max(a.left, b.left)
  const right = Math.min(a.right, b.right)
  const top = Math.max(a.top, b.top)
  const bottom = Math.min(a.bottom, b.bottom)
  if (left < right && top < bottom) return { left, right, top, bottom }
}

function area({ left, right, top, bottom }: RectEdges): number {
  return (right - left) * (bottom - top)
}

function subtract(rect: RectEdges, cover: RectEdges): RectEdges[] {
  const overlap = intersect(rect, cover)
  if (!overlap) return [rect]

  const { left, right, top, bottom } = overlap
  const remaining: RectEdges[] = []
  if (rect.top < top) remaining.push({ ...rect, bottom: top })
  if (rect.bottom > bottom) remaining.push({ ...rect, top: bottom })
  if (rect.left < left)
    remaining.push({ left: rect.left, right: left, top, bottom })
  if (rect.right > right)
    remaining.push({ left: right, right: rect.right, top, bottom })
  return remaining
}

function exposedArea(clipped: RectEdges, covers: readonly RectEdges[]): number {
  let exposed = [clipped]
  for (const cover of covers) {
    exposed = exposed.flatMap((rect) => subtract(rect, cover))
    if (!exposed.length) return 0
  }
  return exposed.reduce((sum, rect) => sum + area(rect), 0)
}

export function findViewportPreviewNode(
  frontToBack: readonly PreviewNode[],
  viewport: RectEdges
): NodeId | undefined {
  const majorityArea = area(viewport) * MAJORITY
  const covers: RectEdges[] = []
  let soleVisible: NodeId | undefined
  let multipleVisible = false

  for (const { id, bounds } of frontToBack) {
    const clipped = intersect(bounds, viewport)
    if (!clipped) continue

    if (multipleVisible && area(clipped) < majorityArea) {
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
