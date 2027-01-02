import type {
  ErrorResponse,
  ListTopupCheckoutsResponse,
} from '@comfyorg/ingest-types'
import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { TopUpCreditsDialog } from '@e2e/fixtures/components/TopUpCreditsDialog'
import { createBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import { DEFAULT_TEAM_MEMBERS } from '@e2e/fixtures/data/cloudWorkspace'
import { networkIsolationFixture as base } from '@e2e/fixtures/networkIsolationFixture'
import { setupCloudApp } from '@e2e/fixtures/utils/cloudAppSetup'
import { workspace } from '@e2e/fixtures/utils/workspaceMocks'
import { mergeTests } from '@playwright/test'
import type { Locator } from '@playwright/test'

const taxRefusal = {
  status: 400,
  json: {
    code: 'TOPUP_TAX_CLASSIFICATION_REQUIRED',
    message: 'Tax classification required',
  } satisfies ErrorResponse,
}

const topUpDeepLinkFixture = base.extend<{
  topUpDialog: Locator
  planlessTeam: {
    dialog: TopUpCreditsDialog
    attempts: readonly string[]
    taxRefusal: typeof taxRefusal
  }
}>({
  topUpDialog: async ({ page }, use) => {
    await use(page.getByTestId('add-credits-dialog'))
  },
  planlessTeam: async ({ page }, use) => {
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
    await use({ dialog: new TopUpCreditsDialog(page), attempts, taxRefusal })
  },
})

export const test = mergeTests(comfyPageFixture, topUpDeepLinkFixture)
