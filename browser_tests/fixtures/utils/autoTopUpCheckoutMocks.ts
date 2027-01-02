import type {
  BillingCapabilitiesResponse,
  HostedTopupCheckout,
} from '@comfyorg/ingest-types'
import {
  AUTO_TOP_UP_CHECKOUT,
  AUTO_TOP_UP_CHECKOUT_SESSION_ID,
  AUTO_TOP_UP_OFF,
  DEFAULT_VISA,
  FIFTY_DOLLAR_QUOTE,
} from '@e2e/fixtures/data/autoTopUpAtCheckout'
import { createBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import { setupCloudApp } from '@e2e/fixtures/utils/cloudAppSetup'
import { workspace } from '@e2e/fixtures/utils/workspaceMocks'
import type { Page, Request } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'

const PERSONAL_WORKSPACE = workspace('personal', 'owner')

const AUTO_TOP_UP_CAPABILITIES: BillingCapabilitiesResponse = {
  ...createBillingCapabilities(PERSONAL_WORKSPACE.id, {
    can_manage_auto_top_up: true,
    can_view_auto_top_up: true,
  }),
  auto_top_up_enabled: true,
  auto_top_up_setup: { state: 'ready' },
}

const TOP_UPS_PAUSED: BillingCapabilitiesResponse = {
  ...AUTO_TOP_UP_CAPABILITIES,
  capabilities: { ...AUTO_TOP_UP_CAPABILITIES.capabilities, can_top_up: false },
  denied_reasons: { can_top_up: 'topup_purchases_paused' },
  revision: 2,
}

export async function mockAutoTopUpPurchase(
  page: Page,
  {
    activation,
    atCheckout,
    taxNotice = false,
  }: {
    activation: HostedTopupCheckout
    atCheckout: boolean
    taxNotice?: boolean
  },
): Promise<Request[]> {
  const checkoutRequests: Request[] = []
  await setupCloudApp(page, {
    workspace: PERSONAL_WORKSPACE,
    features: {
      billing_new_ux_enabled: true,
      billing_auto_top_up_at_checkout_enabled: atCheckout,
      auto_top_up_tax_notice_enabled: taxNotice,
    } satisfies RemoteConfig,
    billingCapabilities: AUTO_TOP_UP_CAPABILITIES,
  })
  await page.route('**/api/billing/payment-methods', (route) =>
    route.fulfill({ json: [DEFAULT_VISA] }),
  )
  await page.route('**/api/billing/topup/quote', (route) =>
    route.fulfill({ json: FIFTY_DOLLAR_QUOTE }),
  )
  await page.route('**/api/billing/auto-reload', (route) =>
    route.fulfill({
      json: { ...AUTO_TOP_UP_OFF, monthly_limit_includes_tax: true },
    }),
  )
  await page.route('**/api/billing/topup/checkout', (route) => {
    checkoutRequests.push(route.request())
    return route.fulfill({ json: AUTO_TOP_UP_CHECKOUT })
  })
  await page.route(
    `**/api/billing/topup/checkouts/${AUTO_TOP_UP_CHECKOUT_SESSION_ID}`,
    (route) => route.fulfill({ json: activation }),
  )
  await page
    .context()
    .route(AUTO_TOP_UP_CHECKOUT.checkout_url, (route) =>
      route.fulfill({ contentType: 'text/html', body: 'checkout' }),
    )
  return checkoutRequests
}

const CAPABILITY_LIFETIME_MS = 10_000

/** Serves capabilities the app re-reads every ten seconds, until the returned function pauses top-ups for the next read. */
export async function mockPausableTopUps(page: Page): Promise<() => void> {
  let served = AUTO_TOP_UP_CAPABILITIES
  await page.route('**/api/billing/capabilities', (route) =>
    route.fulfill({
      json: {
        ...served,
        expires_at: new Date(Date.now() + CAPABILITY_LIFETIME_MS).toISOString(),
      } satisfies BillingCapabilitiesResponse,
    }),
  )
  return () => {
    served = TOP_UPS_PAUSED
  }
}
