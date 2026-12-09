function isPageHidden() {
  return (
    typeof document !== 'undefined' && document.visibilityState === 'hidden'
  )
}

export function createRafBatch(run: () => void) {
  let rafId: number | null = null

  const schedule = () => {
    if (rafId != null) return
    rafId = requestAnimationFrame(() => {
      rafId = null
      run()
    })
  }

  const cancel = () => {
    if (rafId != null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
  }

  const flush = () => {
    if (rafId == null) return
    cancelAnimationFrame(rafId)
    rafId = null
    run()
  }

  const isScheduled = () => rafId != null

  return { schedule, cancel, flush, isScheduled }
}

/**
 * Last-write-wins RAF coalescer. Buffers the latest value and applies it
 * on the next animation frame, coalescing multiple pushes into a single
 * reactive update.
 *
 * Pass a `label` to emit `performance.mark` events in dev mode so the
 * batching benefit is visible in the browser profiler under that name.
 *
 * Browsers do not run animation frames while the page is hidden (background
 * tab, minimized or fully covered window), so a pushed value would wait until
 * the page is shown again. While the page is hidden, values apply right away
 * instead; nothing renders then, so there is nothing to batch for.
 */
export function createRafCoalescer<T>(
  apply: (value: T) => void,
  label?: string
) {
  let hasPending = false
  let pendingValue: T | undefined
  let droppedCount = 0

  const applyPending = () => {
    if (!hasPending) return
    const value = pendingValue as T
    if (import.meta.env.DEV && label) {
      performance.mark(`${label}:apply`, {
        detail: { dropped: droppedCount }
      })
    }
    droppedCount = 0
    hasPending = false
    pendingValue = undefined
    apply(value)
  }

  const batch = createRafBatch(applyPending)

  const push = (value: T) => {
    if (hasPending) droppedCount++
    pendingValue = value
    hasPending = true
    if (isPageHidden()) {
      batch.cancel()
      applyPending()
      return
    }
    batch.schedule()
  }

  const cancel = () => {
    droppedCount = 0
    hasPending = false
    pendingValue = undefined
    batch.cancel()
  }

  /** Applies a pending value now instead of on the next frame. */
  const flush = () => {
    batch.cancel()
    applyPending()
  }

  return { push, cancel, flush, isScheduled: batch.isScheduled }
}
