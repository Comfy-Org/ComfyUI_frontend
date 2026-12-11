import { expect, mergeTests } from '@playwright/test'
import type { PromptPaymentRequired } from '@comfyorg/ingest-types'

import { mockCloudComfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { waitForCloudApp } from '@e2e/fixtures/cloudAppFixture'
import {
  DEFAULT_TEAM_MEMBERS,
  TEAM_BILLING_STATUS,
  TEAM_MEMBER_WORKSPACE
} from '@e2e/fixtures/data/cloudWorkspace'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { ExecutionHelper } from '@e2e/fixtures/helpers/ExecutionHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { webSocketFixture } from '@e2e/fixtures/ws'

const test = mergeTests(mockCloudComfyPageFixture, webSocketFixture)

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

const ACCEPTED_PROMPT_IDS = [
  '5a1f0c2e-7b3d-4e8a-9c61-0d2e4f6a8b01',
  '5a1f0c2e-7b3d-4e8a-9c61-0d2e4f6a8b02'
]

const MEMBER_BUDGET_REFUSAL: PromptPaymentRequired = {
  error: {
    type: 'budget_exceeded',
    message: "You've reached your spending limit in this workspace."
  },
  node_errors: {},
  error_type: 'budget_exceeded',
  denied_reason: 'user_cap_exceeded',
  budget: {
    scope_kind: 'user',
    resets_at: '2027-01-15T12:00:00Z',
    set_by: 'workspace-owner'
  }
}

test.describe('Batch run refused partway', { tag: '@cloud' }, () => {
  test.use({ connectWebSocketToServer: false, timezoneId: 'UTC' })

  test.beforeEach(async ({ page }) => {
    await new CloudWorkspaceMockHelper(page).setup(
      DEFAULT_TEAM_MEMBERS,
      TEAM_MEMBER_WORKSPACE,
      TEAM_BILLING_STATUS,
      { can_run_workflows: true }
    )
    await page.route('**/api/features', (route) =>
      route.fulfill(
        jsonRoute({
          billing_new_ux_enabled: true,
          workspace_budgets_hard_caps_enabled: true
        })
      )
    )
    await page.route('**/api/settings', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill(
            jsonRoute({
              'Comfy.TutorialCompleted': true,
              'Comfy.RightSidePanel.ShowErrorsTab': true
            })
          )
        : route.fallback()
    )
  })

  test('keeps the member budget refusal after the accepted runs finish', async ({
    comfyPage,
    getWebSocket
  }) => {
    const { page } = comfyPage
    let promptPosts = 0
    await page.route('**/api/prompt', (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      const acceptedPromptId = ACCEPTED_PROMPT_IDS[promptPosts]
      promptPosts++
      return acceptedPromptId
        ? route.fulfill(
            jsonRoute({
              prompt_id: acceptedPromptId,
              number: promptPosts,
              node_errors: {}
            })
          )
        : route.fulfill({ ...jsonRoute(MEMBER_BUDGET_REFUSAL), status: 402 })
    })

    await page.goto(APP_URL)
    await waitForCloudApp(page)
    const execution = new ExecutionHelper(comfyPage, await getWebSocket())
    await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
    await comfyPage.newTabStart.dismiss()

    const batchCount = page.getByRole('textbox', { name: 'Batch Count' })
    await batchCount.fill('3')
    await batchCount.press('Tab')
    await page.getByTestId(TestIds.topbar.queueButton).click()

    const refusal = page.getByTestId('error-overlay')
    await expect.poll(() => promptPosts).toBe(3)
    await expect(refusal).toBeVisible()

    const acceptedRunsFinished = await page.evaluateHandle((promptIds) => {
      const unfinished = new Set(promptIds)
      return {
        done: new Promise<void>((resolve) => {
          window.app!.api.addEventListener('execution_success', (event) => {
            unfinished.delete(event.detail.prompt_id)
            if (unfinished.size === 0) resolve()
          })
        })
      }
    }, ACCEPTED_PROMPT_IDS)
    for (const promptId of ACCEPTED_PROMPT_IDS) {
      execution.executionStart(promptId)
      execution.executionSuccess(promptId)
    }
    await acceptedRunsFinished.evaluate(({ done }) => done)

    const refusalState = await page.evaluate(() => {
      const root = document.getElementById('vue-app') as unknown as {
        __vue_app__: {
          config: {
            globalProperties: { $pinia: { _s: Map<string, unknown> } }
          }
        }
      }
      const store = root.__vue_app__.config.globalProperties.$pinia._s.get(
        'executionError'
      ) as {
        promptErrorFor: (rootGraphId: string) => { type: string } | null
        isErrorOverlayOpenFor: (rootGraphId: string) => boolean
      }
      const rootGraphId = window.app!.rootGraph.id
      return {
        type: store.promptErrorFor(rootGraphId)?.type,
        overlayOpen: store.isErrorOverlayOpenFor(rootGraphId)
      }
    })
    expect(refusalState).toEqual({
      type: 'budget_exceeded',
      overlayOpen: true
    })

    await expect(refusal).toContainText("2 of 3 runs queued. 1 didn't run.")
    const refusalMessage = refusal.getByTestId('error-overlay-messages')
    await expect(refusalMessage).toHaveText(
      "You've used your budget in this workspace for this month. You can run again on Jan 15, or contact a workspace owner to raise it. Jobs that are already running may also stop if they need more of this budget."
    )
    const hiddenHeight = await refusalMessage
      .locator('p')
      .evaluate((paragraph) => paragraph.scrollHeight - paragraph.clientHeight)
    expect(hiddenHeight, 'no refusal text is clipped').toBeLessThanOrEqual(0)
  })
})
