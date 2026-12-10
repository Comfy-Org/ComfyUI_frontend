const CANCELLATION_DEADLINE_MS = 30_000

export async function withinCancellationDeadline<T>(
  run: (active: () => boolean) => Promise<T>
): Promise<T | undefined> {
  let active = true
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      run(() => active),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), CANCELLATION_DEADLINE_MS)
      })
    ])
  } finally {
    active = false
    clearTimeout(timer)
  }
}
