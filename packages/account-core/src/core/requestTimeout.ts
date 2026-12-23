export interface TimedSignal {
  readonly signal: AbortSignal | undefined
  readonly release: () => void
}

export function timedSignal(
  signal: AbortSignal | undefined,
  timeoutMs: number | undefined,
): TimedSignal {
  if (timeoutMs === undefined) return { signal, release: () => undefined }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort(signal?.reason)
  if (signal?.aborted) onAbort()
  else signal?.addEventListener('abort', onAbort, { once: true })
  return {
    signal: controller.signal,
    release: () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    },
  }
}
