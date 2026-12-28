import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { createBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import {
  MEMBER_DEPLOYMENT_BUDGET_START_REFUSAL,
  OWNER_DEPLOYMENT_BUDGET_START_REFUSAL,
  STOPPED_BUILD_LISTING,
  STOPPED_BUILD_RUNS_THE_PACK,
} from '@e2e/fixtures/data/deploymentListing'
import { bootCloudWithBuilds } from '@e2e/fixtures/utils/customBuildOfferCloud'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'

const cases = [
  {
    name: 'an Owner who can set budgets is told to raise the budget',
    refusal: OWNER_DEPLOYMENT_BUDGET_START_REFUSAL,
    canSetBudgets: true,
    opensOwnerDialog: true,
    says: 'Raise the budget, then start the deployment again.',
    neverSays: ['Contact a workspace owner'],
  },
  {
    name: 'an Owner who cannot set budgets is told when it can start again',
    refusal: OWNER_DEPLOYMENT_BUDGET_START_REFUSAL,
    canSetBudgets: false,
    opensOwnerDialog: true,
    says: 'Start it again on',
    neverSays: ['Raise the budget', 'Contact a workspace owner'],
  },
  {
    name: 'a member is told to contact a workspace owner',
    refusal: MEMBER_DEPLOYMENT_BUDGET_START_REFUSAL,
    canSetBudgets: false,
    opensOwnerDialog: false,
    says: 'Contact a workspace owner to raise the budget',
    neverSays: [],
  },
]

test.describe(
  'Start a deployment that hit its budget',
  { tag: ['@cloud', '@ui'] },
  () => {
    for (const {
      name,
      refusal,
      canSetBudgets,
      opensOwnerDialog,
      says,
      neverSays,
    } of cases) {
      test(`Start row: ${name}`, async ({ page }) => {
        test.slow()
        await bootCloudWithBuilds(
          page,
          STOPPED_BUILD_LISTING,
          STOPPED_BUILD_RUNS_THE_PACK,
          {
            features: {
              deployment_start_enabled: true,
              workspace_budgets_hard_caps_enabled: true,
              billing_new_ux_enabled: true,
            },
            billingCapabilities: createBillingCapabilities('ws-personal', {
              can_set_budgets: canSetBudgets,
            }),
          },
        )
        await page.route('**/api/workspaces/*/deployments/*/start', (route) =>
          route.fulfill({ ...jsonRoute(refusal), status: 402 }),
        )

        const trigger = page.getByTestId('deployment-switcher-trigger')
        const ownerDialog = page.getByTestId('owner-budget-refusal-dialog')
        const problem = page.getByTestId('deployment-row-problem')

        await test.step('Press Start on the stopped deployment', async () => {
          await trigger.click()
          await page
            .getByRole('menuitemradio', {
              name: /^Start production · Stopped Pack Studio/,
            })
            .click()
        })

        await test.step('The row says what to do next', async () => {
          await expect(problem).toContainText(says)
          for (const text of neverSays) {
            await expect(problem).not.toContainText(text)
          }
        })

        await test.step('Only an Owner refusal opens the Owner budget dialog', async () => {
          await expect(ownerDialog).toBeVisible({ visible: opensOwnerDialog })
        })
      })
    }
  },
)
