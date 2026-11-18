import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'

import { visibleCanvasViewport } from '@/composables/canvas/visibleCanvasViewport'
import type { LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createBounds } from '@/lib/litegraph/src/litegraph'

/** How much of the view Fit View's framing fills; `animateToBounds`' default. */
export const FIT_VIEW_ZOOM = 0.75

const MIN_FRAMED_SIZE = 300

/**
 * The `zoom` option for `animateToBounds` that frames `bounds` like Fit View
 * but never past `maxScale`. Already zoomed in past it, the view only pans,
 * unless the nodes wouldn't fit at the current zoom.
 */
export function jumpZoom(
  bounds: ReadOnlyRect,
  viewport: ReadOnlyRect,
  currentScale: number,
  maxScale: number | null
): number {
  if (maxScale === null) return FIT_VIEW_ZOOM
  const fill = Math.min(
    viewport[2] / Math.max(bounds[2], MIN_FRAMED_SIZE),
    viewport[3] / Math.max(bounds[3], MIN_FRAMED_SIZE)
  )
  if (currentScale > maxScale)
    return FIT_VIEW_ZOOM * fill >= currentScale ? 0 : FIT_VIEW_ZOOM
  return Math.min(FIT_VIEW_ZOOM, maxScale / fill)
}

/**
 * Moves the view smoothly onto these nodes, the way Fit View does, keeping
 * them clear of the docked agent panel and below `maxScale` when given.
 * Returns false when none are left.
 */
export function animateToNodes(
  canvas: Pick<LGraphCanvas, 'animateToBounds' | 'ds'>,
  nodes: readonly LGraphNode[],
  { maxScale = null }: { maxScale?: number | null } = {}
): boolean {
  const bounds = createBounds(nodes)
  if (!bounds) return false
  const viewport = visibleCanvasViewport(canvas)
  canvas.animateToBounds(bounds, {
    viewport,
    zoom: jumpZoom(bounds, viewport, canvas.ds.scale, maxScale)
  })
  return true
}
