import { mockCloudComfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import {
  DEFAULT_TEAM_MEMBERS,
  TEAM_MEMBER_WORKSPACE,
  TEAM_WORKSPACE,
} from '@e2e/fixtures/data/cloudWorkspace'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import {
  openedUrls,
  recordOpenedUrl,
} from '@e2e/fixtures/utils/recordOpenedUrl'
import { expect } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import type { WorkspaceWithRole } from '@/platform/workspace/api/workspaceApi'

type AddressStatus =
  | 'correction_required'
  | 'verified'
  | 'not_required'
  | 'unconfirmed'

const PROFILE_SESSION_URL = 'https://billing.stripe.com/p/session/e2e'
const TITLE = 'Update your billing address'
const ACTION = 'Update billing address'
const UPDATED = 'Your billing address is updated.'
const OPEN_FAILED = "Couldn't open your billing profile. Try again."

interface AddressScenario {
  page: Page
  workspace?: WorkspaceWithRole
  flagEnabled?: boolean
  statuses: AddressStatus[]
  session?: (route: Route) => Promise<void>
}

async function openBillingTab({
  page,
  workspace = TEAM_WORKSPACE,
  flagEnabled = true,
  statuses,
  session = (route) => route.fulfill(jsonRoute({ url: PROFILE_SESSION_URL })),
}: AddressScenario) {
  const billing = new CloudWorkspaceMockHelper(page)
  await billing.setup(DEFAULT_TEAM_MEMBERS, workspace)
  await recordOpenedUrl(page)
  await page.route('**/api/features', (route) =>
    route.fulfill(
      jsonRoute({
        billing_new_ux_enabled: true,
        unified_billing_settings: true,
        billing_address_correction_enabled: flagEnabled,
      }),
    ),
  )
  await page.route('**/api/billing/payment-methods', (route) =>
    route.fulfill(jsonRoute([])),
  )
  const queue = [...statuses]
  const statusReads: string[] = []
  await page.route('**/api/billing/address-status', (route) => {
    statusReads.push(route.request().url())
    const status = queue.length > 1 ? queue.shift() : queue[0]
    return route.fulfill(jsonRoute({ workspace_id: workspace.id, status }))
  })
  const sessionRequests: unknown[] = []
  await page.route('**/api/billing/billing-profile-session', (route) => {
    sessionRequests.push(route.request().postDataJSON())
    return session(route)
  })
  const content = await billing.openPlanAndCreditsSettings('Billing')
  return {
    content,
    banner: content.getByTestId('billing-banner-billingAddress'),
    statusReads,
    sessionRequests,
  }
}

async function returnFromStripe(page: Page) {
  await page.evaluate(() => {
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
  })
}

test.describe('Billing address correction banner', { tag: '@cloud' }, () => {
  test.beforeEach(() => test.setTimeout(60_000))

  test('reads nothing and shows no banner while the flag is off', async ({
    comfyPage,
  }) => {
    const { content, banner, statusReads } = await openBillingTab({
      page: comfyPage.page,
      flagEnabled: false,
      statuses: ['correction_required'],
    })

    await expect(
      content.getByText('Plan', { exact: false }).first(),
    ).toBeVisible()
    await expect(banner).toHaveCount(0)
    expect(statusReads).toEqual([])
  })

  test('shows the banner to an owner the server asks to correct the address', async ({
    comfyPage,
  }) => {
    const { banner } = await openBillingTab({
      page: comfyPage.page,
      statuses: ['correction_required'],
    })

    await expect(banner).toContainText(TITLE)
    await expect(banner.getByRole('button', { name: ACTION })).toBeVisible()
  })

  test('stacks the address fix full width under body text at the icon edge on a 390 px screen', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    const { banner } = await openBillingTab({
      page,
      statuses: ['correction_required'],
    })
    await page.setViewportSize({ width: 390, height: 844 })
    const fix = banner.getByRole('button', { name: ACTION })
    const icon = banner.getByTestId('billing-banner-icon')
    const body = banner.getByText(
      'We need a valid billing address to calculate tax on your next invoice.',
    )

    await expect(fix).toBeVisible()
    const [fixBox, bannerBox, iconBox, bodyBox] = await Promise.all(
      [fix, banner, icon, body].map((locator) => locator.boundingBox()),
    )
    expect(fixBox?.width).toBeGreaterThan((bannerBox?.width ?? 0) * 0.8)
    expect(bodyBox?.x).toBeCloseTo(iconBox?.x ?? -1, 0)
  })

  test('shows no banner to a member the server does not ask', async ({
    comfyPage,
  }) => {
    const { banner, statusReads } = await openBillingTab({
      page: comfyPage.page,
      workspace: TEAM_MEMBER_WORKSPACE,
      statuses: ['not_required'],
    })

    await expect.poll(() => statusReads.length).toBeGreaterThan(0)
    await expect(banner).toHaveCount(0)
  })

  for (const status of ['verified', 'unconfirmed'] as const) {
    test(`shows no banner to an owner when the server answers ${status}`, async ({
      comfyPage,
    }) => {
      const { content, banner, statusReads } = await openBillingTab({
        page: comfyPage.page,
        statuses: [status],
      })

      await expect(
        content.getByText('Plan', { exact: false }).first(),
      ).toBeVisible()
      await expect.poll(() => statusReads.length).toBeGreaterThan(0)
      await expect(banner).toHaveCount(0)
    })
  }

  test('opens a fresh Stripe session and confirms the update once the return read is verified', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    const { banner, sessionRequests } = await openBillingTab({
      page,
      statuses: ['correction_required', 'verified'],
    })

    await banner.getByRole('button', { name: ACTION }).click()

    await expect.poll(() => openedUrls(page)).toEqual([PROFILE_SESSION_URL])
    expect(sessionRequests).toEqual([
      {
        workspace_id: TEAM_WORKSPACE.id,
        return_url: expect.stringContaining(
          `?settings=plan-credits&workspace=${TEAM_WORKSPACE.id}`,
        ),
      },
    ])

    await returnFromStripe(page)

    await expect(page.getByTestId('toast').getByText(UPDATED)).toBeVisible()
    await expect(banner).toHaveCount(0)
  })

  test('keeps the banner without success when the return read is unconfirmed', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    const { banner, statusReads } = await openBillingTab({
      page,
      statuses: ['correction_required', 'unconfirmed'],
    })

    await banner.getByRole('button', { name: ACTION }).click()
    await expect.poll(() => openedUrls(page)).toEqual([PROFILE_SESSION_URL])
    const readsBeforeReturn = statusReads.length
    await returnFromStripe(page)

    await expect
      .poll(() => statusReads.length)
      .toBeGreaterThan(readsBeforeReturn)
    await expect(banner).toContainText(TITLE)
    await expect(page.getByTestId('toast').getByText(UPDATED)).toHaveCount(0)
  })

  test('re-reads the address status after a 403 refusal and follows the new answer', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    const { banner, statusReads, sessionRequests } = await openBillingTab({
      page,
      statuses: ['correction_required', 'not_required'],
      session: (route) =>
        route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: '{}',
        }),
    })

    await banner.getByRole('button', { name: ACTION }).click()

    await expect(page.getByTestId('toast').getByText(OPEN_FAILED)).toBeVisible()
    await expect.poll(() => statusReads.length).toBe(2)
    await expect(banner).toHaveCount(0)
    expect(sessionRequests).toHaveLength(1)
    expect(await openedUrls(page)).toEqual([])
  })
})
