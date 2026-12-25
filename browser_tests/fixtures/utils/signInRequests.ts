import type { Page, Request } from '@playwright/test'
import { expect } from '@playwright/test'

/**
 * Resolves once every Cloud request a mocked sign-in starts has finished.
 * Call before submitting the sign-in form.
 */
export async function waitForSignInRequests(page: Page): Promise<void> {
  const pending = new Set<Request>()
  page.on('request', (request) => {
    if (request.url().startsWith('https:')) pending.add(request)
  })
  page.on('requestfinished', (request) => pending.delete(request))
  page.on('requestfailed', (request) => pending.delete(request))

  await page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/billing/balance',
  )
  await expect
    .poll(() => [...pending].map((request) => request.url()), {
      message: 'sign-in requests still in flight',
    })
    .toEqual([])
}
