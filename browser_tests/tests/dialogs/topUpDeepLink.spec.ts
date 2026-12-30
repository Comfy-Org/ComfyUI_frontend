import type {
  CreateTopupQuoteRequest,
  ErrorResponse,
  ListTopupCheckoutsResponse,
  TopupQuoteResponse,
} from '@comfyorg/ingest-types'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { TopUpCreditsDialog } from '@e2e/fixtures/components/TopUpCreditsDialog'
import { createBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import {
  DEFAULT_TEAM_MEMBERS,
  ENDED_STANDARD_BILLING_STATUS,
} from '@e2e/fixtures/data/cloudWorkspace'
import { CLOUD_SELF_EMAIL } from '@e2e/fixtures/helpers/CloudAuthHelper'
import { APP_URL, setupCloudApp } from '@e2e/fixtures/utils/cloudAppSetup'
import { member, workspace } from '@e2e/fixtures/utils/workspaceMocks'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

/**
 * The `?topup=1` deep link opens the credit top-up dialog on app load, gated
 * to users who can top up (personal users and team owners). Drives a raw
 * `page` so the cloud app boots against fully mocked endpoints, like the
 * pricing-table deep-link spec.
 */
const topUpDialog = (page: Page) => page.getByTestId('add-credits-dialog')

const taxRefusal = {
  status: 400,
  json: {
    code: 'TOPUP_TAX_CLASSIFICATION_REQUIRED',
    message: 'Tax classification required',
  } satisfies ErrorResponse,
}

async function setupPlanlessTeam(page: Page) {
  const team = workspace('team', 'owner')
  await setupCloudApp(page, {
    workspace: team,
    members: DEFAULT_TEAM_MEMBERS,
    features: {
      billing_new_ux_enabled: true,
      unified_billing_settings: true,
    },
    billingStatus: {
      billing_status: 'inactive',
      is_active: false,
      has_funds: false,
      max_seats: DEFAULT_TEAM_MEMBERS.length,
      occupied_seats: DEFAULT_TEAM_MEMBERS.length,
      ended_at: null,
      scheduled_change: null,
      next_charge: null,
      team_credit_stop: null,
    },
    billingCapabilities: createBillingCapabilities(team.id, {
      can_top_up: true,
    }),
  })
  const attempts: string[] = []
  await page.route(/\/api\/billing\/topup(?:\/|$)/, (route) => {
    attempts.push(new URL(route.request().url()).pathname)
    return route.fulfill(taxRefusal)
  })
  await page.route('**/api/billing/topup/checkouts', (route) =>
    route.fulfill({
      json: {
        checkouts: [],
        next_cursor: null,
      } satisfies ListTopupCheckoutsResponse,
    }),
  )
  return { dialog: new TopUpCreditsDialog(page), attempts }
}

test.describe('Top-up deep link', { tag: '@cloud' }, () => {
  test('opens the top-up dialog for a non-Enterprise owner', async ({
    page,
  }) => {
    test.slow()
    const personalWorkspace = workspace('personal', 'owner')
    await setupCloudApp(page, {
      workspace: personalWorkspace,
      billingCapabilities: createBillingCapabilities(personalWorkspace.id),
    })
    const capabilityRequest = page.waitForRequest('**/api/billing/capabilities')

    await page.goto(`${APP_URL}/?topup=1`)

    expect((await capabilityRequest).method()).toBe('GET')
    await expect(topUpDialog(page)).toBeVisible({ timeout: 45_000 })
    await expect(page).not.toHaveURL(/[?&]topup=/)
  })

  test('opens the top-up dialog for an Enterprise owner', async ({ page }) => {
    test.slow()
    const teamWorkspace = workspace('team', 'owner')
    await setupCloudApp(page, {
      workspace: teamWorkspace,
      members: [
        member({
          email: CLOUD_SELF_EMAIL,
          role: 'owner',
          is_original_owner: true,
        }),
      ],
      billingCapabilities: createBillingCapabilities(teamWorkspace.id, {
        can_subscribe_self_serve: false,
      }),
    })

    await page.goto(`${APP_URL}/?topup=1`)

    await expect(topUpDialog(page)).toBeVisible({ timeout: 45_000 })
    await expect(page).not.toHaveURL(/[?&]topup=/)
  })

  test('a refused quote stops a Team owner without a plan before checkout', async ({
    page,
  }) => {
    test.slow()
    const { dialog, attempts } = await setupPlanlessTeam(page)
    await page.route('**/api/billing/topup/quote', (route) =>
      route.fulfill(taxRefusal),
    )

    await dialog.openFromTopupLink()

    await dialog.expectTaxClassificationRefusal()
    await dialog.amountInput.fill('3')
    await expect(dialog.amountError).toBeVisible()
    await dialog.expectTaxClassificationRefusal()
    expect(attempts).toEqual([])
  })

  test('a refused purchase keeps the owner in the dialog without a hosted fallback', async ({
    page,
  }) => {
    test.slow()
    const { dialog, attempts } = await setupPlanlessTeam(page)
    await page.route('**/api/billing/topup/quote', (route) => {
      const { amount_cents } = route
        .request()
        .postDataJSON() as CreateTopupQuoteRequest
      return route.fulfill({
        json: {
          amount_cents,
          credits: Math.round(amount_cents * 2.11),
          expires_at: '2099-01-01T00:00:00Z',
          payment_method_configuration_id: 'pmc_test',
          hosted_checkout_required: true,
        } satisfies TopupQuoteResponse,
      })
    })
    await dialog.openFromTopupLink()
    await dialog.amountInput.fill('20')
    await expect(dialog.summary).toContainText('4,220 credits')
    await expect(page).not.toHaveURL(/[?&]topup=/)
    const before = page.url()

    await dialog.continueButton.click()

    await dialog.expectTaxClassificationRefusal()
    expect(attempts).toEqual(['/api/billing/topup/purchases'])
    await expect(page).toHaveURL(before)
    await expect.poll(() => page.context().pages().length).toBe(1)
  })

  test('strips a denied top-up deep link without opening a plan', async ({
    page,
  }) => {
    test.slow()
    const personalWorkspace = workspace('personal', 'owner')
    await setupCloudApp(page, {
      workspace: personalWorkspace,
      features: { subscription_required: true },
      billingStatus: ENDED_STANDARD_BILLING_STATUS,
      billingCapabilities: createBillingCapabilities(personalWorkspace.id, {
        can_top_up: false,
        can_subscribe_self_serve: true,
      }),
    })

    await page.goto(`${APP_URL}/?topup=1`)

    await page.waitForURL((url) => !url.searchParams.has('topup'), {
      timeout: 45_000,
    })
    await expect(
      page.getByRole('heading', { name: 'Choose a Plan' }),
    ).toHaveCount(0)
    await expect(topUpDialog(page)).toBeHidden()
  })

  test('is a silent no-op for a team member', async ({ page }) => {
    test.slow()
    const teamWorkspace = workspace('team', 'member')
    await setupCloudApp(page, {
      workspace: teamWorkspace,
      members: [
        member({
          email: 'creator@test.comfy.org',
          role: 'owner',
          is_original_owner: true,
        }),
        member({ email: CLOUD_SELF_EMAIL, role: 'member' }),
      ],
      billingCapabilities: createBillingCapabilities(teamWorkspace.id, {
        can_manage_subscription: false,
        can_open_plans: false,
        can_top_up: false,
        can_subscribe_self_serve: false,
      }),
    })

    await page.goto(`${APP_URL}/?topup=1`)

    // The loader strips the param for everyone before the eligibility gate, so
    // waiting for the clean URL is a real "loader ran" signal. window.app's
    // extensionManager is assigned in App.vue setup, long before the loader
    // runs at the tail of GraphCanvas onMounted, so it would resolve too early.
    await page.waitForURL((url) => !url.searchParams.has('topup'), {
      timeout: 45_000,
    })
    await expect(topUpDialog(page)).toBeHidden()
  })

  test('preserves the deep link until capabilities finish loading', async ({
    page,
  }) => {
    test.slow()
    const personalWorkspace = workspace('personal', 'owner')
    let resolveCapabilities!: (
      value: ReturnType<typeof createBillingCapabilities>,
    ) => void
    const pendingCapabilities = new Promise<
      ReturnType<typeof createBillingCapabilities>
    >((resolve) => {
      resolveCapabilities = resolve
    })
    await setupCloudApp(page, {
      workspace: personalWorkspace,
      billingCapabilities: pendingCapabilities,
    })
    const capabilityRequest = page.waitForRequest('**/api/billing/capabilities')

    await page.goto(`${APP_URL}/?topup=1`)
    await capabilityRequest

    await expect(page).toHaveURL(/[?&]topup=1/)
    await expect(topUpDialog(page)).toBeHidden()

    resolveCapabilities(createBillingCapabilities(personalWorkspace.id))

    await expect(topUpDialog(page)).toBeVisible({ timeout: 45_000 })
    await expect(page).not.toHaveURL(/[?&]topup=/)
  })

  test('strips the deep link when capabilities are unavailable', async ({
    page,
  }) => {
    test.slow()
    await setupCloudApp(page, {
      workspace: workspace('personal', 'owner'),
      billingCapabilitiesStatus: 503,
    })

    await page.goto(`${APP_URL}/?topup=1`)

    await page.waitForURL((url) => !url.searchParams.has('topup'), {
      timeout: 45_000,
    })
    await expect(topUpDialog(page)).toBeHidden()
  })
})
