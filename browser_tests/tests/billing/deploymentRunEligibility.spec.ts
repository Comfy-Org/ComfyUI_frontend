import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { createBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import { DEPLOYMENT_LISTING } from '@e2e/fixtures/data/deploymentListing'
import { PROMPT_ACCEPTED } from '@e2e/fixtures/data/webSession'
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

  const enabled = process.env.VITE_DEPLOYMENT_RUN_ELIGIBILITY === 'true'
  for (const { name, denial, selected, showRun, mobile } of [
    {
      name: 'the matching deployment follows the build option',
      denial: 'free_tier_exhausted',
      selected: DEPLOYMENT_LISTING.picked_deployment_id,
      showRun: enabled,
      mobile: false,
    },
    {
      name: 'the matching deployment follows the build option on mobile',
      denial: 'free_tier_exhausted',
      selected: DEPLOYMENT_LISTING.picked_deployment_id,
      showRun: enabled,
      mobile: true,
    },
    {
      name: 'ordinary Cloud still requires a subscription',
      denial: 'free_tier_exhausted',
      selected: undefined,
      showRun: false,
      mobile: false,
    },
    {
      name: 'a funds refusal still blocks the matching deployment',
      denial: 'no_funds',
      selected: DEPLOYMENT_LISTING.picked_deployment_id,
      showRun: false,
      mobile: false,
    },
  ] as const) {
    test.describe(name, () => {
      if (mobile) {
        test.use({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        })
      }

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

      if (showRun && !mobile) {
        for (const { trigger, submit } of [
          {
            trigger: 'button',
            submit: (editor: ComfyPage) => editor.runButton.click(),
          },
          {
            trigger: 'shortcut',
            submit: async (editor: ComfyPage) => {
              await editor.canvas.click()
              await editor.keyboard.ctrlSend('Enter')
            },
          },
        ]) {
          test(`submits from the ${trigger} in the selected workspace`, async ({
            comfyPage,
          }) => {
            const { page } = comfyPage
            await page.route('**/api/prompt', (route) =>
              route.fulfill(jsonRoute(PROMPT_ACCEPTED)),
            )
            await comfyPage.workflow.loadWorkflow('default')
            await comfyPage.toast.closeToasts()
            await expect(comfyPage.runButton).toBeVisible()
            const submitted = page.waitForRequest(
              (request) =>
                request.method() === 'POST' &&
                new URL(request.url()).pathname === '/api/prompt',
            )
            await submit(comfyPage)
            const headers = await (await submitted).allHeaders()
            expect(headers['x-comfy-workspace-id']).toBe('ws-personal')
            expect(headers['comfy-loaded-release']).toBe(
              'release-legacy-browser',
            )
          })
        }
      }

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
