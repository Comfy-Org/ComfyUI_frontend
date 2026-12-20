// oxlint-disable-next-line no-restricted-imports
import { datadogRum } from '@datadog/browser-rum'

import { safeLocalStorage } from '@/base/storage/safeStorage'

const REFRESH_COUNT_KEY = 'Comfy.ManualRefreshCount'

function nextRefreshCount(sessionId: string): number {
  const [storedSessionId, storedCount] = (
    safeLocalStorage.getItem(REFRESH_COUNT_KEY) ?? ''
  ).split(':')
  const count = storedSessionId === sessionId ? Number(storedCount) + 1 : 1
  safeLocalStorage.setItem(REFRESH_COUNT_KEY, `${sessionId}:${count}`)
  return count
}

export function trackUserManualRefresh(): void {
  const [navigationEntry] = performance.getEntriesByType(
    'navigation',
  ) as PerformanceNavigationTiming[]
  if (navigationEntry.type !== 'reload') return

  const sessionId = datadogRum.getInternalContext()?.session_id
  if (!sessionId) return

  datadogRum.addAction('user_manual_refresh', {
    refresh_count: nextRefreshCount(sessionId),
  })
}
