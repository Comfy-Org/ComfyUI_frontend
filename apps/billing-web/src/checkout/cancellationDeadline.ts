const CANCELLATION_DEADLINE_MS = 30_000

export async function withinCancellationDeadline<T>(
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T | undefined> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      run(controller.signal),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), CANCELLATION_DEADLINE_MS)
      }),
    ])
  } finally {
    controller.abort()
    clearTimeout(timer)
  }
}
