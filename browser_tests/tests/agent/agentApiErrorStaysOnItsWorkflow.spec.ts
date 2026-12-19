import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { openErrorsTab } from '@e2e/fixtures/helpers/ErrorsTabHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'

test.describe(
  'Agent API failure scoped to its workflow tab',
  { tag: ['@cloud', '@agent'] },
  () => {
    test.use({
      initialSettings: { 'Comfy.RightSidePanel.ShowErrorsTab': true },
    })

    test('shows the agent error only on the workflow that was on screen', async ({
      agentPanel,
      comfyPage,
    }) => {
      const topbar = comfyPage.menu.topbar
      const overlay = comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay)
      const panel = comfyPage.menu.propertiesPanel
      const agentErrorTitle =
        enMessages.errorCatalog.promptErrors.agent_api_failed.title

      let workflowAName = ''

      await test.step('the failure surfaces on workflow A', async () => {
        await comfyPage.nodeOps.clearGraph()
        workflowAName = await topbar.getActiveTabName()
        await agentPanel.open()
        await expect(overlay).toBeHidden()
        await comfyPage.page.route('**/api/agent/threads?*', (route) =>
          route.fulfill({ status: 500, body: 'thread list unavailable' }),
        )
        const failedRefresh = comfyPage.page.waitForResponse(
          (response) =>
            response.url().includes('/api/agent/threads?') &&
            response.status() === 500,
        )
        await agentPanel.historyButton.click()
        await failedRefresh
        await expect(overlay).toBeVisible()
        await expect(overlay).toContainText(agentErrorTitle)
      })

      await test.step('workflow B shows no agent error', async () => {
        await topbar.openBlankWorkflows(1)
        await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
        await expect(overlay).toBeHidden()
        await comfyPage.newTabStart.dismiss()
        await panel.open(comfyPage.actionbar.propertiesButton)
        await expect(panel.errorsTab).toBeHidden()
        await expect(panel.root).not.toContainText(agentErrorTitle)
      })

      await test.step('workflow A still lists the agent error', async () => {
        await comfyPage.workflow.switchToTab(workflowAName)
        await openErrorsTab(comfyPage)
        await expect(panel.root).toContainText(agentErrorTitle)
      })
    })
  },
)
