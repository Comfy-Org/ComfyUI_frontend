const SLICE_MS = 6
const IDLE_TIMEOUT_MS = 50

export interface IdleSlices {
  /** Asks for a slice of idle time; does nothing if one is already pending. */
  request(): void
  cancel(): void
}

/**
 * Runs background work in short slices of idle time, so drawing caches can be
 * filled without holding up a frame.
 * @param work Does work until `until` (a `performance.now()` time) and
 * returns whether any is left.
 * @param ready Whether work may run now; when it may not, the slice is
 * requested again later.
 */
export function idleSlices(
  work: (until: number) => boolean,
  ready: () => boolean = () => true
): IdleSlices {
  let pending: (() => void) | undefined

  const run = (deadline?: IdleDeadline) => {
    pending = undefined
    if (!ready()) {
      request()
      return
    }
    const budget = Math.min(SLICE_MS, deadline?.timeRemaining() ?? SLICE_MS)
    if (work(performance.now() + Math.max(1, budget))) request()
  }

  function request() {
    if (pending) return
    if (typeof requestIdleCallback === 'function') {
      const handle = requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS })
      pending = () => cancelIdleCallback(handle)
    } else {
      const handle = setTimeout(run, 0)
      pending = () => clearTimeout(handle)
    }
  }

  return {
    request,
    cancel() {
      pending?.()
      pending = undefined
    }
  }
}
