import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'
import type { BillingStatusResponse } from '@comfyorg/billing-core'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { createWorkspaceBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import { mockSystemStats } from '@e2e/fixtures/data/systemStats'
import { CloudAuthHelper } from '@e2e/fixtures/helpers/CloudAuthHelper'
import { preselectCloudUser } from '@e2e/fixtures/utils/cloudBootMocks'
import { recordOpenedUrl } from '@e2e/fixtures/utils/recordOpenedUrl'
import { mockWebSessionServer } from '@e2e/fixtures/utils/webSessionMocks'
import {
  mockWorkspaceList,
  mockWorkspaceTokenMint,
  workspace,
} from '@e2e/fixtures/utils/workspaceMocks'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

const jsonRoute = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

const balanceRoute = (balance: {
  amount: number
  monthly: number
  prepaid: number
}) =>
  jsonRoute({
    amount_micros: balance.amount,
    currency: 'usd',
    effective_balance_micros: balance.amount,
    cloud_credit_balance_micros: balance.monthly,
    prepaid_balance_micros: balance.prepaid,
  })

const DEFAULT_BALANCE = { amount: 6000, monthly: 5000, prepaid: 1000 }

const mockBillingStatus: BillingStatusResponse = {
  is_active: true,
  max_seats: 1,
  occupied_seats: 1,
  ended_at: null,
  team_credit_stop: null,
  scheduled_change: null,
  next_charge: null,
  subscription_tier: 'PRO',
  subscription_duration: 'MONTHLY',
  renewal_date: '2099-02-20T12:00:00Z',
  has_funds: true,
}

const freeBillingStatus: BillingStatusResponse = {
  is_active: false,
  max_seats: 1,
  occupied_seats: 1,
  ended_at: null,
  team_credit_stop: null,
  scheduled_change: null,
  next_charge: null,
  subscription_tier: 'FREE',
  has_funds: true,
}

const endedPersonalBillingStatus: BillingStatusResponse = {
  is_active: false,
  max_seats: 1,
  occupied_seats: 1,
  ended_at: null,
  team_credit_stop: null,
  scheduled_change: null,
  next_charge: null,
  subscription_status: 'ended',
  subscription_tier: 'PRO',
  subscription_duration: 'MONTHLY',
  plan_slug: 'pro-monthly',
  billing_status: 'inactive',
  has_funds: true,
}

const pastDueBillingStatus: BillingStatusResponse = {
  ...mockBillingStatus,
  is_active: false,
  plan_slug: 'pro-monthly',
  billing_status: 'payment_failed',
}

async function mockCloudBoot(
  page: Page,
  billingControlEnabled = true,
  billingStatus = mockBillingStatus,
) {
  await page.route('**/api/features', (r) =>
    r.fulfill(
      jsonRoute({
        billing_control_enabled: billingControlEnabled,
      } satisfies RemoteConfig),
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
  await mockWorkspaceTokenMint(page, workspace('personal', 'owner'))
  await page.route('**/releases**', (r) => r.fulfill(jsonRoute([])))

  await mockWorkspaceList(page, [workspace('personal', 'owner')])

  await page.route('**/api/billing/status', (r) =>
    r.fulfill(jsonRoute(billingStatus)),
  )
  await page.route('**/api/billing/payment-portal', (r) =>
    r.fulfill(jsonRoute({ url: 'https://billing.example/portal' })),
  )
  await page.route('**/api/billing/balance', (r) =>
    r.fulfill(balanceRoute(DEFAULT_BALANCE)),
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
}

async function mockBalance(
  page: Page,
  balance: { amount: number; monthly: number; prepaid: number },
) {
  await page.unroute('**/api/billing/balance')
  await page.route('**/api/billing/balance', (r) =>
    r.fulfill(balanceRoute(balance)),
  )
}

async function openSettings(page: Page) {
  const auth = new CloudAuthHelper(page)
  await auth.mockAuth()

  await preselectCloudUser(page)

  await page.goto(APP_URL)
  await page.waitForFunction(() => !!window.app?.extensionManager, null, {
    timeout: 45_000,
  })

  await page
    .getByRole('button', { name: /^Settings/ })
    .first()
    .click()
  const dialog = page.getByTestId('settings-dialog')
  await expect(dialog).toBeVisible()

  return dialog
}

async function openPlanAndCredits(page: Page) {
  const dialog = await openSettings(page)
  await dialog
    .locator('nav')
    .getByRole('button', { name: 'Plan & Credits' })
    .click()

  return dialog.getByRole('main')
}

test.describe('Credits tile (Plan & Credits)', { tag: '@cloud' }, () => {
  test.beforeEach(async ({ page }) => {
    await recordOpenedUrl(page)
  })

  test('opens Billing & invoices for a paid owner without a duplicate invoice link', async ({
    page,
  }) => {
    test.setTimeout(60_000)

    await mockCloudBoot(page)

    const content = await openPlanAndCredits(page)
    await expect(
      content.getByRole('button', { name: 'Invoice history' }),
    ).toHaveCount(0)
    await content.getByRole('button', { name: 'Billing & invoices' }).click()

    await expect
      .poll(() => page.locator('html').getAttribute('data-opened-url'))
      .toBe('https://billing.example/portal')
  })

  test('opens Billing & invoices for a Free owner without a subscription', async ({
    page,
  }) => {
    test.setTimeout(60_000)

    await mockCloudBoot(page, true, freeBillingStatus)

    const content = await openPlanAndCredits(page)
    await expect(content.getByRole('heading', { name: 'Free' })).toBeVisible()
    await content.getByRole('button', { name: 'Billing & invoices' }).click()

    await expect
      .poll(() => page.locator('html').getAttribute('data-opened-url'))
      .toBe('https://billing.example/portal')
  })

  test('keeps Billing & invoices available after a Personal subscription ends', async ({
    page,
  }) => {
    test.setTimeout(60_000)

    await mockCloudBoot(page, true, endedPersonalBillingStatus)

    const content = await openPlanAndCredits(page)
    const billingPortal = content.getByRole('button', {
      name: 'Billing & invoices',
    })
    await expect(billingPortal).toBeVisible()
    await expect(content.getByTestId('subscription-state-card')).toHaveCount(0)
    await billingPortal.click()

    await expect
      .poll(() => page.locator('html').getAttribute('data-opened-url'))
      .toBe('https://billing.example/portal')
  })

  test('keeps billing management available for a past-due subscription', async ({
    page,
  }) => {
    test.setTimeout(60_000)

    await mockCloudBoot(page, true, pastDueBillingStatus)

    const content = await openPlanAndCredits(page)
    await expect(
      content.getByRole('button', { name: 'Billing & invoices' }),
    ).toBeVisible()
    await expect(
      content.getByRole('button', { name: 'Change plan' }),
    ).toHaveCount(0)

    await content.getByRole('button', { name: 'More Options' }).click()
    await expect(page.getByText('Cancel plan', { exact: true })).toBeVisible()
  })

  test('keeps V1 workspace navigation when billing controls are disabled', async ({
    page,
  }) => {
    test.setTimeout(60_000)

    await mockCloudBoot(page, false)
    const dialog = await openSettings(page)
    const nav = dialog.locator('nav')

    await expect(
      nav.getByRole('button', { name: 'Workspace', exact: true }),
    ).toHaveCount(0)
    await expect(
      nav.getByRole('button', { name: 'Plan & Credits', exact: true }),
    ).toBeVisible()
    await expect(
      nav.getByRole('button', { name: 'Members', exact: true }),
    ).toBeVisible()

    await nav
      .getByRole('button', { name: 'Plan & Credits', exact: true })
      .click()
    const content = dialog.getByRole('main')
    await expect(
      content.getByRole('button', { name: 'Activity', exact: true }),
    ).toBeVisible()
  })

  test('renders the unified tile with breakdown and add-credits', async ({
    page,
  }) => {
    test.setTimeout(60_000)

    await mockCloudBoot(page)

    const content = await openPlanAndCredits(page)
    await expect(
      page
        .getByRole('dialog')
        .locator('nav')
        .getByRole('button', { name: 'Members', exact: true }),
    ).toBeVisible()

    await expect(content.getByText('Total credits')).toBeVisible()
    await expect(content.getByText('12,660')).toBeVisible()

    await expect(content.getByText('Monthly', { exact: true })).toBeVisible()
    await expect(content.getByText(/Refills Feb/)).toBeVisible()
    await expect(content.getByText('10,550 used')).toBeVisible()
    await expect(content.getByText('10,550 left of 21,100')).toBeVisible()

    await expect(content.getByText('Additional credits')).toBeVisible()
    await expect(content.getByText('2,110')).toBeVisible()
    await expect(content.getByText('Used after monthly runs out')).toBeVisible()

    await expect(
      content.getByRole('button', { name: 'Add credits' }),
      'a personal owner has permission to top up',
    ).toBeVisible()

    await test.step('a narrow container (DES-247) drops the used/remaining labels and the subtitle and compacts the monthly summary', async () => {
      await page.setViewportSize({ width: 360, height: 800 })
      await expect(content.getByText('10,550 used')).toBeHidden()
      await expect(content.getByText('remaining', { exact: true })).toBeHidden()
      await expect(
        content.getByText('Used after monthly runs out'),
      ).toBeHidden()
      await expect(content.getByText('10,550 left of 21,100')).toBeHidden()
      await expect(content.getByText('11K left of 21K')).toBeVisible()
    })
  })

  test('renders the depleted-credit empty states', async ({ page }) => {
    test.setTimeout(60_000)

    await mockCloudBoot(page)
    await mockBalance(page, { amount: 1000, monthly: 0, prepaid: 1000 })

    const content = await openPlanAndCredits(page)

    await expect(
      content.getByText('Monthly credits are used up. Refills Feb 20'),
    ).toBeVisible()
    await expect(
      content.getByText("You're now spending additional credits."),
    ).toBeVisible()
    await expect(content.getByText('In use')).toBeVisible()
    await expect(content.getByText('0 left of 21,100')).toBeVisible()

    await mockBalance(page, { amount: 0, monthly: 0, prepaid: 0 })
    await content.getByRole('button', { name: 'Refresh credits' }).click()

    await expect(
      content.getByText("You're out of credits. Credits refill Feb 20"),
    ).toBeVisible()
    await expect(
      content.getByText('Add more credits to continue generating.'),
    ).toBeVisible()
    await expect(content.getByText('In use')).toBeHidden()
    await expect(
      content.getByRole('button', { name: 'Add credits' }),
    ).toBeVisible()
  })
})
