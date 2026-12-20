import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { ErrorResponse } from '@comfyorg/ingest-types'

import type { RemoteConfig } from '@/platform/remoteConfig/types'
import type {
  BillingPlansResponse,
  BillingStatusResponse,
} from '@comfyorg/billing-core'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { createWorkspaceBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import { createPlan } from '@e2e/fixtures/data/billingPlans'
import { bootCloud, mockCloudBoot } from '@e2e/fixtures/utils/cloudBootMocks'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { keepPricingTableInApp } from '@e2e/fixtures/utils/platformPlans'
import { workspace } from '@e2e/fixtures/utils/workspaceMocks'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

const CUSTOM_DOMAIN_PORTAL =
  'https://checkout.comfy.org/p/session?secret=e2e_portal_session'
const LOOK_ALIKE_PORTAL = 'https://checkout.comfy.org.evil.test/p/session'

const PAYMENT_REQUIRED = {
  code: 'SUBSCRIPTION_PAYMENT_REQUIRED',
  message: 'Update your payment method before changing plans',
} satisfies ErrorResponse

const PERSONAL = workspace('personal', 'owner')

const SUPPRESS_NEW_USER_TEMPLATE_BROWSER_OVERLAY = {
  'Comfy.TutorialCompleted': true,
}

const ACTIVE_PRO_STATUS: BillingStatusResponse = {
  is_active: true,
  has_funds: true,
  subscription_status: 'active',
  subscription_tier: 'PRO',
  subscription_duration: 'MONTHLY',
  plan_slug: 'pro-monthly',
  billing_status: 'paid',
  renewal_date: '2099-02-20T12:00:00Z',
  max_seats: 1,
  occupied_seats: 1,
  ended_at: null,
  team_credit_stop: null,
  scheduled_change: null,
  next_charge: null,
}

const STANDARD_YEARLY_PLAN = createPlan({
  slug: 'standard-yearly',
  tier: 'STANDARD',
  duration: 'ANNUAL',
  priceCents: 16_000,
  monthlyCredits: 4_200,
})

async function recordPortalOpens(page: Page) {
  await page.addInitScript(() => {
    const opened: string[] = []
    Object.defineProperty(window, '__portalOpens', { get: () => opened })
    const truthyHandleSoTheOpenDoesNotReadAsPopupBlocked = window
    window.open = (url?: string | URL) => {
      if (url) opened.push(String(url))
      return truthyHandleSoTheOpenDoesNotReadAsPopupBlocked
    }
  })
  return () =>
    page.evaluate(() => [
      ...(window as unknown as { __portalOpens: string[] }).__portalOpens,
    ])
}

async function setupRefusedPlanChange(page: Page, portalUrl: string) {
  const portalOpens = await recordPortalOpens(page)
  await mockCloudBoot(page, {
    features: { billing_control_enabled: true } satisfies RemoteConfig,
    settings: SUPPRESS_NEW_USER_TEMPLATE_BROWSER_OVERLAY,
  })
  await page.route('**/api/billing/status', (r) =>
    r.fulfill(jsonRoute(ACTIVE_PRO_STATUS)),
  )
  await page.route('**/api/billing/balance', (r) =>
    r.fulfill(jsonRoute({ amount_micros: 6000, currency: 'usd' })),
  )
  await page.route('**/api/billing/capabilities', (r) => {
    if (r.request().method() !== 'GET') return r.fallback()
    return r.fulfill(jsonRoute(createWorkspaceBillingCapabilities(PERSONAL)))
  })
  await page.route('**/api/billing/plans', (r) =>
    r.fulfill(
      jsonRoute({
        plans: [STANDARD_YEARLY_PLAN],
      } satisfies BillingPlansResponse),
    ),
  )
  await page.route('**/api/billing/preview-subscribe', (r) =>
    r.fulfill({ ...jsonRoute(PAYMENT_REQUIRED), status: 402 }),
  )
  await page.route('**/api/billing/payment-portal', (r) =>
    r.fulfill(jsonRoute({ url: portalUrl })),
  )
  await bootCloud(page)
  return portalOpens
}

async function changeToStandardYearly(page: Page) {
  await page.goto(`${APP_URL}/?pricing=1`)
  await page.waitForFunction(() => !!window.app?.extensionManager, null, {
    timeout: 45_000,
  })
  await expect(
    page.getByRole('heading', { name: 'Choose a Plan' }),
  ).toBeVisible({ timeout: 45_000 })
  await page.getByRole('button', { name: /Standard Yearly/ }).click()
}

test.describe('Billing portal origin (#19892)', { tag: '@cloud' }, () => {
  test.beforeEach(({ page }) => keepPricingTableInApp(page))

  test('opens the custom-domain portal session the server mints', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const portalOpens = await setupRefusedPlanChange(page, CUSTOM_DOMAIN_PORTAL)

    await changeToStandardYearly(page)

    await expect.poll(() => portalOpens()).toEqual([CUSTOM_DOMAIN_PORTAL])
  })

  test('opens nothing and reports the refusal for a look-alike portal host', async ({
    page,
    toast,
  }) => {
    test.setTimeout(60_000)
    const portalOpens = await setupRefusedPlanChange(page, LOOK_ALIKE_PORTAL)

    await changeToStandardYearly(page)

    await expect(
      toast.withText(PAYMENT_REQUIRED.message),
      "the customer still gets the server's own guidance",
    ).toBeVisible()
    expect(
      await portalOpens(),
      'the look-alike host never reaches a tab',
    ).toEqual([])
  })
})
