import { createBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import { DEPLOYMENT_LISTING } from '@e2e/fixtures/data/deploymentListing'
import { TestIds } from '@e2e/fixtures/selectors'
import {
  DEFAULT_BILLING_STATUS,
  mockBilling,
} from '@e2e/fixtures/utils/cloudBillingMocks'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { webSessionTest as test } from '@e2e/fixtures/webSessionFixture'
import { expect } from '@playwright/test'

test.describe('Run after the last free run', { tag: '@cloud' }, () => {
  test.use({
    initialLocalStorage: { 'Comfy.Workspace.LastWorkspaceId': 'ws-personal' },
    serverFeatures: {
      custom_deployments_editor_enabled: true,
      subscription_required: true,
      free_tier_balance: { allowance: 5, used: 5, remaining: 0 },
    },
  })

  for (const { name, denial, selected, showRun } of [
    {
      name: 'the matching deployment follows the build option',
      denial: 'free_tier_exhausted',
      selected: DEPLOYMENT_LISTING.picked_deployment_id,
      showRun: process.env.VITE_DEPLOYMENT_RUN_ELIGIBILITY === 'true',
    },
    {
      name: 'ordinary Cloud still requires a subscription',
      denial: 'free_tier_exhausted',
      selected: undefined,
      showRun: false,
    },
    {
      name: 'a funds refusal still blocks the matching deployment',
      denial: 'no_funds',
      selected: DEPLOYMENT_LISTING.picked_deployment_id,
      showRun: false,
    },
  ] as const) {
    test.describe(name, () => {
      test.beforeEach(async ({ page }) => {
        const billingCapabilities = {
          ...createBillingCapabilities('ws-personal'),
          denied_reasons: { can_run_workflows: denial },
          runnable_deployment_id: DEPLOYMENT_LISTING.picked_deployment_id,
        }
        await mockBilling(page, {
          billingStatus: {
            ...DEFAULT_BILLING_STATUS,
            subscription_tier: 'FREE',
          },
          billingCapabilities,
        })
        await page.route('**/api/workspaces/*/deployments', (route) =>
          route.fulfill(
            jsonRoute({
              ...DEPLOYMENT_LISTING,
              picked_deployment_id: selected,
            }),
          ),
        )
      })

      test('shows the correct action in the editor', async ({ comfyPage }) => {
        const { page, actionbar } = comfyPage
        await expect(
          page.getByTestId('deployment-switcher-trigger'),
        ).toBeVisible()
        await expect(
          page.getByTestId(TestIds.topbar.subscribeToRunButton),
        ).toBeVisible({ visible: !showRun })
        await expect(actionbar.queueButton.primaryButton).toBeVisible({
          visible: showRun,
        })
      })
    })
  }
})
