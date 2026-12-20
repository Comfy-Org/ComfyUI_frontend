export interface OperationHandle {
  live: () => boolean
}

export interface BoundedOperation {
  capture: () => OperationHandle
  abandon: () => void
}

export function createBoundedOperation(): BoundedOperation {
  let generation = 0
  return {
    capture() {
      const captured = generation
      return { live: () => captured === generation }
    },
    abandon() {
      generation += 1
    },
  }
}
