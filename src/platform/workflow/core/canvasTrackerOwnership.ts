type CanvasTrackerOwnership =
  | { status: 'unbound' }
  | { status: 'bound'; tracker: object }
  | { status: 'invalidated' }

let ownership: CanvasTrackerOwnership = { status: 'unbound' }

export function bindCanvasTracker(tracker: object): void {
  ownership = { status: 'bound', tracker }
}

export function invalidateCanvasTracker(): void {
  ownership = { status: 'invalidated' }
}

export function isCanvasOwner(tracker: object): boolean {
  return ownership.status === 'bound' && ownership.tracker === tracker
}

export function canCaptureCanvas(tracker: object): boolean {
  return (
    ownership.status === 'unbound' ||
    (ownership.status === 'bound' && ownership.tracker === tracker)
  )
}

/** The tracker the canvas is bound to, for diagnostics only. */
export function getCanvasTrackerOwner(): object | undefined {
  return ownership.status === 'bound' ? ownership.tracker : undefined
}

export function isCanvasCaptureBlocked(): boolean {
  return ownership.status === 'invalidated'
}

export function resetCanvasTrackerForTest(): void {
  ownership = { status: 'unbound' }
}
