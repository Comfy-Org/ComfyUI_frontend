import type {
  BillingBalanceResponse,
  CreateTopupCheckoutResponse,
  TopupQuoteResponse,
} from '@comfyorg/ingest-types'
import { cloudAppFixture as test } from '@e2e/fixtures/cloudAppFixture'
import { TopUpCreditsDialog } from '@e2e/fixtures/components/TopUpCreditsDialog'
import { createBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import { billingClient } from '@e2e/fixtures/utils/billingClient'
import { APP_URL, setupCloudApp } from '@e2e/fixtures/utils/cloudAppSetup'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { recordOpenedUrl } from '@e2e/fixtures/utils/recordOpenedUrl'
import { workspace } from '@e2e/fixtures/utils/workspaceMocks'
import { expect } from '@playwright/test'
import type { Page, Request, Route } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'

const BOOT_FEATURES = {
  billing_control_enabled: true,
} satisfies RemoteConfig

const CHECKOUT_URL = 'https://checkout.stripe.com/c/pay/cs_test_fe2475'

const OPENING_BALANCE = {
  amount_micros: 10_000_000,
  currency: 'usd',
} satisfies BillingBalanceResponse

const TOPPED_UP_BALANCE = {
  amount_micros: 60_000_000,
  currency: 'usd',
} satisfies BillingBalanceResponse

interface CheckoutRoutes {
  readonly checkoutRequests: Request[]
  readonly purchaseRequests: Request[]
  respondNotFound: () => void
  creditBalance: () => void
}

async function setupCheckout(page: Page): Promise<CheckoutRoutes> {
  const ws = workspace('personal', 'owner')
  const checkoutRequests: Request[] = []
  const purchaseRequests: Request[] = []
  let notFound = false
  let served: BillingBalanceResponse = OPENING_BALANCE

  await setupCloudApp(page, {
    workspace: ws,
    features: BOOT_FEATURES,
    billingCapabilities: createBillingCapabilities(ws.id),
  })
  await page.route('**/api/settings', (route) =>
    route.fulfill(jsonRoute({ 'Comfy.TutorialCompleted': true })),
  )
  await page.route('**/api/billing/balance', (route) =>
    route.fulfill(jsonRoute(served)),
  )
  await page.route('**/api/billing/topup/quote', (route) =>
    route.fulfill(
      jsonRoute({
        amount_cents: 5_000,
        credits: 10_550,
        expires_at: '2099-01-01T00:00:00Z',
      } satisfies TopupQuoteResponse),
    ),
  )
  await page.route('**/api/billing/topup/checkout', async (route) => {
    checkoutRequests.push(route.request())
    if (notFound) {
      await route.fulfill({ status: 404, body: '' })
      return
    }
    await route.fulfill(
      jsonRoute({
        checkout_url: CHECKOUT_URL,
      } satisfies CreateTopupCheckoutResponse),
    )
  })
  await page.route('**/api/billing/topup', (route) => {
    purchaseRequests.push(route.request())
    return route.fulfill({ status: 500 })
  })

  return {
    checkoutRequests,
    purchaseRequests,
    respondNotFound: () => {
      notFound = true
    },
    creditBalance: () => {
      served = TOPPED_UP_BALANCE
    },
  }
}

function idempotencyKey(request: Request): string | undefined {
  return request.headers()['idempotency-key']
}

async function openTopUpAndContinue(page: Page) {
  const dialog = new TopUpCreditsDialog(page)
  await page.goto(`${APP_URL}/?topup=1`)
  await expect(dialog.heading).toBeVisible({ timeout: 45_000 })
  await dialog.continueButton.click()
  return dialog
}

async function expectHandOffThenLanding(
  page: Page,
  routes: CheckoutRoutes,
  dialog: TopUpCreditsDialog,
) {
  await expect(dialog.openedHeading).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute(
    'data-opened-url',
    CHECKOUT_URL,
  )
  routes.creditBalance()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(dialog.root).toBeHidden()
  expect(routes.purchaseRequests).toHaveLength(0)
}

async function holdQuotes(page: Page) {
  const held: Route[] = []
  await page.route('**/api/billing/topup/quote', (route) => {
    held.push(route)
  })
  return held
}

async function openWithHeldQuote(page: Page) {
  const routes = await setupCheckout(page)
  await recordOpenedUrl(page)
  const quotes = await holdQuotes(page)
  const dialog = new TopUpCreditsDialog(page)
  await dialog.openFromTopupLink()
  await expect.poll(() => quotes.length).toBe(1)
  return { routes, quotes, dialog }
}

test.describe('Top-up checkout rail (FE-2475)', { tag: '@cloud' }, () => {
  test('holds Continue until the quote arrives, then opens checkout', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const { routes, quotes, dialog } = await openWithHeldQuote(page)

    await expect(dialog.continueButton).toBeDisabled()
    await dialog.amountInput.press('Enter')
    expect(routes.checkoutRequests).toHaveLength(0)

    await quotes[0].fulfill(
      jsonRoute({
        amount_cents: 5_000,
        credits: 10_550,
        expires_at: '2099-01-01T00:00:00Z',
      } satisfies TopupQuoteResponse),
    )
    await expect(dialog.summary).toContainText('10,550 credits')
    await dialog.continueButton.focus()
    await page.keyboard.press('Enter')

    await expectHandOffThenLanding(page, routes, dialog)
    expect(routes.checkoutRequests).toHaveLength(1)
  })

  test('still opens checkout after the quote fails', async ({ page }) => {
    test.setTimeout(60_000)
    const { routes, quotes, dialog } = await openWithHeldQuote(page)
    await expect(dialog.continueButton).toBeDisabled()

    await quotes[0].fulfill({ status: 500, body: '' })
    await expect(dialog.summary).toContainText('— credits')
    await dialog.continueButton.click()

    await expectHandOffThenLanding(page, routes, dialog)
    expect(routes.checkoutRequests).toHaveLength(1)
  })

  test('issues through the SDK transport while the rail is on', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    await recordOpenedUrl(page)
    const routes = await setupCheckout(page)

    const dialog = await openTopUpAndContinue(page)

    await expect.poll(() => routes.checkoutRequests.length).toBe(1)
    const [issued] = routes.checkoutRequests
    expect(issued.method()).toBe('POST')
    expect(billingClient(issued)).toBe('sdk')
    expect(idempotencyKey(issued)).toBeTruthy()
    expect(issued.postDataJSON()).toMatchObject({
      amount_cents: 5_000,
      idempotency_key: idempotencyKey(issued),
    })
    await expectHandOffThenLanding(page, routes, dialog)
  })

  test('surfaces a closed backend gate as a checkout that did not open, with no legacy retry', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const routes = await setupCheckout(page)
    routes.respondNotFound()

    const dialog = await openTopUpAndContinue(page)

    await expect(dialog.notice).toHaveAttribute(
      'data-notice',
      'checkout_failed',
    )
    expect(routes.checkoutRequests.map(billingClient)).toEqual(['sdk'])
    expect(routes.purchaseRequests).toHaveLength(0)
  })
})
