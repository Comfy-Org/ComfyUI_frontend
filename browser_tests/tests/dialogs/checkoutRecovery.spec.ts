import type { BillingOperationPointer } from '@comfyorg/account-core/billing'
import type {
  BillingOpStatusResponse,
  BillingPlansResponse,
  BillingStatusResponse,
  ErrorResponse,
  PreviewSubscribeResponse,
} from '@comfyorg/ingest-types'
import {
  cloudAppExpect,
  cloudAppFixture as test,
  waitForCloudApp,
} from '@e2e/fixtures/cloudAppFixture'
import { createWorkspaceBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import { createPlan } from '@e2e/fixtures/data/billingPlans'
import { mockBilling } from '@e2e/fixtures/utils/cloudBillingMocks'
import { bootCloud, mockCloudBoot } from '@e2e/fixtures/utils/cloudBootMocks'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expectPlansLinkDialog } from '@e2e/fixtures/utils/platformPlans'
import { mockWorkspace, workspace } from '@e2e/fixtures/utils/workspaceMocks'
import { expect } from '@playwright/test'
import type { Page, Request } from '@playwright/test'

import type { PendingSubscriptionCheckout } from '@/platform/billing/utils/pendingSubscriptionCheckout'
import type { RemoteConfig } from '@/platform/remoteConfig/types'

/**
 * A redirect checkout persists its pending billing operation in sessionStorage
 * before leaving the app. On the next boot `resumePendingPricingFlow()`
 * reconciles that operation: a terminal failure reopens checkout for the
 * persisted selection, success stays silent, and an entry for another user or
 * workspace is dropped without reconciliation. Drives a raw `page` against
 * fully mocked endpoints, like the pricing deep-link spec.
 */
const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

const PENDING_CHECKOUT_STORAGE_KEY = 'comfy:pending-subscription-checkout'
const RECOVERY_OPERATION_ID = 'op-e2e-recover'

const BOOT_FEATURES = {
  billing_control_enabled: true,
} satisfies RemoteConfig
const BOOT_SETTINGS = {
  'Comfy.TutorialCompleted': true,
}

// ownerUid matches the mocked Firebase uid (CloudAuthHelper) and workspaceId
// the personal workspace the boot mocks resolve as active.
const PENDING_CREATOR_CHECKOUT = {
  operationId: RECOVERY_OPERATION_ID,
  workspaceId: workspace('personal', 'owner').id,
  ownerUid: 'test-user-e2e',
  selection: {
    planMode: 'personal',
    tierKey: 'creator',
    billingCycle: 'yearly',
  },
} satisfies Omit<PendingSubscriptionCheckout, 'attemptedAt'>

const CREATOR_ANNUAL_PLAN = createPlan({
  slug: 'creator-annual',
  tier: 'CREATOR',
  duration: 'ANNUAL',
  priceCents: 33_600,
  monthlyCredits: 7_400,
  maxSeats: 5,
})

const ACTIVE_STANDARD_STATUS = {
  is_active: true,
  subscription_status: 'active',
  subscription_tier: 'STANDARD',
  subscription_duration: 'ANNUAL',
  plan_slug: 'standard-annual',
  billing_status: 'paid',
  has_funds: true,
  renewal_date: '2099-02-20T00:00:00Z',
  ended_at: null,
  team_credit_stop: null,
  scheduled_change: null,
  next_charge: null,
  max_seats: 1,
  occupied_seats: 1,
} satisfies BillingStatusResponse

const NEW_CREATOR_SUBSCRIPTION = {
  allowed: true,
  transition_type: 'new_subscription',
  effective_at: '2026-07-21T00:00:00Z',
  is_immediate: true,
  cost_today_cents: 33_600,
  cost_next_period_cents: 33_600,
  credits_today_cents: CREATOR_ANNUAL_PLAN.credits_cents,
  credits_next_period_cents: CREATOR_ANNUAL_PLAN.credits_cents,
  new_plan: CREATOR_ANNUAL_PLAN,
} satisfies PreviewSubscribeResponse

const CREATOR_UPGRADE = {
  ...NEW_CREATOR_SUBSCRIPTION,
  transition_type: 'upgrade',
} satisfies PreviewSubscribeResponse

const FAILED_RECOVERY_OPERATION = {
  id: RECOVERY_OPERATION_ID,
  status: 'failed',
  error_message: 'Payment was not completed',
  started_at: '2026-07-20T00:00:00Z',
  completed_at: '2026-07-20T00:00:01Z',
} satisfies BillingOpStatusResponse

const SUCCEEDED_RECOVERY_OPERATION = {
  id: RECOVERY_OPERATION_ID,
  status: 'succeeded',
  started_at: '2026-07-20T00:00:00Z',
  completed_at: '2026-07-20T00:00:01Z',
} satisfies BillingOpStatusResponse

const PENDING_RECOVERY_OPERATION = {
  id: RECOVERY_OPERATION_ID,
  status: 'pending',
  action_url: 'https://pay.stripe.example/authorize/op-e2e-recover',
  started_at: '2026-07-20T00:00:00Z',
} satisfies BillingOpStatusResponse

// The recovery loader runs at the tail of GraphCanvas onMounted, so the boot
// chain must not throw before it: a missing settings subpath, prompt exec_info,
// queue status, or an unmocked asset endpoint each abort that chain.
async function mockGraphBootExtras(page: Page) {
  await page.route('**/api/settings/**', (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill(jsonRoute({}))
  })
  // Cloud always has assets enabled, so the unmocked asset endpoints would 403
  // and workflow restore would throw uncaught. One glob covers every shape boot
  // asks for: `/api/assets`, `?query`, `/seed`, `/<id>`.
  await page.route('**/api/assets**', (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill(jsonRoute({ assets: [], total: 0, has_more: false }))
  })
  await page.route('**/api/prompt', (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill(jsonRoute({ exec_info: { queue_remaining: 0 } }))
  })
  await page.route('**/api/queue', (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill(jsonRoute({ queue_running: [], queue_pending: [] }))
  })
}

async function setupCloudApp(page: Page) {
  await mockCloudBoot(page, {
    features: BOOT_FEATURES,
    settings: BOOT_SETTINGS,
  })
  await mockGraphBootExtras(page)
  const ws = workspace('personal', 'owner')
  await mockBilling(page, {
    billingCapabilities: createWorkspaceBillingCapabilities(ws),
  })
  await mockWorkspace(page, ws, [])
  await bootCloud(page)
}

async function seedPendingCheckout(
  page: Page,
  entry: Omit<PendingSubscriptionCheckout, 'attemptedAt'>,
) {
  const sdkPointer = {
    operationId: entry.operationId,
    kind: 'subscription',
    presentation: 'hosted',
    awaited: true,
  } satisfies Omit<BillingOperationPointer, 'attemptStartedAt'>
  await page.addInitScript(
    ({ key, seeded, sdkKey, sdkSeeded }) => {
      const attemptedAt = Date.now() - 60_000
      sessionStorage.setItem(key, JSON.stringify({ ...seeded, attemptedAt }))
      sessionStorage.setItem(
        sdkKey,
        JSON.stringify({ ...sdkSeeded, attemptStartedAt: attemptedAt }),
      )
    },
    {
      key: PENDING_CHECKOUT_STORAGE_KEY,
      seeded: entry,
      sdkKey: `comfy:billing:operation:${entry.ownerUid}:${entry.workspaceId}`,
      sdkSeeded: sdkPointer,
    },
  )
}

function refuseNewTabs(page: Page) {
  return page.addInitScript(() => {
    window.open = () => null
  })
}

function readPendingCheckout(page: Page) {
  return page.evaluate(
    (key) => sessionStorage.getItem(key),
    PENDING_CHECKOUT_STORAGE_KEY,
  )
}

function trackBillingOpRequests(page: Page) {
  const operationPollRequests: Request[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/billing/ops/')) {
      operationPollRequests.push(request)
    }
  })
  return operationPollRequests
}

const confirmPaymentHeading = (page: Page) =>
  page.getByRole('heading', { name: 'Confirm your payment' })

// GraphView posts a tab-count heartbeat on this channel once the graph emits
// `ready` — the boot milestone `waitForCloudApp` cannot see, since
// `window.app` is assigned before the URL-action loaders run.
async function trackGraphReadyHeartbeat(page: Page) {
  await page.addInitScript(() => {
    new BroadcastChannel('comfyui-tab-count').onmessage = () => {
      ;(
        window as unknown as { __graphReadyHeartbeat?: boolean }
      ).__graphReadyHeartbeat = true
    }
  })
}

function graphReadyHeartbeatSeen(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __graphReadyHeartbeat?: boolean })
        .__graphReadyHeartbeat === true,
  )
}

test.describe('Redirect checkout recovery', { tag: '@cloud' }, () => {
  test.describe('with billing_new_ux_enabled off', () => {
    test.use({ billingNewUx: false })

    async function failPendingCheckout(
      page: Page,
      preview: PreviewSubscribeResponse,
    ) {
      const subscribeRequests: Request[] = []
      const previewRequests: Request[] = []
      const operationPollRequests: Request[] = []
      await seedPendingCheckout(page, PENDING_CREATOR_CHECKOUT)
      await setupCloudApp(page)
      await page.route('**/api/billing/status', (route) =>
        route.fulfill(jsonRoute(ACTIVE_STANDARD_STATUS)),
      )
      await page.route('**/api/billing/plans', (route) =>
        route.fulfill(
          jsonRoute({
            plans: [CREATOR_ANNUAL_PLAN],
          } satisfies BillingPlansResponse),
        ),
      )
      await page.route('**/api/billing/preview-subscribe', (route) => {
        previewRequests.push(route.request())
        return route.fulfill(jsonRoute(preview))
      })
      await page.route('**/api/billing/subscribe', (route) => {
        subscribeRequests.push(route.request())
        return route.fulfill({
          ...jsonRoute({
            code: 'unexpected_subscribe',
            message: 'Recovered checkouts must not auto-subscribe',
          } satisfies ErrorResponse),
          status: 500,
        })
      })
      await page.route(
        `**/api/billing/ops/${RECOVERY_OPERATION_ID}`,
        (route) => {
          operationPollRequests.push(route.request())
          return route.fulfill(jsonRoute(FAILED_RECOVERY_OPERATION))
        },
      )
      await page.goto(APP_URL)
      return { subscribeRequests, previewRequests, operationPollRequests }
    }

    test('sends a failed first subscription to the Plans page', async ({
      page,
    }) => {
      const requests = await failPendingCheckout(page, NEW_CREATOR_SUBSCRIPTION)

      await expectPlansLinkDialog(page, "Your checkout didn't finish")
      expect(requests.operationPollRequests.length).toBeGreaterThan(0)
      expect(requests.subscribeRequests).toHaveLength(0)
      await expect.poll(() => readPendingCheckout(page)).toBeNull()
    })

    test('reopens checkout for the attempted plan when a plan change fails', async ({
      page,
    }) => {
      const requests = await failPendingCheckout(page, CREATOR_UPGRADE)

      await cloudAppExpect(
        page.getByRole('heading', { name: 'Confirm your upgrade' }),
      ).toBeVisible()
      expect(requests.previewRequests[0].postDataJSON()).toMatchObject({
        plan_slug: CREATOR_ANNUAL_PLAN.slug,
      })
      expect(requests.operationPollRequests.length).toBeGreaterThan(0)
      expect(requests.subscribeRequests).toHaveLength(0)
      await expect.poll(() => readPendingCheckout(page)).toBeNull()
    })
  })

  test.describe('with billing_new_ux_enabled on', () => {
    test.use({ billingNewUx: true })

    test('says the checkout did not finish and links to the Plans page when reconciliation fails', async ({
      page,
    }) => {
      await seedPendingCheckout(page, PENDING_CREATOR_CHECKOUT)
      await refuseNewTabs(page)
      await setupCloudApp(page)
      await page.route('**/api/billing/status', (route) =>
        route.fulfill(jsonRoute(ACTIVE_STANDARD_STATUS)),
      )
      await page.route('**/api/billing/plans', (route) =>
        route.fulfill(
          jsonRoute({
            plans: [CREATOR_ANNUAL_PLAN],
          } satisfies BillingPlansResponse),
        ),
      )
      await page.route(`**/api/billing/ops/${RECOVERY_OPERATION_ID}`, (route) =>
        route.fulfill(jsonRoute(FAILED_RECOVERY_OPERATION)),
      )

      await page.goto(APP_URL)

      const plansDialog = page.getByTestId('platform-plans-link-dialog')
      await cloudAppExpect(
        plansDialog.getByText("Your checkout didn't finish"),
      ).toBeVisible()
      await expect(
        plansDialog.getByText(
          'Open the Plans page to try again. Your browser blocked it from opening on its own.',
        ),
      ).toBeVisible()
      await expect(
        plansDialog.getByRole('link', { name: 'Open Plans page' }),
      ).toHaveAttribute('href', /\/profile\/billing\/plans/)
      await expect(confirmPaymentHeading(page)).toBeHidden()
      await expect.poll(() => readPendingCheckout(page)).toBeNull()
    })
  })

  test('stays silent when reconciliation succeeds', async ({ page }) => {
    const operationPollRequests: Request[] = []
    await seedPendingCheckout(page, PENDING_CREATOR_CHECKOUT)
    await setupCloudApp(page)
    await page.route(`**/api/billing/ops/${RECOVERY_OPERATION_ID}`, (route) => {
      operationPollRequests.push(route.request())
      return route.fulfill(jsonRoute(SUCCEEDED_RECOVERY_OPERATION))
    })

    await page.goto(APP_URL)

    await waitForCloudApp(page)
    await cloudAppExpect
      .poll(() => operationPollRequests.length)
      .toBeGreaterThan(0)
    await expect.poll(() => readPendingCheckout(page)).toBeNull()
    await expect(confirmPaymentHeading(page)).toBeHidden()
    await expect(
      page.getByRole('heading', { name: 'Choose a Plan' }),
    ).toBeHidden()
  })

  test('finishes booting while the recovered operation stays pending', async ({
    page,
  }) => {
    const operationPollRequests: Request[] = []
    await seedPendingCheckout(page, PENDING_CREATOR_CHECKOUT)
    await trackGraphReadyHeartbeat(page)
    await setupCloudApp(page)
    await page.route(`**/api/billing/ops/${RECOVERY_OPERATION_ID}`, (route) => {
      operationPollRequests.push(route.request())
      return route.fulfill(jsonRoute(PENDING_RECOVERY_OPERATION))
    })

    await page.goto(APP_URL)

    await waitForCloudApp(page)
    await cloudAppExpect
      .poll(() => operationPollRequests.length)
      .toBeGreaterThan(0)
    await cloudAppExpect.poll(() => graphReadyHeartbeatSeen(page)).toBe(true)
    expect(await readPendingCheckout(page)).not.toBeNull()
    await expect(confirmPaymentHeading(page)).toBeHidden()
    await expect(
      page.getByRole('heading', { name: 'Choose a Plan' }),
    ).toBeHidden()
  })

  test('drops an entry for another user without reconciling', async ({
    page,
  }) => {
    await seedPendingCheckout(page, {
      ...PENDING_CREATOR_CHECKOUT,
      ownerUid: 'someone-else',
    })
    await setupCloudApp(page)
    const operationPollRequests = trackBillingOpRequests(page)

    await page.goto(APP_URL)

    await waitForCloudApp(page)
    await cloudAppExpect.poll(() => readPendingCheckout(page)).toBeNull()
    expect(operationPollRequests).toHaveLength(0)
    await expect(confirmPaymentHeading(page)).toBeHidden()
    await expect(
      page.getByRole('heading', { name: 'Choose a Plan' }),
    ).toBeHidden()
  })
})
