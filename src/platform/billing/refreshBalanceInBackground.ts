import { reportError } from '@comfyorg/telemetry/reportError'

import { sessionEndedReporting } from '@/platform/billing/composables/sessionEndedReporting'

const REPORT_INTERVAL_MS = 5 * 60_000
let lastReportedAt = Number.NEGATIVE_INFINITY

export function refreshBalanceInBackground(
  fetchBalance: () => Promise<unknown>
): Promise<void> {
  return fetchBalance().then(
    () => undefined,
    (error: unknown) => {
      const now = Date.now()
      if (now - lastReportedAt < REPORT_INTERVAL_MS) return
      lastReportedAt = now
      reportError(error, {
        surface: 'billing',
        errorType: 'error_refreshing_balance',
        level: 'warning',
        ...sessionEndedReporting(error)
      })
    }
  )
}
