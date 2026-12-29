import { shallowRef } from 'vue'

type CanvasTrackerOwnership =
  | { status: 'unbound' }
  | { status: 'bound'; tracker: object }
  | { status: 'invalidated' }

const ownership = shallowRef<CanvasTrackerOwnership>({ status: 'unbound' })

export function bindCanvasTracker(tracker: object): void {
  ownership.value = { status: 'bound', tracker }
}

export function invalidateCanvasTracker(): void {
  ownership.value = { status: 'invalidated' }
}

export function isCanvasOwner(tracker: object): boolean {
  return (
    ownership.value.status === 'bound' && ownership.value.tracker === tracker
  )
}

export function canCaptureCanvas(tracker: object): boolean {
  return (
    ownership.value.status === 'unbound' ||
    (ownership.value.status === 'bound' && ownership.value.tracker === tracker)
  )
}

export function isCanvasCaptureBlocked(): boolean {
  return ownership.value.status === 'invalidated'
}

export function resetCanvasTrackerForTest(): void {
  ownership.value = { status: 'unbound' }
}
