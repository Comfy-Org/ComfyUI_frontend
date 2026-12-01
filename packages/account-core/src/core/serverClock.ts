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
