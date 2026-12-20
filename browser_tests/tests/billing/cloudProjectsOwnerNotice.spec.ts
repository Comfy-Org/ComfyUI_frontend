import { expect } from '@playwright/test'

import { cloudAppFixture } from '@e2e/fixtures/cloudAppFixture'
import { AUTO_TOP_UP_OFF } from '@e2e/fixtures/data/autoTopUpAtCheckout'
import { createWorkspaceBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import {
  DEFAULT_TEAM_MEMBERS,
  EMPTY_BILLING_BALANCE,
  TEAM_BILLING_STATUS,
  TEAM_WORKSPACE,
} from '@e2e/fixtures/data/cloudWorkspace'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

type NoticeCapability = true | false | 'absent'

const test = cloudAppFixture.extend<{
  noticeCapability: NoticeCapability
  billing: CloudWorkspaceMockHelper
}>({
  noticeCapability: [true, { option: true }],
  billing: async ({ page, noticeCapability }, use) => {
    const billing = new CloudWorkspaceMockHelper(page)
    await billing.setup(DEFAULT_TEAM_MEMBERS, TEAM_WORKSPACE, {
      ...TEAM_BILLING_STATUS,
      subscription_tier: 'ENTERPRISE',
      plan_slug: 'enterprise_monthly',
    })
    await page.route('**/api/billing/capabilities', (route) => {
      const capabilities = createWorkspaceBillingCapabilities(
        TEAM_WORKSPACE,
        noticeCapability === 'absent'
          ? { can_top_up: true }
          : {
              can_top_up: true,
              can_view_projects_owner_notice: noticeCapability,
            },
      )
      return route.fulfill(
        jsonRoute({
          ...capabilities,
          plan_kind: 'sales_managed',
          billing_notice_audience: 'none',
        }),
      )
    })
    await page.route('**/api/features', (route) =>
      route.fulfill(
        jsonRoute({
          billing_new_ux_enabled: true,
          billing_control_enabled: true,
          unified_billing_settings: true,
        }),
      ),
    )
    await page.route('**/api/billing/balance', (route) =>
      route.fulfill(
        jsonRoute({
          ...EMPTY_BILLING_BALANCE,
          amount_micros: 16_880_000_000,
          effective_balance_micros: 16_880_000_000,
          prepaid_balance_micros: 16_880_000_000,
        }),
      ),
    )
    await page.route('**/api/billing/payment-methods', (route) =>
      route.fulfill(jsonRoute([])),
    )
    await page.route('**/api/billing/auto-reload', (route) =>
      route.fulfill(jsonRoute(AUTO_TOP_UP_OFF)),
    )
    await use(billing)
  },
})

test.describe('Projects owner notice on Billing tab', { tag: '@cloud' }, () => {
  test('shows the notice and persists Dismiss across reopen when capability is true', async ({
    billing,
  }) => {
    const content = await billing.openPlanAndCreditsSettings('Billing')
    const notice = content.getByTestId('billing-projects-owner-notice')

    await expect(notice).toBeVisible()
    await expect(notice).toContainText(
      'Members will stop seeing the credit balance',
    )
    await expect(notice).toContainText(
      'When Projects turns on for this workspace, only owners and workspace admins will see the credit balance and workspace spend. Members keep their own usage. Nothing to do on your end.',
    )

    await notice.getByRole('button', { name: 'Dismiss' }).click()
    await expect(notice).toBeHidden()

    const reopened = await billing.openPlanAndCreditsSettings('Billing')
    await expect(reopened.getByTestId('billing-plan-row')).toBeVisible()
    await expect(
      reopened.getByTestId('billing-projects-owner-notice'),
    ).toHaveCount(0)
  })

  test.describe('when capability is false', () => {
    test.use({ noticeCapability: false })

    test('renders no notice', async ({ billing }) => {
      const content = await billing.openPlanAndCreditsSettings('Billing')
      await expect(content.getByTestId('billing-plan-row')).toBeVisible()
      await expect(
        content.getByTestId('billing-projects-owner-notice'),
      ).toHaveCount(0)
    })
  })

  test.describe('when capability is absent', () => {
    test.use({ noticeCapability: 'absent' })

    test('renders no notice', async ({ billing }) => {
      const content = await billing.openPlanAndCreditsSettings('Billing')
      await expect(content.getByTestId('billing-plan-row')).toBeVisible()
      await expect(
        content.getByTestId('billing-projects-owner-notice'),
      ).toHaveCount(0)
    })
  })
})
