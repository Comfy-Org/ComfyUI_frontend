import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'

type PlacementCanvas = Partial<
  Pick<LGraphCanvas, 'state' | 'finalizeGhostPlacement'>
>

export function commitPendingCanvasPlacement(
  canvas: PlacementCanvas | null | undefined
): boolean {
  const ghostNodeId = canvas?.state?.ghostNodeId
  if (ghostNodeId == null || !canvas?.finalizeGhostPlacement) return false
  canvas.finalizeGhostPlacement(false)
  return true
}
