import { ACCEPTED_AGENT_CONSENT } from '@e2e/fixtures/data/agentConsent'
import { SESSION_REVOKED } from '@e2e/fixtures/data/webSession'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import type { Route } from '@playwright/test'
import { expect } from '@playwright/test'

const SETTLED_STATUS = { delayed: 200, rejected: 401 } as const

/** Settles a held consent read as accepted, revoked (401) or aborted, and asserts the browser finished it. */
export async function settleConsentRead(
  route: Route,
  outcome: 'delayed' | 'rejected' | 'aborted',
) {
  const request = route.request()
  try {
    if (outcome === 'aborted') await route.abort('aborted')
    else if (outcome === 'rejected')
      await route.fulfill({ ...jsonRoute(SESSION_REVOKED), status: 401 })
    else await route.fulfill(jsonRoute(ACCEPTED_AGENT_CONSENT))
  } catch (error) {
    if (!request.failure()) throw error
  }
  const response = await request.response()
  if (outcome === 'aborted') {
    expect(response).toBeNull()
    expect(request.failure()?.errorText).toMatch(/aborted/i)
    return
  }
  expect(response?.status()).toBe(SETTLED_STATUS[outcome])
  expect(await response?.finished()).toBeNull()
}
