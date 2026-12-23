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
 *
 * Only a primary-button press commits: on the canvas a right-click cancels
 * the placement, so a right-click in the panel must not place the node.
 */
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

/**
 * Panel handlers for committing a pending placement. A right-click or
 * middle-click on an unfocused control also focuses it; the focusin that
 * follows the non-primary press in the same task must not place the node.
 */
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
