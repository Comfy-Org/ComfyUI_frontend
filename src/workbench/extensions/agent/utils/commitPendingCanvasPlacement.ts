import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'

type PlacementCanvas = Partial<
  Pick<LGraphCanvas, 'state' | 'finalizeGhostPlacement'>
>

/**
 * A node added from the canvas search follows the cursor until the canvas is
 * clicked, and its change transaction stays open until then, so the
 * workflow's recorded state does not include it yet. Moving focus into the
 * agent panel bypasses that click; commit the placement first so a later
 * canvas reset cannot silently drop the node.
 */
export function commitPendingCanvasPlacement(
  canvas: PlacementCanvas | null | undefined
): boolean {
  const ghostNodeId = canvas?.state?.ghostNodeId
  if (ghostNodeId == null || !canvas?.finalizeGhostPlacement) return false
  canvas.finalizeGhostPlacement(false)
  return true
}
