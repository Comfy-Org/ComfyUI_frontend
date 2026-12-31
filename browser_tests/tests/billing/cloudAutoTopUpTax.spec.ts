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
import type { Page } from '@playwright/test'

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

interface SkipCorrectionServer {
  address: { status: string; skipped_reload_id?: string }
  skip: SkippedAutoReload | null
  session: { status: number; body: object }
}

async function serveSkipCorrection(page: Page, server: SkipCorrectionServer) {
  await recordOpenedUrl(page)
  const requests: string[] = []
  const sessionBodies: unknown[] = []
  await page.route('**/api/billing/address-status', (route) => {
    requests.push('address-status')
    return route.fulfill(
      jsonRoute({ workspace_id: TEAM_WORKSPACE.id, ...server.address }),
    )
  })
  await page.route('**/api/billing/auto-reload', (route) => {
    requests.push('auto-reload')
    return route.fulfill(
      jsonRoute({
        ...AUTO_TOP_UP_ON,
        monthly_limit_includes_tax: true,
        last_skipped_reload: server.skip,
      }),
    )
  })
  await page.route('**/api/billing/billing-profile-session', (route) => {
    sessionBodies.push(route.request().postDataJSON())
    return route.fulfill({
      status: server.session.status,
      contentType: 'application/json',
      body: JSON.stringify(server.session.body),
    })
  })
  return { requests, sessionBodies }
}

async function returnFromStripe(page: Page) {
  await page.evaluate(async () => {
    let visibility: DocumentVisibilityState = 'hidden'
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    })
    window.dispatchEvent(new Event('blur'))
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise(requestAnimationFrame)
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  })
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

  test.describe('when only a missing-address skip authorizes the correction', () => {
    const SKIP_ONLY = {
      status: 'correction_required',
      skipped_reload_id: SKIPPED_NO_ADDRESS.id,
    }
    const SESSION_OPENS = { status: 200, body: { url: PROFILE_SESSION_URL } }

    test('sends the skip on screen, then clears the notice once the return read is verified', async ({
      billing,
      page,
    }) => {
      const server: SkipCorrectionServer = {
        address: SKIP_ONLY,
        skip: SKIPPED_NO_ADDRESS,
        session: SESSION_OPENS,
      }
      const { requests, sessionBodies } = await serveSkipCorrection(
        page,
        server,
      )
      const content = await billing.openPlanAndCreditsSettings('Billing')
      const banner = content.getByTestId('billing-banner-billingAddress')
      await expect(banner).toContainText(COMBINED_ADDRESS_BODY)

      await banner
        .getByRole('button', { name: 'Update billing address' })
        .click()

      await expect.poll(() => openedUrls(page)).toEqual([PROFILE_SESSION_URL])
      expect(sessionBodies).toEqual([
        {
          workspace_id: TEAM_WORKSPACE.id,
          return_url: expect.stringContaining(TEAM_WORKSPACE.id),
          skipped_reload_id: SKIPPED_NO_ADDRESS.id,
        },
      ])

      server.address = { status: 'verified' }
      server.skip = null
      const beforeReturn = requests.length
      await returnFromStripe(page)

      await expect(
        page.getByTestId('toast').getByText('Your billing address is updated.'),
      ).toBeVisible()
      await expect
        .poll(() => requests.slice(beforeReturn))
        .toEqual(['address-status', 'auto-reload'])
      await expect(banner).toHaveCount(0)
      await expect(
        content.getByTestId('billing-banner-autoTopUpSkipped'),
      ).toHaveCount(0)
    })

    test('sends no skip when a review authorizes the correction', async ({
      billing,
      page,
    }) => {
      const { sessionBodies } = await serveSkipCorrection(page, {
        address: { status: 'correction_required' },
        skip: SKIPPED_NO_ADDRESS,
        session: SESSION_OPENS,
      })
      const content = await billing.openPlanAndCreditsSettings('Billing')

      await content
        .getByRole('button', { name: 'Update billing address' })
        .click()

      await expect.poll(() => openedUrls(page)).toEqual([PROFILE_SESSION_URL])
      expect(sessionBodies).toEqual([
        {
          workspace_id: TEAM_WORKSPACE.id,
          return_url: expect.stringContaining(TEAM_WORKSPACE.id),
        },
      ])
    })

    test('offers no button for a different skip and catches up on the next return', async ({
      billing,
      page,
    }) => {
      const server: SkipCorrectionServer = {
        address: { ...SKIP_ONLY, skipped_reload_id: 'skip_other' },
        skip: SKIPPED_NO_ADDRESS,
        session: SESSION_OPENS,
      }
      const { requests } = await serveSkipCorrection(page, server)
      const content = await billing.openPlanAndCreditsSettings('Billing')
      const notice = content.getByTestId('billing-banner-autoTopUpSkipped')

      await expect(notice).toContainText(
        'Auto top-up needs your billing address',
      )
      await expect
        .poll(() => requests.filter((name) => name === 'auto-reload').length)
        .toBeGreaterThan(1)
      await expect(notice.getByRole('button')).toHaveCount(0)
      const banner = content.getByTestId('billing-banner-billingAddress')
      await expect(banner).toHaveCount(0)

      server.address = SKIP_ONLY
      await returnFromStripe(page)

      await expect(banner).toContainText(COMBINED_ADDRESS_BODY)
      await expect(notice).toHaveCount(0)
    })

    test('re-reads the address status and the settings after a 409 refusal', async ({
      billing,
      page,
    }) => {
      const server: SkipCorrectionServer = {
        address: SKIP_ONLY,
        skip: SKIPPED_NO_ADDRESS,
        session: {
          status: 409,
          body: { code: 'ELIGIBILITY_CHANGED', message: 'Refresh' },
        },
      }
      const { requests } = await serveSkipCorrection(page, server)
      const content = await billing.openPlanAndCreditsSettings('Billing')
      const fix = content.getByRole('button', {
        name: 'Update billing address',
      })
      await expect(fix).toBeVisible()

      server.address = { status: 'not_required' }
      server.skip = null
      const beforeClick = requests.length
      await fix.click()

      await expect
        .poll(() => requests.slice(beforeClick))
        .toEqual(['address-status', 'auto-reload'])
      await expect(fix).toHaveCount(0)
      await expect(
        content.getByTestId('billing-banner-autoTopUpSkipped'),
      ).toHaveCount(0)
      expect(await openedUrls(page)).toEqual([])
    })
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
