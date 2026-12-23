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

export function createRafCoalescer<T>(
  apply: (value: T) => void,
  label?: string,
) {
  let hasPending = false
  let pendingValue: T | undefined
  let droppedCount = 0

  const applyPending = () => {
    if (!hasPending) return
    const value = pendingValue as T
    if (import.meta.env.DEV && label) {
      performance.mark(`${label}:apply`, {
        detail: { dropped: droppedCount },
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

  return { push, cancel, isScheduled: batch.isScheduled }
}
