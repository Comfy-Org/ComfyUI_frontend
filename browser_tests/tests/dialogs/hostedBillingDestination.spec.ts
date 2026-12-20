import { expect } from '@playwright/test'
import type { Page, Request } from '@playwright/test'

import { isContractIdentifier } from '@comfyorg/billing-contract'

import type { RemoteConfig } from '@/platform/remoteConfig/types'
import type {
  BillingPlansResponse,
  BillingStatusResponse,
  PreviewSubscribeResponse,
} from '@comfyorg/billing-core'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { createWorkspaceBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import { createPlan } from '@e2e/fixtures/data/billingPlans'
import { mockSystemStats } from '@e2e/fixtures/data/systemStats'
import { CloudAuthHelper } from '@e2e/fixtures/helpers/CloudAuthHelper'
import { FeatureFlagHelper } from '@e2e/fixtures/helpers/FeatureFlagHelper'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { keepPricingTableInApp } from '@e2e/fixtures/utils/platformPlans'
import { mockWebSessionServer } from '@e2e/fixtures/utils/webSessionMocks'
import {
  mockWorkspaceList,
  mockWorkspaceTokenMint,
  workspace,
} from '@e2e/fixtures/utils/workspaceMocks'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

const BILLING_WEB_ORIGIN = 'https://billing-web.example'
const PROVIDER_PORTAL_URL = 'https://billing.example/portal'

const ACTIVE_BILLING_STATUS: BillingStatusResponse = {
  is_active: true,
  max_seats: 1,
  occupied_seats: 1,
  ended_at: null,
  team_credit_stop: null,
  scheduled_change: null,
  next_charge: null,
  subscription_tier: 'PRO',
  subscription_duration: 'MONTHLY',
  plan_slug: 'pro-monthly',
  billing_status: 'paid',
  renewal_date: '2099-02-20T12:00:00Z',
  has_funds: true,
}

const STANDARD_YEARLY_PLAN = createPlan({
  slug: 'standard-yearly',
  tier: 'STANDARD',
  duration: 'ANNUAL',
  priceCents: 16_000,
  monthlyCredits: 4_200,
})

const NEW_STANDARD_SUBSCRIPTION: PreviewSubscribeResponse = {
  allowed: true,
  transition_type: 'new_subscription',
  effective_at: '2026-07-21T00:00:00Z',
  is_immediate: true,
  cost_today_cents: 16_000,
  cost_next_period_cents: 16_000,
  credits_today_cents: STANDARD_YEARLY_PLAN.credits_cents,
  credits_next_period_cents: STANDARD_YEARLY_PLAN.credits_cents,
  new_plan: STANDARD_YEARLY_PLAN,
}

interface CloudBootRequests {
  portalRequests: Request[]
  statusRequests: Request[]
}

async function mockCloudBoot(page: Page): Promise<CloudBootRequests> {
  const portalRequests: Request[] = []
  const statusRequests: Request[] = []

  await page.route('**/api/features', (r) =>
    r.fulfill(
      jsonRoute({ billing_control_enabled: true } satisfies RemoteConfig),
    ),
  )
  await page.route('**/api/system_stats', (r) =>
    r.fulfill(jsonRoute(mockSystemStats)),
  )
  await page.route('**/api/users', (r) =>
    r.fulfill(
      jsonRoute({
        storage: 'server',
        migrated: true,
        users: { 'test-user-e2e': 'E2E Test User' },
      }),
    ),
  )
  await page.route('**/api/settings', (r) =>
    r.fulfill(jsonRoute({ 'Comfy.TutorialCompleted': true })),
  )
  await page.route('**/api/userdata**', (r) => r.fulfill(jsonRoute([])))
  await page.route('**/api/extensions', (r) => r.fulfill(jsonRoute([])))
  await page.route('**/api/object_info', (r) => r.fulfill(jsonRoute({})))
  await page.route('**/api/global_subgraphs', (r) => r.fulfill(jsonRoute({})))
  await page.route('**/api/i18n', (r) => r.fulfill(jsonRoute({})))
  await mockWebSessionServer(page)
  await page.route('**/releases**', (r) => r.fulfill(jsonRoute([])))
  await mockWorkspaceTokenMint(page, workspace('personal', 'owner'))
  await mockWorkspaceList(page, [workspace('personal', 'owner')])

  await page.route('**/api/billing/status', (r) => {
    statusRequests.push(r.request())
    return r.fulfill(jsonRoute(ACTIVE_BILLING_STATUS))
  })
  await page.route('**/api/billing/balance', (r) =>
    r.fulfill(jsonRoute({ amount_micros: 6000, currency: 'usd' })),
  )
  await page.route('**/api/billing/plans', (r) =>
    r.fulfill(jsonRoute({ plans: [] })),
  )
  await page.route('**/api/billing/capabilities', (r) => {
    if (r.request().method() !== 'GET') return r.fallback()
    return r.fulfill(
      jsonRoute(
        createWorkspaceBillingCapabilities(workspace('personal', 'owner')),
      ),
    )
  })
  await page.route('**/api/billing/payment-portal', (r) => {
    portalRequests.push(r.request())
    return r.fulfill(jsonRoute({ url: PROVIDER_PORTAL_URL }))
  })

  return { portalRequests, statusRequests }
}

async function bootApp(page: Page, options: { blockPopups?: boolean } = {}) {
  const { blockPopups = false } = options
  await new CloudAuthHelper(page).mockAuth()
  await page.addInitScript((blockPopups) => {
    localStorage.setItem('Comfy.userId', 'test-user-e2e')
    const recordDestination = (url: string) => {
      document.documentElement.dataset.openedUrl = url
    }
    const standInTab = new Proxy(window, {
      get: (target, property) =>
        property === 'location'
          ? {
              get href() {
                return document.documentElement.dataset.openedUrl ?? ''
              },
              set href(destination: string) {
                recordDestination(destination)
              },
            }
          : Reflect.get(target, property),
      set: () => true,
    })
    window.open = (url, _target, features) => {
      if (url) recordDestination(String(url))
      if (blockPopups) return null
      return (features ?? '').includes('noopener') ? null : standInTab
    }
  }, blockPopups)
  await page.goto(APP_URL)
  await page.waitForFunction(() => !!window.app?.extensionManager, null, {
    timeout: 45_000,
  })
}

async function openPlanAndCredits(page: Page) {
  await page
    .getByRole('button', { name: /^Settings/ })
    .first()
    .click()
  const dialog = page.getByTestId('settings-dialog')
  await expect(dialog).toBeVisible()
  await dialog
    .locator('nav')
    .getByRole('button', { name: 'Plan & Credits' })
    .click()

  return dialog.getByRole('main')
}

function openedUrl(page: Page) {
  return page.locator('html').getAttribute('data-opened-url')
}

async function openedBillingEntry(page: Page) {
  const url = await openedUrl(page)
  if (url === null) return null
  const { origin, pathname, searchParams } = new URL(url)
  const correlationId = searchParams.get('correlation_id')
  searchParams.delete('correlation_id')
  return {
    route: `${origin}${pathname}`,
    query: Object.fromEntries(searchParams),
    carriesReadableJourney:
      correlationId !== null && isContractIdentifier(correlationId),
  }
}

async function openPricingFromPlanAndCredits(page: Page) {
  const content = await openPlanAndCredits(page)
  await content
    .getByRole('button', { name: /Upgrade Plan|Change plan/ })
    .click()
}

const pricingHeading = (page: Page) =>
  page.getByRole('heading', { name: 'Choose a Plan' })

const pricingDialog = (page: Page) =>
  page.locator('[data-dialog-key="subscription-required"]')

const standardTierButton = (page: Page) =>
  page.getByRole('button', { name: /Standard Yearly/ })

const confirmPaymentHeading = (page: Page) =>
  page.getByRole('heading', { name: 'Confirm your payment' })

async function mockStandardPlan(page: Page): Promise<Request[]> {
  const previewRequests: Request[] = []
  await page.route('**/api/billing/plans', (r) =>
    r.fulfill(
      jsonRoute({
        plans: [STANDARD_YEARLY_PLAN],
      } satisfies BillingPlansResponse),
    ),
  )
  await page.route('**/api/billing/preview-subscribe', (r) => {
    previewRequests.push(r.request())
    return r.fulfill(jsonRoute(NEW_STANDARD_SUBSCRIPTION))
  })
  return previewRequests
}

test.describe('Hosted billing destination (FE-2218)', { tag: '@cloud' }, () => {
  test('opens the provider portal while the destination is stripe', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const { portalRequests } = await mockCloudBoot(page)
    await bootApp(page)

    const content = await openPlanAndCredits(page)
    await content.getByRole('button', { name: 'Billing & invoices' }).click()

    await expect.poll(() => openedUrl(page)).toBe(PROVIDER_PORTAL_URL)
    expect(portalRequests).toHaveLength(1)
  })

  test('mints the billing-web payment-methods entry with the active workspace while the destination is billing_web', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const { portalRequests } = await mockCloudBoot(page)
    await bootApp(page)
    await new FeatureFlagHelper(page).setServerFlagsPersistent({
      hosted_billing_destination: 'billing_web',
    })

    const content = await openPlanAndCredits(page)
    await content.getByRole('button', { name: 'Billing & invoices' }).click()

    await expect
      .poll(() => openedBillingEntry(page))
      .toEqual({
        route: `${BILLING_WEB_ORIGIN}/v1/payment-methods`,
        query: {
          product: 'comfyui',
          return_to: 'comfyui_workspace',
          workspace: 'ws-personal',
        },
        carriesReadableJourney: true,
      })
    expect(portalRequests).toHaveLength(0)
  })

  test('tells the customer and mints no portal session when the hosted payment-methods tab is blocked', async ({
    page,
    toast,
  }) => {
    test.setTimeout(60_000)
    const { portalRequests } = await mockCloudBoot(page)
    await bootApp(page, { blockPopups: true })
    await new FeatureFlagHelper(page).setServerFlagsPersistent({
      hosted_billing_destination: 'billing_web',
    })

    const content = await openPlanAndCredits(page)
    await content.getByRole('button', { name: 'Billing & invoices' }).click()

    await expect(
      toast.withText(
        "Couldn't open the billing page. Allow pop-ups for this site and try again.",
      ),
    ).toBeVisible()
    expect(portalRequests).toHaveLength(0)
  })

  test('tells the customer and mints no portal session when the provider portal tab is blocked', async ({
    page,
    toast,
  }) => {
    test.setTimeout(60_000)
    const { portalRequests } = await mockCloudBoot(page)
    await bootApp(page, { blockPopups: true })

    const content = await openPlanAndCredits(page)
    await content.getByRole('button', { name: 'Billing & invoices' }).click()

    await expect(
      toast.withText(
        "Couldn't open the billing page. Allow pop-ups for this site and try again.",
      ),
    ).toBeVisible()
    expect(portalRequests).toHaveLength(0)
  })

  test('refetches billing status when the hosted payment-methods tab regains focus', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const { statusRequests } = await mockCloudBoot(page)
    await bootApp(page)
    await new FeatureFlagHelper(page).setServerFlagsPersistent({
      hosted_billing_destination: 'billing_web',
    })

    const content = await openPlanAndCredits(page)
    await content.getByRole('button', { name: 'Billing & invoices' }).click()
    await expect
      .poll(() => openedBillingEntry(page))
      .toEqual({
        route: `${BILLING_WEB_ORIGIN}/v1/payment-methods`,
        query: {
          product: 'comfyui',
          return_to: 'comfyui_workspace',
          workspace: 'ws-personal',
        },
        carriesReadableJourney: true,
      })

    const requestsBeforeReturn = statusRequests.length
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))

    await expect
      .poll(() => statusRequests.length)
      .toBeGreaterThan(requestsBeforeReturn)
  })
})

test.describe('Hosted billing checkout handoff', { tag: '@cloud' }, () => {
  test.beforeEach(({ page }) => keepPricingTableInApp(page))

  test('opens the billing-web checkout entry with the selected plan and workspace while the destination is billing_web', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    await mockCloudBoot(page)
    const previewRequests = await mockStandardPlan(page)
    await bootApp(page)
    await new FeatureFlagHelper(page).setServerFlagsPersistent({
      hosted_billing_destination: 'billing_web',
    })

    await openPricingFromPlanAndCredits(page)
    await expect(pricingHeading(page)).toBeVisible()
    await standardTierButton(page).click()

    await expect
      .poll(() => openedBillingEntry(page))
      .toEqual({
        route: `${BILLING_WEB_ORIGIN}/v1/checkout`,
        query: {
          product: 'comfyui',
          return_to: 'comfyui_workspace',
          plan: 'standard-yearly',
          workspace: 'ws-personal',
          source: 'settings_billing_panel',
        },
        carriesReadableJourney: true,
      })
    expect(previewRequests).toHaveLength(0)
    await expect(
      pricingDialog(page),
      'the click handler pushes the dialog frame synchronously, so its absence now is settled, not a race',
    ).toHaveCount(0)
  })

  test('falls back to the embedded confirm step when the checkout tab is blocked', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    await mockCloudBoot(page)
    await mockStandardPlan(page)
    await bootApp(page, { blockPopups: true })
    await new FeatureFlagHelper(page).setServerFlagsPersistent({
      hosted_billing_destination: 'billing_web',
    })

    await openPricingFromPlanAndCredits(page)
    await expect(pricingHeading(page)).toBeVisible()
    await standardTierButton(page).click()

    await expect(confirmPaymentHeading(page)).toBeVisible()
  })

  test('stays on the embedded confirm step and opens no tab while the destination is stripe', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    await mockCloudBoot(page)
    await mockStandardPlan(page)
    await bootApp(page)

    await openPricingFromPlanAndCredits(page)
    await expect(pricingHeading(page)).toBeVisible()
    await standardTierButton(page).click()

    await expect(confirmPaymentHeading(page)).toBeVisible()
    expect(await openedUrl(page)).toBeNull()
  })
})
