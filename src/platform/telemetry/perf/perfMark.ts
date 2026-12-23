import { addBreadcrumb } from '@sentry/vue'

export interface PerfSpan {
  startMs: number
  stop(): number
}

const NOOP_PERF_SPAN: PerfSpan = {
  startMs: 0,
  stop: () => 0,
}

export function perfMark(name: string): PerfSpan {
  const startName = `${name}:start`
  const endName = `${name}:end`

  try {
    performance.mark(startName)
    const startMs = performance.now()
    let durationMs: number | undefined

    return {
      startMs,
      stop(): number {
        if (durationMs !== undefined) return durationMs
        try {
          performance.mark(endName)
          durationMs = _measure(name, startName, endName, startMs)
          _emitToSentry(name, durationMs)
          return durationMs
        } catch {
          durationMs = 0
          return 0
        }
      },
    }
  } catch {
    return NOOP_PERF_SPAN
  }
}

export function perfPoint(name: string): void {
  try {
    performance.mark(name)
    _emitToSentry(name, 0)
  } catch {
    return
  }
}

export function perfMeasureSinceOrigin(name: string): number {
  const durationMs = performance.now()
  try {
    performance.measure(name, { start: 0, end: durationMs })
  } catch {
    return durationMs
  }
  _emitToSentry(name, durationMs)
  return durationMs
}

function _measure(
  name: string,
  startName: string,
  endName: string,
  fallbackStart: number,
): number {
  try {
    return performance.measure(name, startName, endName).duration
  } catch {
    return performance.now() - fallbackStart
  }
}

function _emitToSentry(name: string, durationMs: number): void {
  try {
    addBreadcrumb({
      category: 'perf',
      message: name,
      level: 'info',
      data: { duration_ms: durationMs },
    })
  } catch {
    return
  }
}
