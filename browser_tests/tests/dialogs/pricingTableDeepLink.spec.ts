import type {
  BillingBalanceResponse,
  BillingOpStatusResponse,
  BillingPlansResponse,
  BillingStatusResponse,
  ErrorResponse,
  PreviewSubscribeResponse,
  SubscribeResponse,
  TeamCreditStops,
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
import { keepPricingTableInApp } from '@e2e/fixtures/utils/platformPlans'
import { allowPopups } from '@e2e/fixtures/utils/recordOpenedUrl'
import { returnToTab } from '@e2e/fixtures/utils/returnToTab'
import {
  member,
  mockWorkspace,
  workspace,
} from '@e2e/fixtures/utils/workspaceMocks'
import { expect } from '@playwright/test'
import type { Page, Request } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'
import type {
  Member,
  WorkspaceWithRole,
} from '@/platform/workspace/api/workspaceApi'

/**
 * The `?pricing=` deep link opens the pricing table on app load, gated to the
 * billing-management capability. Drives a raw `page` so the
 * cloud app boots against fully mocked endpoints, like the survey-gate spec.
 */
const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

const SELF_EMAIL = 'e2e@test.comfy.org'

const BOOT_FEATURES = {
  billing_control_enabled: true,
} satisfies RemoteConfig
const BOOT_SETTINGS = {
  'Comfy.TutorialCompleted': true,
}

const CREATOR_ANNUAL_PLAN = createPlan({
  slug: 'creator-annual',
  tier: 'CREATOR',
  duration: 'ANNUAL',
  priceCents: 33_600,
  monthlyCredits: 7_400,
  maxSeats: 5,
})

const STANDARD_ANNUAL_PLAN = createPlan({
  slug: 'standard-annual',
  tier: 'STANDARD',
  duration: 'ANNUAL',
  priceCents: 19_200,
  monthlyCredits: 4_200,
})

const PRO_ANNUAL_PLAN = createPlan({
  slug: 'pro-annual',
  tier: 'PRO',
  duration: 'ANNUAL',
  priceCents: 96_000,
  monthlyCredits: 21_100,
})

const PERSONAL_ANNUAL_PLANS = {
  plans: [STANDARD_ANNUAL_PLAN, CREATOR_ANNUAL_PLAN, PRO_ANNUAL_PLAN],
} satisfies BillingPlansResponse

const ACTIVE_TEAM_STATUS = {
  is_active: true,
  subscription_status: 'active',
  subscription_tier: 'TEAM',
  subscription_duration: 'ANNUAL',
  plan_slug: 'team_per_credit_annual',
  billing_status: 'paid',
  has_funds: true,
  renewal_date: '2099-02-20T00:00:00Z',
  ended_at: null,
  team_credit_stop: {
    id: 'team_700',
    credits_monthly: 147_700,
    stop_usd: 700,
  },
  scheduled_change: null,
  next_charge: null,
  max_seats: 5,
  occupied_seats: 1,
} satisfies BillingStatusResponse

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

const ACTIVE_CREATOR_STATUS = {
  ...ACTIVE_STANDARD_STATUS,
  subscription_tier: 'CREATOR',
  plan_slug: 'creator-annual',
} satisfies BillingStatusResponse

const BILLING_BALANCE = {
  amount_micros: 0,
  currency: 'USD',
} satisfies BillingBalanceResponse

const CURRENT_PLAN = { action: 'none', denied_reason: 'same_plan' } as const

const TEAM_WITH_CREATOR_PLANS = {
  current_plan_slug: 'team_per_credit_annual',
  plans: [{ ...CREATOR_ANNUAL_PLAN, action: 'downgrade' }],
} satisfies BillingPlansResponse

const STANDARD_WITH_CREATOR_PLANS = {
  current_plan_slug: 'standard-annual',
  plans: [
    { ...STANDARD_ANNUAL_PLAN, ...CURRENT_PLAN },
    { ...CREATOR_ANNUAL_PLAN, action: 'change' },
  ],
} satisfies BillingPlansResponse

const CREATOR_WITH_CREATOR_PLANS = {
  current_plan_slug: 'creator-annual',
  plans: [
    { ...STANDARD_ANNUAL_PLAN, action: 'downgrade' },
    { ...CREATOR_ANNUAL_PLAN, ...CURRENT_PLAN },
  ],
} satisfies BillingPlansResponse

const TEAM_CREDIT_STOPS = {
  default_stop_index: 2,
  stops: [
    {
      id: 'team_200',
      credits: 42_200,
      monthly: {
        action: 'subscribe',
        list_price_cents: 20_000,
        price_cents: 20_000,
        period_charge_cents: 20_000,
      },
      yearly: {
        action: 'subscribe',
        list_price_cents: 20_000,
        price_cents: 20_000,
        period_charge_cents: 240_000,
      },
    },
    {
      id: 'team_400',
      credits: 84_400,
      monthly: {
        action: 'subscribe',
        list_price_cents: 40_000,
        price_cents: 39_000,
        period_charge_cents: 39_000,
      },
      yearly: {
        action: 'subscribe',
        list_price_cents: 40_000,
        price_cents: 38_000,
        period_charge_cents: 456_000,
      },
    },
    {
      id: 'team_700',
      credits: 147_700,
      monthly: {
        action: 'subscribe',
        list_price_cents: 70_000,
        price_cents: 66_500,
        period_charge_cents: 66_500,
      },
      yearly: {
        action: 'subscribe',
        list_price_cents: 70_000,
        price_cents: 63_000,
        period_charge_cents: 756_000,
      },
    },
    {
      id: 'team_1400',
      credits: 295_400,
      monthly: {
        action: 'subscribe',
        list_price_cents: 140_000,
        price_cents: 129_500,
        period_charge_cents: 129_500,
      },
      yearly: {
        action: 'subscribe',
        list_price_cents: 140_000,
        price_cents: 119_000,
        period_charge_cents: 1_428_000,
      },
    },
    {
      id: 'team_2500',
      credits: 527_500,
      monthly: {
        action: 'subscribe',
        list_price_cents: 250_000,
        price_cents: 225_000,
        period_charge_cents: 225_000,
      },
      yearly: {
        action: 'subscribe',
        list_price_cents: 250_000,
        price_cents: 200_000,
        period_charge_cents: 2_400_000,
      },
    },
  ],
} satisfies TeamCreditStops

const TEAM_CATALOG_PLANS = {
  plans: [],
  team_credit_stops: TEAM_CREDIT_STOPS,
} satisfies BillingPlansResponse

const TEAM_SUBSCRIBED_RESPONSE = {
  billing_op_id: 'team-deep-link',
  status: 'subscribed',
  effective_at: '2026-07-21T00:00:00Z',
} satisfies SubscribeResponse

const TEAM_ANNUAL_PLAN = createPlan({
  slug: 'team_per_credit_annual',
  tier: 'TEAM',
  duration: 'ANNUAL',
  priceCents: 756_000,
  monthlyCredits: 147_700,
  maxSeats: 100,
})

const TEAM_MONTHLY_PLAN = createPlan({
  slug: 'team_per_credit_monthly',
  tier: 'TEAM',
  duration: 'MONTHLY',
  priceCents: 39_000,
  monthlyCredits: 84_400,
  maxSeats: 100,
})

const NEW_TEAM_ANNUAL_SUBSCRIPTION = {
  allowed: true,
  transition_type: 'new_subscription',
  effective_at: '2026-07-21T00:00:00Z',
  is_immediate: true,
  cost_today_cents: 756_000,
  cost_next_period_cents: 756_000,
  credits_today_cents: TEAM_ANNUAL_PLAN.credits_cents,
  credits_next_period_cents: TEAM_ANNUAL_PLAN.credits_cents,
  new_plan: TEAM_ANNUAL_PLAN,
} satisfies PreviewSubscribeResponse

const NEW_TEAM_MONTHLY_SUBSCRIPTION = {
  allowed: true,
  transition_type: 'new_subscription',
  effective_at: '2026-07-21T00:00:00Z',
  is_immediate: true,
  cost_today_cents: 39_000,
  cost_next_period_cents: 39_000,
  credits_today_cents: TEAM_MONTHLY_PLAN.credits_cents,
  credits_next_period_cents: TEAM_MONTHLY_PLAN.credits_cents,
  new_plan: TEAM_MONTHLY_PLAN,
} satisfies PreviewSubscribeResponse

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

const SCHEDULED_CREATOR_DOWNGRADE = {
  allowed: true,
  transition_type: 'downgrade',
  effective_at: '2099-02-20T00:00:00Z',
  is_immediate: false,
  cost_today_cents: 0,
  cost_next_period_cents: 33_600,
  credits_today_cents: 0,
  credits_next_period_cents: CREATOR_ANNUAL_PLAN.credits_cents,
  new_plan: {
    ...CREATOR_ANNUAL_PLAN,
    seat_summary: CREATOR_ANNUAL_PLAN.seat_summary,
  },
} satisfies PreviewSubscribeResponse

const SUBSCRIBED_RESPONSE = {
  billing_op_id: 'existing-creator-downgrade',
  status: 'subscribed',
  effective_at: '2099-02-20T00:00:00Z',
} satisfies SubscribeResponse

const IMMEDIATE_CREATOR_UPGRADE = {
  allowed: true,
  transition_type: 'upgrade',
  effective_at: '2026-07-20T00:00:00Z',
  is_immediate: true,
  cost_today_cents: 14_400,
  cost_next_period_cents: 33_600,
  credits_today_cents:
    CREATOR_ANNUAL_PLAN.credits_cents - STANDARD_ANNUAL_PLAN.credits_cents,
  credits_next_period_cents: CREATOR_ANNUAL_PLAN.credits_cents,
  current_plan: {
    slug: STANDARD_ANNUAL_PLAN.slug,
    tier: STANDARD_ANNUAL_PLAN.tier,
    duration: STANDARD_ANNUAL_PLAN.duration,
    price_cents: STANDARD_ANNUAL_PLAN.price_cents,
    credits_cents: STANDARD_ANNUAL_PLAN.credits_cents,
    seat_summary: STANDARD_ANNUAL_PLAN.seat_summary,
    period_end: '2026-07-20T00:00:00Z',
  },
  new_plan: {
    slug: CREATOR_ANNUAL_PLAN.slug,
    tier: CREATOR_ANNUAL_PLAN.tier,
    duration: CREATOR_ANNUAL_PLAN.duration,
    price_cents: CREATOR_ANNUAL_PLAN.price_cents,
    credits_cents: CREATOR_ANNUAL_PLAN.credits_cents,
    seat_summary: CREATOR_ANNUAL_PLAN.seat_summary,
  },
} satisfies PreviewSubscribeResponse

const IMMEDIATE_SUBSCRIBED_RESPONSE = {
  billing_op_id: 'creator-upgrade',
  status: 'subscribed',
  effective_at: '2026-07-20T00:00:00Z',
} satisfies SubscribeResponse

function settledOperation(
  response: SubscribeResponse,
): BillingOpStatusResponse {
  return {
    id: response.billing_op_id,
    status: 'succeeded',
    started_at: '2026-07-20T00:00:00Z',
    completed_at: '2026-07-20T00:00:01Z',
  }
}

const PAYMENT_METHOD_REQUIRED_RESPONSE = {
  billing_op_id: 'creator-downgrade-payment-method',
  status: 'needs_payment_method',
  payment_method_url: 'https://pay.test/method',
} satisfies SubscribeResponse

const PAYMENT_METHOD_URL_MISSING_RESPONSE = {
  billing_op_id: 'creator-payment-method-url-missing',
  status: 'needs_payment_method',
} satisfies SubscribeResponse

const RETRIED_SUBSCRIPTION_OPERATION_ID = 'retried-subscription'
const RETRIED_SUBSCRIPTION_ACTION_URL =
  'https://verify.example/retried-subscription'

const RETRIED_SUBSCRIPTION_RESPONSE = {
  billing_op_id: RETRIED_SUBSCRIPTION_OPERATION_ID,
  status: 'needs_payment_method',
  payment_method_url: 'https://pay.test/retried-subscription',
} satisfies SubscribeResponse

const RETRIED_SUBSCRIPTION_OPERATION = {
  id: RETRIED_SUBSCRIPTION_OPERATION_ID,
  status: 'pending',
  started_at: '2026-07-30T00:00:00Z',
} satisfies BillingOpStatusResponse

const AWAITING_PAYMENT_METHOD_OPERATION = {
  id: PAYMENT_METHOD_REQUIRED_RESPONSE.billing_op_id,
  status: 'pending',
  phase: 'awaiting_payment_method',
  started_at: '2026-07-20T00:00:00Z',
} satisfies BillingOpStatusResponse

const PAID_OPERATION = {
  id: PAYMENT_METHOD_REQUIRED_RESPONSE.billing_op_id,
  status: 'succeeded',
  started_at: '2026-07-20T00:00:00Z',
  completed_at: '2026-07-20T00:00:30Z',
} satisfies BillingOpStatusResponse

const RECOVERED_3DS_OPERATION_ID = 'recovered-3ds-subscription'
const RECOVERED_3DS_ACTION_URL = 'https://verify.example/3ds-session'

const RECOVERED_3DS_STATUS = {
  ...ACTIVE_TEAM_STATUS,
  billing_status: 'pending_payment',
  pending_billing_op_id: RECOVERED_3DS_OPERATION_ID,
  action_url: RECOVERED_3DS_ACTION_URL,
} satisfies BillingStatusResponse

const RECOVERED_3DS_OPERATION = {
  id: RECOVERED_3DS_OPERATION_ID,
  status: 'pending',
  started_at: '2026-07-20T00:00:00Z',
  action_url: RECOVERED_3DS_ACTION_URL,
} satisfies BillingOpStatusResponse

const TRANSIENT_STATUS_ERROR = {
  code: 'billing_status_unavailable',
  message: 'Billing status is temporarily unavailable',
} satisfies ErrorResponse

// The deep-link loader runs at the tail of GraphCanvas onMounted, so the boot
// chain must not throw before it: a missing settings subpath, prompt exec_info,
// queue status, or an unmocked asset endpoint each abort that chain.
async function mockGraphBootExtras(page: Page) {
  // Boot only reads these; fall back on any write so an unexpected POST/PUT
  // surfaces instead of being masked by a blanket 200.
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

async function setupCloudApp(
  page: Page,
  ws: WorkspaceWithRole,
  members: Member[],
) {
  await mockCloudBoot(page, {
    features: BOOT_FEATURES,
    settings: BOOT_SETTINGS,
  })
  await mockGraphBootExtras(page)
  await mockBilling(page, {
    workspaceId: ws.id,
    billingCapabilities: createWorkspaceBillingCapabilities(ws),
  })
  await mockWorkspace(page, ws, members)
  await keepPricingTableInApp(page)
  await bootCloud(page)
}

async function mockScheduledCreatorDowngrade(page: Page) {
  const subscribeRequests: Request[] = []
  const statusRefreshRequests: Request[] = []
  const balanceRefreshRequests: Request[] = []
  let subscribeCompleted = false

  await page.route('**/api/billing/status', (route) => {
    if (subscribeCompleted) statusRefreshRequests.push(route.request())
    return route.fulfill(jsonRoute(ACTIVE_TEAM_STATUS))
  })
  await page.route('**/api/billing/balance', (route) => {
    if (subscribeCompleted) balanceRefreshRequests.push(route.request())
    return route.fulfill(jsonRoute(BILLING_BALANCE))
  })
  await page.route('**/api/billing/plans', (route) =>
    route.fulfill(jsonRoute(TEAM_WITH_CREATOR_PLANS)),
  )
  await page.route('**/api/billing/preview-subscribe', (route) =>
    route.fulfill(jsonRoute(SCHEDULED_CREATOR_DOWNGRADE)),
  )
  await page.route('**/api/billing/subscribe', (route) => {
    subscribeRequests.push(route.request())
    subscribeCompleted = true
    return route.fulfill(jsonRoute(SUBSCRIBED_RESPONSE))
  })
  await page.route(
    `**/api/billing/ops/${SUBSCRIBED_RESPONSE.billing_op_id}`,
    (route) => route.fulfill(jsonRoute(settledOperation(SUBSCRIBED_RESPONSE))),
  )

  return {
    subscribeRequests,
    statusRefreshRequests,
    balanceRefreshRequests,
  }
}

async function mockImmediateCreatorUpgradeWithTransientStatusFailure(
  page: Page,
) {
  const subscribeRequests: Request[] = []
  const statusRefreshRequests: Request[] = []
  let subscribeCompleted = false

  await page.route('**/api/billing/status', (route) => {
    if (!subscribeCompleted) {
      return route.fulfill(jsonRoute(ACTIVE_STANDARD_STATUS))
    }

    statusRefreshRequests.push(route.request())
    if (statusRefreshRequests.length === 1) {
      return route.fulfill({
        ...jsonRoute(TRANSIENT_STATUS_ERROR),
        status: 500,
      })
    }
    return route.fulfill(jsonRoute(ACTIVE_CREATOR_STATUS))
  })
  await page.route('**/api/billing/balance', (route) =>
    route.fulfill(jsonRoute(BILLING_BALANCE)),
  )
  await page.route('**/api/billing/plans', (route) =>
    route.fulfill(
      jsonRoute(
        subscribeCompleted
          ? CREATOR_WITH_CREATOR_PLANS
          : STANDARD_WITH_CREATOR_PLANS,
      ),
    ),
  )
  await page.route('**/api/billing/preview-subscribe', (route) =>
    route.fulfill(jsonRoute(IMMEDIATE_CREATOR_UPGRADE)),
  )
  await page.route('**/api/billing/subscribe', (route) => {
    subscribeRequests.push(route.request())
    subscribeCompleted = true
    return route.fulfill(jsonRoute(IMMEDIATE_SUBSCRIBED_RESPONSE))
  })
  await page.route(
    `**/api/billing/ops/${IMMEDIATE_SUBSCRIBED_RESPONSE.billing_op_id}`,
    (route) =>
      route.fulfill(jsonRoute(settledOperation(IMMEDIATE_SUBSCRIBED_RESPONSE))),
  )

  return { subscribeRequests, statusRefreshRequests }
}

async function mockPopupBlockedCreatorDowngrade(page: Page) {
  const subscribeRequests: Request[] = []
  const statusRefreshRequests: Request[] = []
  const balanceRefreshRequests: Request[] = []
  let subscribeCompleted = false
  let paymentCompleted = false

  await page.route('**/api/billing/status', (route) => {
    if (subscribeCompleted) statusRefreshRequests.push(route.request())
    return route.fulfill(jsonRoute(ACTIVE_TEAM_STATUS))
  })
  await page.route('**/api/billing/balance', (route) => {
    if (subscribeCompleted) balanceRefreshRequests.push(route.request())
    return route.fulfill(jsonRoute(BILLING_BALANCE))
  })
  await page.route('**/api/billing/plans', (route) =>
    route.fulfill(jsonRoute(TEAM_WITH_CREATOR_PLANS)),
  )
  await page.route('**/api/billing/preview-subscribe', (route) =>
    route.fulfill(jsonRoute(SCHEDULED_CREATOR_DOWNGRADE)),
  )
  await page.route('**/api/billing/subscribe', (route) => {
    subscribeRequests.push(route.request())
    subscribeCompleted = true
    return route.fulfill(jsonRoute(PAYMENT_METHOD_REQUIRED_RESPONSE))
  })
  await page.route(
    `**/api/billing/ops/${PAYMENT_METHOD_REQUIRED_RESPONSE.billing_op_id}`,
    (route) =>
      route.fulfill(
        jsonRoute(
          paymentCompleted ? PAID_OPERATION : AWAITING_PAYMENT_METHOD_OPERATION,
        ),
      ),
  )

  return {
    subscribeRequests,
    statusRefreshRequests,
    balanceRefreshRequests,
    completePayment: () => {
      paymentCompleted = true
    },
  }
}

async function mockRecovered3dsSubscription(page: Page) {
  const statusRequests: Request[] = []
  const operationPollRequests: Request[] = []
  const subscribeRequests: Request[] = []

  await page.route('**/api/billing/status', (route) => {
    statusRequests.push(route.request())
    return route.fulfill(jsonRoute(RECOVERED_3DS_STATUS))
  })
  await page.route(
    `**/api/billing/ops/${RECOVERED_3DS_OPERATION_ID}`,
    (route) => {
      operationPollRequests.push(route.request())
      return route.fulfill(jsonRoute(RECOVERED_3DS_OPERATION))
    },
  )
  await page.route('**/api/billing/subscribe', (route) => {
    subscribeRequests.push(route.request())
    return route.fulfill({
      ...jsonRoute({
        code: 'unexpected_subscribe',
        message: 'Recovered operations must not resubscribe',
      } satisfies ErrorResponse),
      status: 500,
    })
  })

  return { statusRequests, operationPollRequests, subscribeRequests }
}

const pricingHeading = (page: Page) =>
  page.getByRole('heading', { name: 'Choose a Plan' })

const SUBSCRIPTION_IN_PROGRESS_DETAIL =
  'Another subscription change is already in progress'

test.describe('Pricing table deep link', { tag: '@cloud' }, () => {
  test('opens the pricing table for a personal owner', async ({ page }) => {
    await setupCloudApp(page, workspace('personal', 'owner'), [])

    await page.goto(`${APP_URL}/?pricing=1`)

    await cloudAppExpect(pricingHeading(page)).toBeVisible()
    await expect(page).not.toHaveURL(/[?&]pricing=/)
  })

  test('keeps an error toast dismissable over the open dialog', async ({
    page,
    toast,
  }) => {
    await setupCloudApp(page, workspace('personal', 'owner'), [])

    await page.goto(`${APP_URL}/?pricing=1`)
    await cloudAppExpect(pricingHeading(page)).toBeVisible()
    await page.evaluate((detail) => {
      window.app!.extensionManager.toast.error('Error', {
        description: detail,
        duration: 30_000,
      })
    }, SUBSCRIPTION_IN_PROGRESS_DETAIL)

    const errorToast = toast.toastErrors.filter({
      hasText: SUBSCRIPTION_IN_PROGRESS_DETAIL,
    })
    await expect(errorToast).toBeVisible()
    await toast.dismiss(errorToast)

    await expect(errorToast).toHaveCount(0)
    await expect(pricingHeading(page)).toBeVisible()
  })

  test('shows the yearly credit allotment on the personal plan cards, not the catalog cents', async ({
    page,
  }) => {
    await setupCloudApp(page, workspace('personal', 'owner'), [])
    await page.route('**/api/billing/plans', (route) =>
      route.fulfill(jsonRoute(PERSONAL_ANNUAL_PLANS)),
    )

    await page.goto(`${APP_URL}/?pricing=1`)

    await cloudAppExpect(pricingHeading(page)).toBeVisible()
    for (const credits of ['50,400', '88,800', '253,200']) {
      await expect(page.getByText(credits, { exact: true })).toBeVisible()
    }
    for (const catalogFigure of ['23,887', '42,086', '50,402', '88,801']) {
      await expect(page.getByText(catalogFigure, { exact: true })).toBeHidden()
    }
  })

  test('opens on the Team tab for ?pricing=team', async ({ page }) => {
    await setupCloudApp(page, workspace('personal', 'owner'), [])

    await page.goto(`${APP_URL}/?pricing=team`)

    await cloudAppExpect(pricingHeading(page)).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'For Teams' }),
    ).toHaveAttribute('aria-pressed', 'true')
  })

  test('opens for a team original owner', async ({ page }) => {
    await setupCloudApp(page, workspace('team', 'owner'), [
      member({ email: SELF_EMAIL, role: 'owner', is_original_owner: true }),
    ])

    await page.goto(`${APP_URL}/?pricing=1`)

    await cloudAppExpect(pricingHeading(page)).toBeVisible()
  })

  test('is a silent no-op for a team member', async ({ page }) => {
    await setupCloudApp(page, workspace('team', 'member'), [
      member({
        email: 'creator@test.comfy.org',
        role: 'owner',
        is_original_owner: true,
      }),
      member({ email: SELF_EMAIL, role: 'member' }),
    ])

    await page.goto(`${APP_URL}/?pricing=1`)

    await waitForCloudApp(page)
    await expect(page).not.toHaveURL(/[?&]pricing=/)
    await expect(pricingHeading(page)).toBeHidden()
  })

  test('opens a selected personal plan for an owner without subscribing', async ({
    page,
  }) => {
    const subscribeRequests: Request[] = []
    await setupCloudApp(page, workspace('personal', 'owner'), [])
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
    await page.route('**/api/billing/preview-subscribe', (route) =>
      route.fulfill(jsonRoute(NEW_CREATOR_SUBSCRIPTION)),
    )
    await page.route('**/api/billing/subscribe', (route) => {
      subscribeRequests.push(route.request())
      return route.fulfill(jsonRoute(IMMEDIATE_SUBSCRIBED_RESPONSE))
    })

    await page.goto(`${APP_URL}/?pricing=creator&cycle=yearly`)

    await cloudAppExpect(
      page.getByRole('heading', { name: 'Confirm your payment' }),
    ).toBeVisible()
    expect(subscribeRequests).toHaveLength(0)
    await expect(page).not.toHaveURL(/[?&](pricing|cycle)=/)
  })

  test.describe('when checkout has no payment method URL', () => {
    let operationPollRequests: Request[]

    test.beforeEach(async ({ page }) => {
      operationPollRequests = []
      await page.addInitScript(() => {
        window.open = () => {
          sessionStorage.setItem('unexpected-payment-popup', 'opened')
          return null
        }
      })
      await setupCloudApp(page, workspace('personal', 'owner'), [])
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
      await page.route('**/api/billing/preview-subscribe', (route) =>
        route.fulfill(jsonRoute(NEW_CREATOR_SUBSCRIPTION)),
      )
      await page.route('**/api/billing/subscribe', (route) =>
        route.fulfill(jsonRoute(PAYMENT_METHOD_URL_MISSING_RESPONSE)),
      )
      await page.route('**/api/billing/ops/**', (route) => {
        operationPollRequests.push(route.request())
        return route.fulfill(
          jsonRoute({
            id: PAYMENT_METHOD_URL_MISSING_RESPONSE.billing_op_id,
            status: 'failed',
            error_message: 'Payment page was not opened',
            started_at: '2026-07-20T00:00:00Z',
            completed_at: '2026-07-20T00:00:01Z',
          } satisfies BillingOpStatusResponse),
        )
      })
    })

    test('rejects checkout without adopting the operation', async ({
      page,
      toast,
    }) => {
      await page.goto(`${APP_URL}/?pricing=creator&cycle=yearly`)
      await cloudAppExpect(
        page.getByRole('heading', { name: 'Confirm your payment' }),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Subscribe to Creator' }).click()

      await expect(
        toast.toastErrors.filter({
          hasText: "We couldn't update your subscription. Please try again.",
        }),
      ).toBeVisible()
      await expect
        .poll(() =>
          page.evaluate(() =>
            sessionStorage.getItem('comfy:pending-subscription-checkout'),
          ),
        )
        .toBeNull()
      expect(operationPollRequests).toHaveLength(0)
      expect(
        await page.evaluate(() =>
          sessionStorage.getItem('unexpected-payment-popup'),
        ),
      ).toBeNull()
    })
  })

  test('restores pending checkout when retrying a timed-out operation', async ({
    page,
    toast,
  }) => {
    const subscribeRequests: Request[] = []
    const operationPollRequests: Request[] = []
    await page.addInitScript(() => {
      window.open = () => window
    })
    await setupCloudApp(page, workspace('personal', 'owner'), [])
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
    await page.route('**/api/billing/preview-subscribe', (route) =>
      route.fulfill(jsonRoute(NEW_CREATOR_SUBSCRIPTION)),
    )
    await page.route('**/api/billing/subscribe', (route) => {
      subscribeRequests.push(route.request())
      return route.fulfill(jsonRoute(RETRIED_SUBSCRIPTION_RESPONSE))
    })
    await page.route(
      `**/api/billing/ops/${RETRIED_SUBSCRIPTION_OPERATION_ID}`,
      (route) => {
        operationPollRequests.push(route.request())
        return route.fulfill(
          jsonRoute({
            ...RETRIED_SUBSCRIPTION_OPERATION,
            ...(subscribeRequests.length > 1 && {
              action_url: RETRIED_SUBSCRIPTION_ACTION_URL,
            }),
          } satisfies BillingOpStatusResponse),
        )
      },
    )

    await page.clock.install({ time: new Date('2026-07-30T00:00:00Z') })
    await page.goto(`${APP_URL}/?pricing=creator&cycle=yearly`)

    const subscribeButton = page.getByRole('button', {
      name: 'Subscribe to Creator',
    })
    const backButton = page.getByRole('button', { name: 'Back', exact: true })
    await cloudAppExpect(subscribeButton).toBeVisible()
    await subscribeButton.click()
    await expect.poll(() => subscribeRequests.length).toBe(1)
    await expect.poll(() => operationPollRequests.length).toBeGreaterThan(0)
    await expect(backButton).toBeDisabled()

    await page.clock.fastForward(23 * 60 * 60_000 + 1)

    await expect(backButton).toBeEnabled()
    await expect(
      toast.withText('Subscription verification timed out'),
    ).toBeVisible()
    const pollCountAfterTimeout = operationPollRequests.length

    await subscribeButton.click()

    await expect.poll(() => subscribeRequests.length).toBe(2)
    await expect(backButton).toBeDisabled()
    await expect
      .poll(() => operationPollRequests.length)
      .toBeGreaterThan(pollCountAfterTimeout)
    await expect(
      page.getByRole('button', { name: 'Complete verification' }),
    ).toBeVisible()
  })

  test('cleans orphaned pricing params without opening the table', async ({
    page,
  }) => {
    await setupCloudApp(page, workspace('personal', 'owner'), [])

    await page.goto(`${APP_URL}/?keep=1&stop=team_700&cycle=yearly`)

    await waitForCloudApp(page)
    await expect(page).toHaveURL(/[?&]keep=1(?:&|$)/)
    await expect(page).not.toHaveURL(/[?&](pricing|stop|cycle)=/)
    await expect(pricingHeading(page)).toBeHidden()
  })

  test('denies a selected personal plan for a member', async ({ page }) => {
    await setupCloudApp(page, workspace('team', 'member'), [
      member({
        email: 'creator@test.comfy.org',
        role: 'owner',
        is_original_owner: true,
      }),
      member({ email: SELF_EMAIL, role: 'member' }),
    ])

    await page.goto(`${APP_URL}/?keep=1&pricing=creator&cycle=yearly`)

    await waitForCloudApp(page)
    await expect(page).toHaveURL(/[?&]keep=1(?:&|$)/)
    await expect(page).not.toHaveURL(/[?&](pricing|cycle)=/)
    await expect(
      page.getByRole('heading', { name: 'Confirm your payment' }),
    ).toBeHidden()
  })

  test('opens a catalog-resolved Team stop and only subscribes after confirm', async ({
    page,
  }) => {
    const subscribeRequests: Request[] = []
    await setupCloudApp(page, workspace('team', 'owner'), [
      member({ email: SELF_EMAIL, role: 'owner', is_original_owner: true }),
    ])
    await page.route('**/api/billing/plans', (route) =>
      route.fulfill(jsonRoute(TEAM_CATALOG_PLANS)),
    )
    await page.route('**/api/billing/preview-subscribe', (route) =>
      route.fulfill(jsonRoute(NEW_TEAM_ANNUAL_SUBSCRIPTION)),
    )
    await page.route('**/api/billing/subscribe', (route) => {
      subscribeRequests.push(route.request())
      return route.fulfill(jsonRoute(TEAM_SUBSCRIBED_RESPONSE))
    })

    await page.goto(
      `${APP_URL}/?keep=1&pricing=team&stop=team_700&cycle=yearly`,
    )

    await cloudAppExpect(
      page.getByRole('heading', { name: 'Confirm your payment' }),
    ).toBeVisible()
    const confirmationDialog = page.getByRole('dialog')
    await expect(
      confirmationDialog.getByText('$630', { exact: true }).last(),
    ).toBeVisible()
    await expect(
      // `.last()`: the yearly figure now also renders in the embedded
      // PricingTableWorkspace behind the dialog (previously it showed the
      // monthly amount), so scope to the confirm summary like the `$630`
      // assertion above.
      confirmationDialog.getByText('1,772,400', { exact: true }).last(),
    ).toBeVisible()
    expect(subscribeRequests).toHaveLength(0)
    await expect(page).toHaveURL(/[?&]keep=1(?:&|$)/)
    await expect(page).not.toHaveURL(/[?&](pricing|stop|cycle)=/)

    await page.getByRole('button', { name: 'Subscribe to Team Plan' }).click()

    await expect.poll(() => subscribeRequests.length).toBe(1)
    expect(subscribeRequests[0].postDataJSON()).toMatchObject({
      plan_slug: 'team_per_credit_annual',
      team_credit_stop_id: 'team_700',
      billing_cycle: 'yearly',
    })
  })

  test('allows a promoted owner to open selected Team confirmation', async ({
    page,
  }) => {
    await setupCloudApp(page, workspace('team', 'owner'), [
      member({
        email: 'creator@test.comfy.org',
        role: 'owner',
        is_original_owner: true,
      }),
      member({ email: SELF_EMAIL, role: 'owner', is_original_owner: false }),
    ])
    await page.route('**/api/billing/plans', (route) =>
      route.fulfill(jsonRoute(TEAM_CATALOG_PLANS)),
    )

    await page.route('**/api/billing/preview-subscribe', (route) =>
      route.fulfill(jsonRoute(NEW_TEAM_MONTHLY_SUBSCRIPTION)),
    )

    await page.goto(`${APP_URL}/?pricing=team&stop=team_400&cycle=monthly`)

    await cloudAppExpect(
      page.getByRole('heading', { name: 'Confirm your payment' }),
    ).toBeVisible()
    await expect(page.getByText('$390', { exact: true })).toBeVisible()
  })

  test('denies selected Team confirmation for a member and cleans the URL', async ({
    page,
  }) => {
    await setupCloudApp(page, workspace('team', 'member'), [
      member({
        email: 'creator@test.comfy.org',
        role: 'owner',
        is_original_owner: true,
      }),
      member({ email: SELF_EMAIL, role: 'member' }),
    ])

    await page.goto(
      `${APP_URL}/?keep=1&pricing=team&stop=team_700&cycle=yearly`,
    )

    await waitForCloudApp(page)
    await expect(page).toHaveURL(/[?&]keep=1(?:&|$)/)
    await expect(page).not.toHaveURL(/[?&](pricing|stop|cycle)=/)
    await expect(
      page.getByRole('heading', { name: 'Confirm your payment' }),
    ).toBeHidden()
  })
})

test.describe('Scheduled Team downgrade', { tag: '@cloud' }, () => {
  let subscribeRequests: Request[]
  let statusRefreshRequests: Request[]
  let balanceRefreshRequests: Request[]

  test.beforeEach(async ({ page }) => {
    await setupCloudApp(page, workspace('team', 'owner'), [
      member({ email: SELF_EMAIL, role: 'owner', is_original_owner: true }),
    ])
    const downgradeMock = await mockScheduledCreatorDowngrade(page)
    subscribeRequests = downgradeMock.subscribeRequests
    statusRefreshRequests = downgradeMock.statusRefreshRequests
    balanceRefreshRequests = downgradeMock.balanceRefreshRequests
  })

  test('completes the non-3DS flow when subscribe replays 200', async ({
    page,
  }) => {
    await page.goto(`${APP_URL}/?pricing=personal`)

    const changePlan = page.getByRole('button', {
      name: 'Change to Creator Yearly',
    })
    await cloudAppExpect(changePlan).toBeVisible()

    const subscribeResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/billing/subscribe') &&
        response.request().method() === 'POST',
    )
    await changePlan.click()

    expect((await subscribeResponse).status()).toBe(200)
    expect(subscribeRequests).toHaveLength(1)
    expect(subscribeRequests[0].postDataJSON()).toMatchObject({
      plan_slug: 'creator-annual',
    })

    const successHeading = page.getByRole('heading', {
      name: "You're all set",
    })
    await expect(successHeading).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Complete verification' }),
    ).toBeHidden()
    expect(
      statusRefreshRequests.length,
      'billing status is reconciled before the success view',
    ).toBeGreaterThan(0)
    expect(
      balanceRefreshRequests.length,
      'the balance is reconciled before the success view',
    ).toBeGreaterThan(0)
    const successView = successHeading.locator('..').locator('..')
    await expect(
      successView.getByText('Your plan has been successfully updated.', {
        exact: false,
      }),
    ).toBeVisible()
    await expect(
      successView.getByText('Creator', { exact: true }),
    ).toBeVisible()
    await expect(successView.getByText('$336', { exact: true })).toBeVisible()
    await expect(
      successView.getByText('88,800 / year', { exact: true }),
    ).toBeVisible()
    await expect(
      successView.getByRole('button', { name: 'Close' }),
    ).toBeVisible()
    await expect(changePlan).toBeHidden()
  })
})

test.describe('Recovered 3DS subscription', { tag: '@cloud' }, () => {
  let statusRequests: Request[]
  let operationPollRequests: Request[]
  let subscribeRequests: Request[]

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.open = (url, target, features) => {
        document.documentElement.dataset.openedUrl = String(url)
        document.documentElement.dataset.openedTarget = target ?? ''
        document.documentElement.dataset.openedFeatures = features ?? ''
        return window
      }
    })
    await setupCloudApp(page, workspace('team', 'owner'), [
      member({ email: SELF_EMAIL, role: 'owner', is_original_owner: true }),
    ])
    const recoveryMock = await mockRecovered3dsSubscription(page)
    statusRequests = recoveryMock.statusRequests
    operationPollRequests = recoveryMock.operationPollRequests
    subscribeRequests = recoveryMock.subscribeRequests
  })

  test('recovers on a fresh page without resubscribing and opens verification on click', async ({
    page,
  }) => {
    await page.goto(APP_URL)
    await waitForCloudApp(page)
    await page.getByRole('button', { name: 'Current user' }).click()
    await page.getByTestId('workspace-settings-menu-item').click()
    await expect.poll(() => statusRequests.length).toBeGreaterThan(0)
    await expect.poll(() => operationPollRequests.length).toBeGreaterThan(0)

    const verificationButton = page.getByRole('button', {
      name: 'Complete verification',
    })
    await expect(verificationButton).toBeVisible()
    await expect(page.locator('html')).not.toContainText(
      RECOVERED_3DS_ACTION_URL,
    )
    expect(subscribeRequests).toHaveLength(0)

    await verificationButton.click()

    await expect
      .poll(() => page.locator('html').getAttribute('data-opened-url'))
      .toBe(RECOVERED_3DS_ACTION_URL)
    await expect(page.locator('html')).toHaveAttribute(
      'data-opened-target',
      '_blank',
    )
    await expect(page.locator('html')).toHaveAttribute(
      'data-opened-features',
      'noopener,noreferrer',
    )
  })
})

test.describe(
  'Billing reconciliation after plan changes',
  { tag: '@cloud' },
  () => {
    test.describe('after a transient status failure', () => {
      let subscribeRequests: Request[]
      let statusRefreshRequests: Request[]

      test.beforeEach(async ({ page }) => {
        await setupCloudApp(page, workspace('personal', 'owner'), [])
        const upgradeMock =
          await mockImmediateCreatorUpgradeWithTransientStatusFailure(page)
        subscribeRequests = upgradeMock.subscribeRequests
        statusRefreshRequests = upgradeMock.statusRefreshRequests
      })

      test('keeps the success view while status retries, then reopens with the reconciled plan', async ({
        page,
      }) => {
        await page.goto(`${APP_URL}/?pricing=personal`)

        const changePlan = page.getByRole('button', {
          name: 'Change to Creator Yearly',
        })
        await cloudAppExpect(changePlan).toBeVisible()
        await changePlan.click()

        await expect(
          page.getByRole('heading', { name: 'Confirm your upgrade' }),
        ).toBeVisible()
        const subscribeResponse = page.waitForResponse(
          (response) =>
            response.url().endsWith('/api/billing/subscribe') &&
            response.request().method() === 'POST',
        )
        await page.getByRole('button', { name: 'Confirm upgrade' }).click()

        expect((await subscribeResponse).status()).toBe(200)
        expect(subscribeRequests).toHaveLength(1)
        expect(subscribeRequests[0].postDataJSON()).toMatchObject({
          plan_slug: 'creator-annual',
        })

        const successHeading = page.getByRole('heading', {
          name: "You're all set",
        })
        await expect(successHeading).toBeVisible()
        const successView = successHeading.locator('..').locator('..')
        await expect(
          successView.getByText('Your plan has been successfully updated.', {
            exact: false,
          }),
        ).toBeVisible()
        await expect.poll(() => statusRefreshRequests.length).toBe(2)
        await expect(successHeading).toBeVisible()

        await successView.getByRole('button', { name: 'Close' }).click()
        await page.goto(`${APP_URL}/?pricing=1`)

        await expect(pricingHeading(page)).toBeVisible()
        await expect(
          page.getByRole('button', { name: 'For Personal' }),
        ).toHaveAttribute('aria-pressed', 'true')
        await expect(
          page.getByRole('button', { name: 'Current Plan', exact: true }),
        ).toBeDisabled()
        await expect(changePlan).toBeHidden()
      })
    })

    test.describe('when the payment popup is blocked', () => {
      let subscribeRequests: Request[]
      let statusRefreshRequests: Request[]
      let balanceRefreshRequests: Request[]
      let completePayment: () => void

      test.beforeEach(async ({ page }) => {
        await page.addInitScript(() => {
          window.open = () => null
        })
        await setupCloudApp(page, workspace('team', 'owner'), [
          member({ email: SELF_EMAIL, role: 'owner', is_original_owner: true }),
        ])
        const downgradeMock = await mockPopupBlockedCreatorDowngrade(page)
        subscribeRequests = downgradeMock.subscribeRequests
        statusRefreshRequests = downgradeMock.statusRefreshRequests
        balanceRefreshRequests = downgradeMock.balanceRefreshRequests
        completePayment = downgradeMock.completePayment
      })

      test('opens the payment page from Try again and reconciles status and balance once paid', async ({
        page,
        toast,
      }) => {
        await page.goto(`${APP_URL}/?pricing=personal`)

        const subscribeResponse = page.waitForResponse(
          (response) =>
            response.url().endsWith('/api/billing/subscribe') &&
            response.request().method() === 'POST',
        )
        await page
          .getByRole('button', { name: 'Change to Creator Yearly' })
          .click()

        expect((await subscribeResponse).status()).toBe(200)
        expect(subscribeRequests).toHaveLength(1)

        const blockedPopupToast = toast.toastWarnings.filter({
          hasText:
            "Couldn't open the payment page — please allow popups and try again.",
        })
        await expect(blockedPopupToast).toBeVisible()

        await allowPopups(page)
        await blockedPopupToast
          .getByRole('button', { name: 'Try again' })
          .click()

        await expect
          .poll(() => page.locator('html').getAttribute('data-opened-url'))
          .toBe(PAYMENT_METHOD_REQUIRED_RESPONSE.payment_method_url)

        completePayment()
        await returnToTab(page)

        await expect(
          page.getByRole('heading', { name: "You're all set" }),
        ).toBeVisible()
        await expect.poll(() => statusRefreshRequests.length).toBeGreaterThan(0)
        await expect
          .poll(() => balanceRefreshRequests.length)
          .toBeGreaterThan(0)
      })
    })
  },
)
