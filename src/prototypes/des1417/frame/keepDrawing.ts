const NO_FRAME_MS = 250

/** Runs frame callbacks also while the browser has paused drawing. */
export function keepDrawing(): void {
  const request = window.requestAnimationFrame.bind(window)
  const cancel = window.cancelAnimationFrame.bind(window)
  const fallbacks = new Map<number, ReturnType<typeof setTimeout>>()

  function forget(id: number) {
    clearTimeout(fallbacks.get(id))
    fallbacks.delete(id)
    cancel(id)
  }

  window.requestAnimationFrame = (callback) => {
    const run = (time: number) => {
      forget(id)
      callback(time)
    }
    const id = request(run)
    fallbacks.set(
      id,
      setTimeout(() => run(performance.now()), NO_FRAME_MS),
    )
    return id
  }
  window.cancelAnimationFrame = forget
}
