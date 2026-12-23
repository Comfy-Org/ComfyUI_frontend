const CLOCK_SKEW_TOLERANCE_MS = 30_000
const MAX_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000

/** Local clock minus the response's `Date`; 0 when absent, within tolerance, or implausible. */
export function clockSkewMs(response: Response, headersAt: number): number {
  const serverNow = Date.parse(response.headers.get('Date') ?? '')
  if (Number.isNaN(serverNow)) return 0
  const skew = headersAt - serverNow
  const magnitude = Math.abs(skew)
  return magnitude > CLOCK_SKEW_TOLERANCE_MS && magnitude <= MAX_CLOCK_SKEW_MS
    ? skew
    : 0
}

/** A moment tracked on both the wall clock and the monotonic clock. */
export interface Deadline {
  readonly wall: number
  readonly monotonic: number
}

/** The deadline `ms` after a wall/monotonic sample taken together. */
export function deadlineAfter(
  ms: number,
  wallNow: number,
  monotonicNow: number = performance.now(),
): Deadline {
  return { wall: wallNow + ms, monotonic: monotonicNow + ms }
}

/** Time left by whichever clock says less, so neither a set wall clock nor a paused monotonic one extends it. */
export function remainingMs(deadline: Deadline, wallNow: number): number {
  return Math.min(
    deadline.wall - wallNow,
    deadline.monotonic - performance.now(),
  )
}

/** The wall clock has moved against the monotonic clock since the deadline was set (a correction or a sleep), so elapsed time is uncertain. */
export function clocksDivergedSince(
  deadline: Deadline,
  wallNow: number,
): boolean {
  const offsetThen = deadline.wall - deadline.monotonic
  const offsetNow = wallNow - performance.now()
  return Math.abs(offsetNow - offsetThen) > CLOCK_SKEW_TOLERANCE_MS
}
