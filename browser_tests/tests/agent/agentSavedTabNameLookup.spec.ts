import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { workflowSelectionTest as test } from '@e2e/fixtures/agentWorkflowSelectionFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { WorkflowsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import { Topbar } from '@e2e/fixtures/components/Topbar'

const TAB_NAME = 'Unsaved Workflow'
const RENAMED = 'Renamed Study'
const OTHER_WORKFLOW = {
  id: 'c4a7e1d2-9b3f-4e6a-8d15-7f0c2b9a4e68',
  name: TAB_NAME
}

test.describe(
  'Selecting an unsaved tab when the Cloud listing stops short',
  { tag: ['@cloud', '@agent'] },
  () => {
    test.beforeEach(async ({ page, workflowSelection }) => {
      workflowSelection.stopListingShort()
      await new AgentPanel(page).open()
      await new Topbar(page).newWorkflowButton.click()
      await expect(page.getByTestId('workflow-tab')).toHaveCount(2)
    })

    async function pickTab(panel: AgentPanel) {
      await panel.composer.fill('@')
      await panel.root
        .getByRole('menuitem', {
          name: enMessages.agent.workflows,
          exact: true
        })
        .click()
      await panel.root
        .getByRole('menuitem', { name: /^Unsaved Workflow(?! \()/ })
        .click()
    }

    test('references the single saved match found by name', async ({
      page,
      workflowSelection
    }) => {
      const panel = new AgentPanel(page)
      await pickTab(panel)
      await expect.poll(() => workflowSelection.savedPaths.length).toBe(1)
      workflowSelection.finishSave(true)

      await expect(
        panel.root.getByTestId('workflow-reference-chip')
      ).toContainText(TAB_NAME)
      expect(workflowSelection.nameLookups()).toEqual([TAB_NAME])
    })

    test('does not reference another workflow when the tab is renamed during the lookup', async ({
      page,
      workflowSelection
    }) => {
      const panel = new AgentPanel(page)
      const topbar = new Topbar(page)
      workflowSelection.holdNameLookups()
      await pickTab(panel)
      await expect.poll(() => workflowSelection.savedPaths.length).toBe(1)
      workflowSelection.finishSave(true)
      await expect
        .poll(() => workflowSelection.nameLookups())
        .toEqual([TAB_NAME])

      const sidebar = new WorkflowsSidebarTab(page)
      await sidebar.open()
      await sidebar.renameWorkflow(sidebar.getPersistedItem(TAB_NAME), RENAMED)
      await sidebar.close()
      await expect(topbar.getWorkflowTab(RENAMED)).toBeVisible()
      workflowSelection.answerNameLookups([OTHER_WORKFLOW])

      await expect(
        page
          .getByTestId('toast')
          .getByText(enMessages.agent.targetNavigationUnavailable)
      ).toBeVisible()
      await expect(
        panel.root.getByTestId('workflow-reference-chip')
      ).toHaveCount(0)
    })
  }
)
