import { reportError } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { refreshBalanceInBackground } from '@/platform/billing/refreshBalanceInBackground'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

const FIVE_MINUTES_MS = 5 * 60_000

function fail() {
  return Promise.reject(new Error('Balance temporarily unavailable'))
}

function succeed() {
  return Promise.resolve()
}

describe('refreshBalanceInBackground', () => {
  let testStart = Date.now()

  beforeEach(() => {
    testStart += 2 * FIVE_MINUTES_MS
    vi.setSystemTime(testStart)
  })

  it('reports nothing when the read succeeds', async () => {
    await refreshBalanceInBackground(succeed)

    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports a failed read as a billing warning', async () => {
    const failure = new Error('Balance temporarily unavailable')

    await refreshBalanceInBackground(() => Promise.reject(failure))

    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      surface: 'billing',
      errorType: 'error_refreshing_balance',
      level: 'warning',
    })
  })

  it('keeps a read cut off by an ended session in Datadog only', async () => {
    const lapse = new WorkspaceApiError(
      'NOT_AUTHENTICATED',
      401,
      'NOT_AUTHENTICATED',
    )

    await refreshBalanceInBackground(() => Promise.reject(lapse))

    expect(reportError).toHaveBeenCalledExactlyOnceWith(lapse, {
      surface: 'billing',
      errorType: 'error_refreshing_balance',
      level: 'warning',
      sentryMode: 'never',
    })
  })

  it('keeps a read that got no answer in Datadog only', async () => {
    const dropped = new WorkspaceApiError('Failed to fetch')

    await refreshBalanceInBackground(() => Promise.reject(dropped))

    expect(reportError).toHaveBeenCalledExactlyOnceWith(dropped, {
      surface: 'billing',
      errorType: 'error_refreshing_balance',
      level: 'warning',
      sentryMode: 'never',
    })
  })

  it('reports at most one failure every five minutes, whatever succeeds in between', async () => {
    await Promise.all([
      refreshBalanceInBackground(fail),
      refreshBalanceInBackground(fail),
    ])
    await refreshBalanceInBackground(succeed)
    await refreshBalanceInBackground(fail)
    expect(reportError).toHaveBeenCalledOnce()

    vi.setSystemTime(Date.now() + FIVE_MINUTES_MS)
    await refreshBalanceInBackground(fail)

    expect(reportError).toHaveBeenCalledTimes(2)
  })
})
