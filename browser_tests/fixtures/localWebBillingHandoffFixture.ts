import type { LocalHandoffDestination } from '@comfyorg/account-core/billing'
import type {
  BillingHandoffCreateResponse,
  ErrorResponse,
  ListSavedPaymentMethodsResponse,
  ListTopupCheckoutsResponse,
} from '@comfyorg/ingest-types'
import type { SettingDialog } from '@e2e/fixtures/components/SettingDialog'
import { AUTO_TOP_UP_OFF } from '@e2e/fixtures/data/autoTopUpAtCheckout'
import { createBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { mockTopupQuote } from '@e2e/fixtures/utils/topupQuoteRoute'
import { workspaceSwitcherTest } from '@e2e/fixtures/workspaceSwitcherFixture'
import type { Request } from '@playwright/test'
import { expect } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'

const CLOUD_BASE_URL = 'https://cloud.local-billing.test'
const BILLING_WEB_ORIGIN = 'https://billing.local-billing.test'
const ENTRY_URL = `${BILLING_WEB_ORIGIN}/handoff#token=one-time-handoff`

/** `ENTRY_URL` as the app opens it: tagged with the local build, the destination clicked and a journey id, on the page `view` names. */
export function taggedEntryUrl(
  destination: LocalHandoffDestination['target'],
  view?: string,
): RegExp {
  const viewParam = view ? `&view=${view}` : ''
  return new RegExp(
    `^${BILLING_WEB_ORIGIN}/handoff\\?utm_source=comfyui&utm_medium=app&utm_content=${destination}&correlation_id=[^&#]+${viewParam}#token=one-time-handoff$`,
  )
}
export const WORKSPACE_ID = 'ws-personal'
export const OWNER_ONLY_MESSAGE = 'Only the workspace owner can open billing'

function base64Url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

export const LOCAL_WEB_ACCESS_TOKEN = [
  base64Url({ alg: 'none', typ: 'JWT' }),
  base64Url({
    sub: 'local-web-user',
    email: 'local-web@example.com',
    workspace_id: WORKSPACE_ID,
  }),
  'unsigned',
].join('.')

type HandoffReply =
  | { status: 200; body: BillingHandoffCreateResponse }
  | { status: 403; body: ErrorResponse }

const ISSUED: HandoffReply = {
  status: 200,
  body: {
    entry_url: ENTRY_URL,
    expires_at: '2099-01-01T00:00:00Z',
    request_id: 'handoff-request-1',
  },
}

export const OWNER_ONLY: HandoffReply = {
  status: 403,
  body: { code: 'BILLING_FORBIDDEN', message: OWNER_ONLY_MESSAGE },
}

/** Local ComfyUI signed in through local web OAuth, with Cloud's `local_billing_web` and `billing_new_ux_enabled` flags and handoff issuance mocked. */
export const localWebBillingHandoffTest = workspaceSwitcherTest.extend<{
  localBillingWeb: boolean
  cloudBillingNewUx: boolean
  cloudAutoTopUpAtCheckout: boolean
  autoTopUpOffered: boolean
  handoffReply: HandoffReply
  handoffRequests: Request[]
  cloudFlagReads: Request[]
  openAddCredits: () => Promise<void>
  openSettings: () => Promise<SettingDialog>
}>({
  localBillingWeb: [false, { option: true }],
  cloudBillingNewUx: [false, { option: true }],
  cloudAutoTopUpAtCheckout: [false, { option: true }],
  autoTopUpOffered: [false, { option: true }],
  handoffReply: [ISSUED, { option: true }],
  handoffRequests: async ({ browserName: _browserName }, use) => {
    await use([])
  },
  cloudFlagReads: async ({ browserName: _browserName }, use) => {
    await use([])
  },
  openAddCredits: async ({ page, cloudFlagReads }, use) => {
    await use(async () => {
      await expect
        .poll(() => cloudFlagReads.length, 'Cloud flag never read')
        .toBeGreaterThan(0)
      await page.getByRole('button', { name: 'Current user' }).click()
      await page.getByRole('button', { name: /^Credits/ }).hover()
      await page.getByRole('button', { name: 'Add credits' }).click()
    })
  },
  openSettings: async ({ comfyPage, cloudFlagReads }, use) => {
    await use(async () => {
      await expect
        .poll(() => cloudFlagReads.length, 'Cloud flag never read')
        .toBeGreaterThan(0)
      await comfyPage.settingDialog.open()
      return comfyPage.settingDialog
    })
  },
  page: async (
    {
      page,
      localBillingWeb,
      cloudBillingNewUx,
      cloudAutoTopUpAtCheckout,
      autoTopUpOffered,
      handoffReply,
      handoffRequests,
      cloudFlagReads,
    },
    use,
  ) => {
    if (autoTopUpOffered) {
      await page.route('**/api/billing/capabilities', (route) =>
        route.fulfill(
          jsonRoute({
            ...createBillingCapabilities(WORKSPACE_ID, {
              can_manage_auto_top_up: true,
              can_view_auto_top_up: true,
            }),
            auto_top_up_enabled: true,
            auto_top_up_setup: { state: 'ready' },
          }),
        ),
      )
      await page.route('**/api/billing/auto-reload', (route) =>
        route.fulfill(jsonRoute(AUTO_TOP_UP_OFF)),
      )
    }
    await page.route('**/api/features', (route) =>
      route.fulfill(
        jsonRoute({
          local_web_sso: true,
          comfy_cloud_base_url: CLOUD_BASE_URL,
        } satisfies RemoteConfig),
      ),
    )
    await page.route(`${CLOUD_BASE_URL}/api/features`, async (route) => {
      await route.fulfill(
        jsonRoute({
          local_billing_web: localBillingWeb,
          billing_new_ux_enabled: cloudBillingNewUx,
          billing_auto_top_up_at_checkout_enabled: cloudAutoTopUpAtCheckout,
        }),
      )
      cloudFlagReads.push(route.request())
    })
    await page.route(`${CLOUD_BASE_URL}/api/auth/handoffs`, (route) => {
      handoffRequests.push(route.request())
      return route.fulfill({
        status: handoffReply.status,
        contentType: 'application/json',
        body: JSON.stringify(handoffReply.body),
      })
    })
    await page.route('**/api/billing/payment-methods', (route) =>
      route.fulfill({ json: [] satisfies ListSavedPaymentMethodsResponse }),
    )
    await page.route(`${CLOUD_BASE_URL}/api/billing/topup/checkouts`, (route) =>
      route.fulfill({
        json: {
          checkouts: [],
          next_cursor: null,
        } satisfies ListTopupCheckoutsResponse,
      }),
    )
    await mockTopupQuote(page)
    await page.context().route(`${BILLING_WEB_ORIGIN}/**`, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<title>Billing</title><h1>Billing</h1>',
      }),
    )
    await page.addInitScript((accessToken) => {
      localStorage.setItem(
        'Comfy.LocalWebSignIn.Tokens',
        JSON.stringify({
          accessToken,
          refreshToken: 'local-web-refresh-token',
          expiresAt: Date.now() + 60 * 60 * 1000,
          scope: 'openid',
        }),
      )
    }, LOCAL_WEB_ACCESS_TOKEN)

    await use(page)
  },
})
