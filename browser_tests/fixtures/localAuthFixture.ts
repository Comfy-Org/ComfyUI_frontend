import { networkIsolationFixture as base } from '@e2e/fixtures/networkIsolationFixture'

import type { operations } from '@/types/comfyRegistryTypes'
import { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { createBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import {
  EMPTY_BILLING_BALANCE,
  EMPTY_BILLING_PLANS,
} from '@e2e/fixtures/data/cloudWorkspace'
import {
  createSubscriptionHelper,
  withUnsubscribed,
} from '@e2e/fixtures/helpers/SubscriptionHelper'
import { mockWorkspace, workspace } from '@e2e/fixtures/utils/workspaceMocks'
import { mockTopupQuote } from '@e2e/fixtures/utils/topupQuoteRoute'

const LOCAL_AUTH_BOOT_TIMEOUT = 45_000
type CreateCustomerResponse =
  operations['createCustomer']['responses']['201']['content']['application/json']

export const localAuthFixture = base.extend<{ comfyPage: ComfyPage }>({
  comfyPage: async ({ page, request }, use, testInfo) => {
    testInfo.setTimeout(LOCAL_AUTH_BOOT_TIMEOUT)

    const comfyPage = new ComfyPage(page, request)
    const userId = await comfyPage.setupUser(
      `playwright-local-auth-${testInfo.parallelIndex}`,
    )
    await comfyPage.setupSettings({ userId })

    await comfyPage.cloudAuth.mockAuth()
    const personalWorkspace = workspace('personal', 'owner')
    await mockWorkspace(page, personalWorkspace, [])
    await page.route('**/api/billing/capabilities', (route) =>
      route.fulfill({ json: createBillingCapabilities(personalWorkspace.id) }),
    )
    await page.route('https://{api,stagingapi}.comfy.org/releases**', (route) =>
      route.fulfill({ json: [] }),
    )
    await page.route('**/api/billing/balance', (route) =>
      route.fulfill({ json: EMPTY_BILLING_BALANCE }),
    )
    await page.route('**/api/billing/plans', (route) =>
      route.fulfill({ json: EMPTY_BILLING_PLANS }),
    )
    await mockTopupQuote(page)
    await page.route('**/customers', (route) =>
      route.fulfill({
        status: 201,
        json: { id: 'test-user-e2e' } satisfies CreateCustomerResponse,
      }),
    )
    const subscriptionHelper = createSubscriptionHelper(
      page,
      withUnsubscribed(),
    )
    await subscriptionHelper.mock()

    await page.evaluate((id) => {
      localStorage.clear()
      sessionStorage.clear()
      localStorage.setItem('Comfy.userId', id)
    }, userId)

    await comfyPage.goto()
    await page.waitForFunction(() => document.fonts.ready)
    await comfyPage.waitForAppReady()

    await use(comfyPage)
    await subscriptionHelper.clearMocks()
  },
})
