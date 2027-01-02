import type {
  AgentBuiltinSkillListResponse,
  AgentSkillListResponse,
} from '@comfyorg/ingest-types'
import { agentTest } from '@e2e/fixtures/agentPanelFixture'
import { workflowSelectionTest } from '@e2e/fixtures/agentWorkflowSelectionFixture'
import { AgentComposerAddMenu } from '@e2e/fixtures/components/AgentComposerAddMenu'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { NewTabStartScreen } from '@e2e/fixtures/components/NewTabStartScreen'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect, mergeTests } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const test = mergeTests(agentTest, workflowSelectionTest)

test.describe(
  'Agent composer add-to-prompt menu cursors',
  {
    tag: ['@cloud', '@agent', '@ui'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5178',
    },
  },
  () => {
    test.beforeEach(async ({ page }) => {
      const userSkills: AgentSkillListResponse = { skills: [] }
      const builtinSkills: AgentBuiltinSkillListResponse = { skills: [] }
      await page.route('**/api/agent/skills', (route) =>
        route.fulfill(jsonRoute(userSkills)),
      )
      await page.route('**/api/agent/skills/builtin', (route) =>
        route.fulfill(jsonRoute(builtinSkills)),
      )
    })

    test('uses a pointer cursor on enabled add-to-prompt and Workflows submenu items and default while selecting a workflow', async ({
      page,
      workflowSelection,
    }) => {
      workflowSelection.addListedWorkflow({
        id: 'wf-saved-1',
        name: 'Saved Workflow',
      })
      await page
        .getByRole('button', {
          name: enMessages.sideToolbar.newBlankWorkflow,
          exact: true,
        })
        .click()
      await expect(new Topbar(page).getActiveTab()).toHaveText(
        'Unsaved Workflow (2)',
      )
      await new NewTabStartScreen(page).dismiss()

      const agentPanel = new AgentPanel(page)
      const addMenu = new AgentComposerAddMenu(page, agentPanel.root)
      await agentPanel.open()

      await addMenu.open()
      await addMenu.expectTopLevelPointerCursors()
      await addMenu.expectEnabledNodesCursor()

      await addMenu.openWorkflowsSubmenu()
      await addMenu.expectEnabledWorkflowCursors(
        'Saved Workflow',
        'Unsaved Workflow',
      )

      const unsavedWorkflow = addMenu.unsavedWorkflowItem('Unsaved Workflow')
      await unsavedWorkflow.focus()
      await unsavedWorkflow.press('Enter')
      await expect.poll(() => workflowSelection.savedPaths.length).toBe(1)

      await addMenu.expectSelectingWorkflowCursors(
        'Saved Workflow',
        'Unsaved Workflow',
      )

      workflowSelection.finishSave(true)
    })

    test('keeps the default cursor on the disabled Nodes item while viewing another workflow', async ({
      page,
      workflowSelection,
    }) => {
      const agentPanel = new AgentPanel(page)
      const addMenu = new AgentComposerAddMenu(page, agentPanel.root)
      await agentPanel.open()
      const topbar = new Topbar(page)
      const saving = topbar.saveWorkflowAs('Unsaved Workflow')
      await expect.poll(() => workflowSelection.savedPaths.length).toBe(1)
      workflowSelection.finishSave(true)
      await saving

      await page
        .getByRole('button', {
          name: enMessages.sideToolbar.newBlankWorkflow,
          exact: true,
        })
        .click()
      await expect(topbar.getActiveTab()).toHaveText('Unsaved Workflow (2)')
      await new NewTabStartScreen(page).dismiss()

      await agentPanel.composer.fill('Start in this workflow')
      await agentPanel.composer.press('Enter')
      await expect.poll(() => workflowSelection.postedMessages.length).toBe(1)

      await agentPanel.composer.fill('@')
      await agentPanel.root
        .getByRole('menuitem', {
          name: enMessages.agent.workflows,
          exact: true,
        })
        .click()
      await agentPanel.root
        .getByRole('menuitem', { name: 'Unsaved Workflow', exact: true })
        .click()
      await agentPanel.root
        .getByTestId('workflow-reference-chip')
        .getByRole('button', {
          name: 'Open Unsaved Workflow',
          exact: true,
        })
        .click()
      await expect(topbar.getActiveTab()).toHaveText('Unsaved Workflow')

      await addMenu.open()
      await addMenu.expectDisabledNodesCursor()
      await addMenu.expectTopLevelPointerCursors()
    })
  },
)
