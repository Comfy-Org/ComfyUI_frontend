import type {
  AutoReloadSettings,
  SkippedAutoReload,
} from '@comfyorg/ingest-types'
import { cloudAppFixture } from '@e2e/fixtures/cloudAppFixture'
import { AUTO_TOP_UP_OFF } from '@e2e/fixtures/data/autoTopUpAtCheckout'
import { createWorkspaceBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import {
  DEFAULT_TEAM_MEMBERS,
  TEAM_BILLING_STATUS,
  TEAM_WORKSPACE,
} from '@e2e/fixtures/data/cloudWorkspace'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import {
  openedUrls,
  recordOpenedUrl,
} from '@e2e/fixtures/utils/recordOpenedUrl'
import { expect } from '@playwright/test'

const TAX_TOOLTIP = /^Counts only auto top-up charges, including tax\./

const COMBINED_ADDRESS_BODY =
  'We need a valid billing address to calculate tax. We skipped your auto top-up, so you weren’t charged.'

const PROFILE_SESSION_URL = 'https://billing.stripe.com/p/session/e2e'

const AUTO_TOP_UP_ON: AutoReloadSettings = {
  ...AUTO_TOP_UP_OFF,
  configured: true,
  enabled: true,
  status: 'on',
  threshold_credits: 1000,
  target_credits: 4220,
  reload_amount_cents: 1527,
  reload_credits: 3220,
  monthly_budget_cents: 20000,
  spent_this_cycle_cents: 17828,
  cycle_resets_at: '2027-01-28T00:00:00Z',
}

const SKIPPED_OVER_LIMIT: SkippedAutoReload = {
  id: 'skip_over_limit',
  skipped_at: '2027-01-14T08:00:00Z',
  reason: 'monthly_limit',
  attempted_total_cents: 2173,
  remaining_limit_cents: 2172,
  action: 'change_monthly_limit',
}

const SKIPPED_NO_ADDRESS: SkippedAutoReload = {
  id: 'skip_no_address',
  skipped_at: '2027-01-14T08:00:00Z',
  reason: 'billing_address_missing',
  action: 'update_billing_address',
}

type AutoReloadAnswer = 'settings' | 'forbidden'

const test = cloudAppFixture.extend<{
  taxNoticeEnabled: boolean
  lastSkippedReload: SkippedAutoReload | null
  addressStatus: 'correction_required' | 'not_required' | null
  autoReloadSettings: AutoReloadSettings
  autoReloadAnswers: AutoReloadAnswer[]
  billing: CloudWorkspaceMockHelper
}>({
  taxNoticeEnabled: [true, { option: true }],
  lastSkippedReload: [null, { option: true }],
  addressStatus: ['correction_required', { option: true }],
  autoReloadSettings: [AUTO_TOP_UP_ON, { option: true }],
  autoReloadAnswers: [['settings'], { option: true }],
  billing: async (
    {
      page,
      taxNoticeEnabled,
      lastSkippedReload,
      addressStatus,
      autoReloadSettings,
      autoReloadAnswers,
    },
    use,
  ) => {
    const billing = new CloudWorkspaceMockHelper(page)
    await billing.setup(DEFAULT_TEAM_MEMBERS, TEAM_WORKSPACE, {
      ...TEAM_BILLING_STATUS,
      has_funds: true,
    })
    await page.route('**/api/billing/capabilities', (route) =>
      route.fulfill(
        jsonRoute({
          ...createWorkspaceBillingCapabilities(TEAM_WORKSPACE, {
            can_manage_auto_top_up: true,
            can_view_auto_top_up: true,
          }),
          auto_top_up_enabled: true,
        }),
      ),
    )
    await page.route('**/api/features', (route) =>
      route.fulfill(
        jsonRoute({
          billing_new_ux_enabled: true,
          unified_billing_settings: true,
          auto_top_up_tax_notice_enabled: taxNoticeEnabled,
          billing_address_correction_enabled: addressStatus !== null,
        }),
      ),
    )
    await page.route('**/api/billing/address-status', (route) =>
      route.fulfill(
        jsonRoute({ workspace_id: TEAM_WORKSPACE.id, status: addressStatus }),
      ),
    )
    await page.route('**/api/billing/payment-methods', (route) =>
      route.fulfill(jsonRoute([])),
    )
    const answers = [...autoReloadAnswers]
    await page.route('**/api/billing/auto-reload', (route) => {
      const answer = answers.length > 1 ? answers.shift() : answers[0]
      if (answer === 'forbidden')
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'FORBIDDEN', message: 'Forbidden' }),
        })
      return route.fulfill(
        jsonRoute({
          ...autoReloadSettings,
          monthly_limit_includes_tax: true,
          last_skipped_reload: lastSkippedReload,
        }),
      )
    })
    await use(billing)
  },
})

test.describe('Auto top-up tax notice', { tag: '@cloud' }, () => {
  test.describe('with the tax notice flag off', () => {
    test.use({
      taxNoticeEnabled: false,
      lastSkippedReload: SKIPPED_OVER_LIMIT,
    })

    test('ignores the tax fields billing serves', async ({ billing }) => {
      const content = await billing.openPlanAndCreditsSettings('Billing')
      const card = content.getByTestId('billing-auto-top-up-card')

      await expect(
        card.getByRole('button', {
          name: /^Counts only auto top-up charges\./,
        }),
      ).toBeVisible()
      await expect(card.getByRole('button', { name: TAX_TOOLTIP })).toHaveCount(
        0,
      )
      await expect(
        content.getByTestId('billing-banner-autoTopUpSkipped'),
      ).toHaveCount(0)
    })
  })

  test('says the monthly limit includes tax', async ({ billing }) => {
    const content = await billing.openPlanAndCreditsSettings('Billing')

    await expect(
      content
        .getByTestId('billing-auto-top-up-card')
        .getByRole('button', { name: TAX_TOOLTIP }),
    ).toBeVisible()
    await expect(
      content.getByTestId('billing-banner-autoTopUpSkipped'),
    ).toHaveCount(0)
  })

  test.describe('after a reload over the monthly limit', () => {
    test.use({ lastSkippedReload: SKIPPED_OVER_LIMIT })

    test('explains the skip and links to the monthly limit', async ({
      billing,
    }) => {
      const content = await billing.openPlanAndCreditsSettings('Billing')
      const banner = content.getByTestId('billing-banner-autoTopUpSkipped')

      await expect(banner).toContainText('Auto top-up skipped')
      await expect(banner).toContainText(
        'This top-up would cost $21.73 with tax, which is more than the $21.72 left in your monthly limit.',
      )
      await expect(
        banner.getByRole('link', { name: 'Change monthly limit' }),
      ).toHaveAttribute('href', /\/profile\/billing\?auto_top_up=manage&/)
      await expect(
        content.getByTestId('billing-banner-billingAddress'),
      ).toContainText(
        'We need a valid billing address to calculate tax on your next invoice.',
      )
      await billing.expectAutoTopUpUsage(
        'On',
        'Monthly limit: $178.28 of $200 used',
      )
    })
  })

  test.describe('after a reload skipped for a missing address', () => {
    test.use({ lastSkippedReload: SKIPPED_NO_ADDRESS })

    test('asks for the address once, explains the skip and opens Stripe from the same button', async ({
      billing,
      page,
    }) => {
      await recordOpenedUrl(page)
      await page.route('**/api/billing/billing-profile-session', (route) =>
        route.fulfill(jsonRoute({ url: PROFILE_SESSION_URL })),
      )
      const content = await billing.openPlanAndCreditsSettings('Billing')
      const banner = content.getByTestId('billing-banner-billingAddress')

      await expect(banner).toContainText('Update your billing address')
      await expect(banner).toContainText(COMBINED_ADDRESS_BODY)
      await expect(
        content.getByTestId('billing-banner-autoTopUpSkipped'),
      ).toHaveCount(0)
      await expect(
        content.getByText('Update billing address', { exact: true }),
      ).toHaveCount(1)

      await banner
        .getByRole('button', { name: 'Update billing address' })
        .click()

      await expect.poll(() => openedUrls(page)).toEqual([PROFILE_SESSION_URL])
    })

    for (const { name, addressStatus } of [
      {
        name: 'billing does not require a correction',
        addressStatus: 'not_required',
      },
      { name: 'address correction is turned off', addressStatus: null },
    ] as const) {
      test.describe(`when ${name}`, () => {
        test.use({ addressStatus })

        test('explains the skip without a link', async ({ billing }) => {
          const content = await billing.openPlanAndCreditsSettings('Billing')
          const banner = content.getByTestId('billing-banner-autoTopUpSkipped')

          await expect(banner).toContainText(
            'Auto top-up needs your billing address',
          )
          await expect(
            content.getByTestId('billing-banner-billingAddress'),
          ).toHaveCount(0)
          await expect(banner.getByRole('link')).toHaveCount(0)
          await expect(banner.getByRole('button')).toHaveCount(0)
        })
      })
    }
  })

  test.describe('after a missing-address skip that offers no fix', () => {
    test.use({ lastSkippedReload: { ...SKIPPED_NO_ADDRESS, action: null } })

    test('still combines the skip with the address banner that offers its own fix', async ({
      billing,
    }) => {
      const content = await billing.openPlanAndCreditsSettings('Billing')

      await expect(
        content.getByTestId('billing-banner-billingAddress'),
      ).toContainText(COMBINED_ADDRESS_BODY)
      await expect(
        content.getByTestId('billing-banner-autoTopUpSkipped'),
      ).toHaveCount(0)
    })
  })

  test.describe('when access is revoked in the same workspace', () => {
    test.use({
      lastSkippedReload: SKIPPED_OVER_LIMIT,
      autoReloadAnswers: ['settings', 'forbidden'],
    })

    test('drops the previous amounts and the monthly limit action', async ({
      billing,
      page,
    }) => {
      const content = await billing.openPlanAndCreditsSettings('Billing')
      const banner = content.getByTestId('billing-banner-autoTopUpSkipped')
      await expect(banner).toContainText('$21.73')

      const refused = page.waitForResponse(
        (response) =>
          response.url().includes('/api/billing/auto-reload') &&
          response.status() === 403,
      )
      await page.evaluate(() => {
        let visibility: DocumentVisibilityState = 'hidden'
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => visibility,
        })
        document.dispatchEvent(new Event('visibilitychange'))
        visibility = 'visible'
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await refused

      await expect(banner).toHaveCount(0)
      await expect(content.getByText('$21.73')).toHaveCount(0)
      await expect(
        content.getByRole('link', { name: 'Change monthly limit' }),
      ).toHaveCount(0)
    })
  })

  test.describe('on a 390 px screen', () => {
    test.use({
      lastSkippedReload: SKIPPED_OVER_LIMIT,
      autoReloadSettings: {
        ...AUTO_TOP_UP_ON,
        status: 'paused_by_budget',
        paused_by_budget: true,
        paused_by_budget_remainder: true,
        target_credits: 5219,
        reload_amount_cents: 2000,
        reload_credits: 4219,
      },
    })

    test('stacks the fix full width and Manage under the card text', async ({
      billing,
      page,
    }) => {
      const content = await billing.openPlanAndCreditsSettings('Billing')
      await page.setViewportSize({ width: 390, height: 844 })
      const banner = content.getByTestId('billing-banner-autoTopUpSkipped')
      const fix = banner.getByRole('link', { name: 'Change monthly limit' })
      const card = content.getByTestId('billing-auto-top-up-card')
      const heading = card.getByRole('heading')
      const manage = card.getByRole('link', { name: 'Manage' })

      await billing.expectAutoTopUpUsage(
        'Limit reached',
        'Monthly limit: $178.28 of $200.00 used',
      )
      await expect(fix).toBeVisible()
      await expect(manage).toBeVisible()
      const [fixBox, bannerBox, headingBox, manageBox] = await Promise.all(
        [fix, banner, heading, manage].map((locator) => locator.boundingBox()),
      )
      expect(fixBox?.width).toBeGreaterThan((bannerBox?.width ?? 0) * 0.8)
      expect(manageBox?.x).toBeCloseTo(headingBox?.x ?? -1, 0)
    })
  })

  test.describe('when billing permits no fix', () => {
    test.use({ lastSkippedReload: { ...SKIPPED_OVER_LIMIT, action: null } })

    test('shows the skip without a button', async ({ billing }) => {
      const content = await billing.openPlanAndCreditsSettings('Billing')
      const banner = content.getByTestId('billing-banner-autoTopUpSkipped')

      await expect(banner).toContainText('Auto top-up skipped')
      await expect(banner.getByRole('link')).toHaveCount(0)
      await expect(banner.getByRole('button')).toHaveCount(0)
    })
  })
})
