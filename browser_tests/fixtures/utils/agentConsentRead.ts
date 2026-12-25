import { ACCEPTED_AGENT_CONSENT } from '@e2e/fixtures/data/agentConsent'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import type { Route } from '@playwright/test'
import { expect } from '@playwright/test'

/**
 * Release a held consent read either as a late "accepted" response or as an
 * aborted request, then assert the browser actually finished that request so
 * the caller's next assertion observes the app after the read has settled.
 */
export async function settleConsentRead(
  route: Route,
  outcome: 'delayed' | 'aborted',
) {
  const request = route.request()
  try {
    if (outcome === 'aborted') await route.abort('aborted')
    else await route.fulfill(jsonRoute(ACCEPTED_AGENT_CONSENT))
  } catch (error) {
    if (!request.failure()) throw error
  }
  const response = await request.response()
  if (response) {
    expect(response.status()).toBe(200)
    expect(await response.finished()).toBeNull()
  } else {
    expect(request.failure()?.errorText).toMatch(/aborted/i)
  }
}
