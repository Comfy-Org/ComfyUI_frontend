import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'

type PlacementCanvas = Partial<
  Pick<LGraphCanvas, 'state' | 'finalizeGhostPlacement'>
>

export function commitPendingCanvasPlacement(
  canvas: PlacementCanvas | null | undefined,
  event?: Event,
): boolean {
  if (event instanceof MouseEvent && event.button !== 0) return false
  const ghostNodeId = canvas?.state?.ghostNodeId
  if (ghostNodeId == null || !canvas?.finalizeGhostPlacement) return false
  canvas.finalizeGhostPlacement(false)
  return true
}

export function createPanelPlacementCommit(
  getCanvas: () => PlacementCanvas | null | undefined,
): {
  onPointerDown: (event: PointerEvent) => void
  onFocusIn: (event: FocusEvent) => void
} {
  let nonPrimaryPress = false
  return {
    onPointerDown(event) {
      if (event.button !== 0) {
        nonPrimaryPress = true
        setTimeout(() => {
          nonPrimaryPress = false
        }, 0)
        return
      }
      commitPendingCanvasPlacement(getCanvas(), event)
    },
    onFocusIn(event) {
      if (nonPrimaryPress) return
      commitPendingCanvasPlacement(getCanvas(), event)
    },
  }
}
