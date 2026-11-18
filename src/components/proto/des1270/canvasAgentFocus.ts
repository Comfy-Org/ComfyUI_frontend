import { visibleCanvasViewport } from '@/composables/canvas/visibleCanvasViewport'
import type { LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createBounds } from '@/lib/litegraph/src/litegraph'

/**
 * Moves the view smoothly onto these nodes, the way Fit View does, keeping
 * them clear of the docked agent panel. Returns false when none are left.
 */
export function animateToNodes(
  canvas: Pick<LGraphCanvas, 'animateToBounds' | 'ds'>,
  nodes: readonly LGraphNode[]
): boolean {
  const bounds = createBounds(nodes)
  if (!bounds) return false
  canvas.animateToBounds(bounds, { viewport: visibleCanvasViewport(canvas) })
  return true
}
