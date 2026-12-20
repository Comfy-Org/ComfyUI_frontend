import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type {
  BillingCapabilitiesResponse,
  BillingStatusResponse,
  PaymentPortalRequest,
  RenewalInvoice,
} from '@comfyorg/ingest-types'

import type { WorkspaceWithRole } from '@/platform/workspace/api/workspaceApi'
import type { RemoteConfig } from '@/platform/remoteConfig/types'

import { waitForCloudApp } from '@e2e/fixtures/cloudAppFixture'
import { AUTO_TOP_UP_OFF } from '@e2e/fixtures/data/autoTopUpAtCheckout'
import {
  DEFAULT_TEAM_MEMBERS,
  EMPTY_BILLING_BALANCE,
  VIEWER,
} from '@e2e/fixtures/data/cloudWorkspace'
import {
  PAYMENT_PORTAL_URL,
  pausedBillingCapabilities,
  pausedBillingStatus,
  recoveredBillingCapabilities,
  recoveredBillingStatus,
  STANDARD_YEARLY_PLAN,
} from '@e2e/fixtures/data/paymentRecovery'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { keepPricingTableInApp } from '@e2e/fixtures/utils/platformPlans'
import {
  openedUrls,
  recordOpenedUrl,
} from '@e2e/fixtures/utils/recordOpenedUrl'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

export const PAYMENT_RECOVERY_BUTTON = /^(Update payment|Pay invoice)$/

export interface PaymentRecoveryScenario {
  workspace: WorkspaceWithRole
  renewalInvoice: RenewalInvoice | null
  paymentRecoveryFlag: boolean
  billingNewUx: boolean
}

/** A workspace paused for a failed renewal, served from mocked billing routes. */
export class PaymentRecoveryHelper {
  readonly portalRequests: PaymentPortalRequest[] = []
  readonly checkoutRequests: string[] = []
  readonly runButton: Locator
  readonly statusBanner: Locator
  readonly billingTabBanner: Locator
  readonly legacyBillingTabBanner: Locator
  private status: BillingStatusResponse
  private capabilities: BillingCapabilitiesResponse
  private readonly settings: CloudWorkspaceMockHelper

  constructor(
    private readonly page: Page,
    private readonly scenario: PaymentRecoveryScenario,
  ) {
    this.status = pausedBillingStatus(
      scenario.workspace,
      scenario.renewalInvoice,
    )
    this.capabilities = pausedBillingCapabilities(scenario.workspace)
    this.settings = new CloudWorkspaceMockHelper(page)
    this.runButton = page.getByTestId(TestIds.topbar.queueButton)
    const settingsDialog = page.getByTestId(TestIds.dialogs.settings)
    this.statusBanner = settingsDialog.getByTestId('billing-status-banner')
    this.billingTabBanner = settingsDialog.getByTestId('billing-banner-paused')
    this.legacyBillingTabBanner = settingsDialog.getByTestId(
      'billing-paused-banner',
    )
  }

  async setup(): Promise<void> {
    const { page, scenario } = this
    await recordOpenedUrl(page)
    await this.settings.setup(
      DEFAULT_TEAM_MEMBERS.map((member) =>
        member.id === VIEWER.id
          ? { ...member, role: scenario.workspace.role }
          : member,
      ),
      scenario.workspace,
      this.status,
    )
    await page.route('**/api/features', (route) =>
      route.fulfill(
        jsonRoute({
          subscription_required: true,
          billing_new_ux_enabled: scenario.billingNewUx,
          billing_control_enabled: true,
          unified_billing_settings: true,
          v1_payment_recovery: scenario.paymentRecoveryFlag,
        } satisfies RemoteConfig),
      ),
    )
    let serveStatus = () => {}
    const statusServed = new Promise<void>((resolve) => {
      serveStatus = resolve
    })
    await page.route('**/api/billing/status', async (route) => {
      await route.fulfill(jsonRoute(this.status))
      serveStatus()
    })
    await page.route('**/api/billing/capabilities', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      await statusServed
      return route.fulfill(jsonRoute(this.capabilities))
    })
    await page.route('**/api/billing/payment-portal', (route) => {
      this.portalRequests.push(route.request().postDataJSON())
      return route.fulfill(jsonRoute({ url: PAYMENT_PORTAL_URL }))
    })
    await page.route(
      /\/api\/billing\/(preview-subscribe|subscribe)$/,
      (route) => {
        this.checkoutRequests.push(route.request().url())
        return route.fulfill({ status: 500 })
      },
    )
    await page.route('**/api/billing/balance', (route) =>
      route.fulfill(jsonRoute(EMPTY_BILLING_BALANCE)),
    )
    await page.route('**/api/billing/payment-methods', (route) =>
      route.fulfill(jsonRoute([])),
    )
    await page.route('**/api/billing/auto-reload', (route) =>
      route.fulfill(jsonRoute(AUTO_TOP_UP_OFF)),
    )
  }

  async openApp(): Promise<void> {
    await this.page.goto(APP_URL)
    await waitForCloudApp(this.page)
    await this.expectRunLocked()
  }

  /** Waits until billing status and capabilities have both arrived, which lock the run button. */
  async expectRunLocked(): Promise<void> {
    await expect(
      this.page.getByTestId(TestIds.topbar.queueButtonIcon),
    ).toHaveClass(/lucide--lock/)
  }

  async openSettings(navLabel: 'Members' | 'Billing'): Promise<void> {
    await this.settings.openPlanAndCreditsSettings(navLabel)
  }

  async openPricingTable(): Promise<void> {
    await this.page.route('**/api/billing/plans', (route) =>
      route.fulfill(jsonRoute({ plans: [STANDARD_YEARLY_PLAN] })),
    )
    await keepPricingTableInApp(this.page)
    await this.page.goto(`${APP_URL}/?pricing=1`)
    await waitForCloudApp(this.page)
    await this.expectRunLocked()
  }

  recoveryDialog(title: string): Locator {
    return this.page.getByRole('dialog').filter({ hasText: title })
  }

  recoverPayment(): void {
    this.status = recoveredBillingStatus(this.scenario.workspace)
    this.capabilities = recoveredBillingCapabilities(this.scenario.workspace)
  }

  async returnFromPortal(): Promise<void> {
    await this.page.evaluate(() => {
      window.dispatchEvent(new Event('blur'))
      window.dispatchEvent(new Event('focus'))
    })
  }

  /** Asserts the click opened the portal home once and never the invoice's hosted page. */
  async expectOnlyPortalHomeOpened(): Promise<void> {
    await expect.poll(() => openedUrls(this.page)).toEqual([PAYMENT_PORTAL_URL])
    await expect(
      this.page.getByRole('button', {
        name: PAYMENT_RECOVERY_BUTTON,
        disabled: true,
      }),
    ).toHaveCount(0)
    expect(await openedUrls(this.page)).toEqual([PAYMENT_PORTAL_URL])
    expect(this.portalRequests).toHaveLength(1)
    expect(this.portalRequests[0].flow_type).toBeUndefined()
  }
}
