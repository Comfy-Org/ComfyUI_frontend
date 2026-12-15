interface GhostPlacementHost {
  finalizeGhostPlacement(canceled: boolean): void
}

export function cancelGhostPlacement(canvas: GhostPlacementHost): void {
  canvas.finalizeGhostPlacement(true)
}
