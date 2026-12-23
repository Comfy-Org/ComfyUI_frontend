import {
  cloudAppFixture as test,
  waitForCloudApp,
} from '@e2e/fixtures/cloudAppFixture'
import { WorkflowsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  EDITABLE_PROJECT,
  EDITABLE_PROJECT_WORKFLOW,
  EDITABLE_PROJECT_WORKFLOW_NOTE,
} from '@e2e/fixtures/data/cloudProjects'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { mockVersionedProjectWorkflow } from '@e2e/fixtures/utils/cloudProjectVersionedWorkflowMock'
import type { WorkspaceStore } from '@e2e/types/globals'
import { expect } from '@playwright/test'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

test.describe('Cloud project workflow save conflict', { tag: '@cloud' }, () => {
  test('refuses a save from a workflow reopened while its previous save was pending', async ({
    page,
    toast,
  }) => {
    const topbar = new Topbar(page)
    const sidebar = new WorkflowsSidebarTab(page)
    const note = page.getByRole('textbox', { name: 'text', exact: true })
    const { name: workflowName } = EDITABLE_PROJECT_WORKFLOW

    await new CloudWorkspaceMockHelper(page).setup()
    const server = await mockVersionedProjectWorkflow(page)
    await page.goto(
      `${APP_URL}/?project=${EDITABLE_PROJECT.id}&workflowId=${EDITABLE_PROJECT_WORKFLOW.id}`,
    )
    await waitForCloudApp(page)
    await expect(topbar.getActiveTab()).toContainText(workflowName)
    await sidebar.open()

    await test.step('save the first edit and leave the save pending', async () => {
      await note.fill('First edit')
      await note.blur()
      await topbar.triggerTopbarCommand(['File', 'Save'])
      await expect.poll(server.receivedSaves).toBe(1)
    })

    await test.step('close with "Close anyway" and reopen', async () => {
      await topbar.closeWorkflowTab(workflowName)
      const dialog = page.getByRole('dialog', { name: 'Save Changes?' })
      await dialog.getByRole('button', { name: 'Close anyway' }).click()
      await expect(topbar.getWorkflowTab(workflowName)).toHaveCount(0)

      await sidebar.getPersistedItem(workflowName).click()
      await expect(topbar.getActiveTab()).toContainText(workflowName)
      await expect(note).toHaveValue(EDITABLE_PROJECT_WORKFLOW_NOTE)
    })

    await test.step('let the first save finish', async () => {
      server.releaseSaves()
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window.app!.extensionManager as WorkspaceStore).workflow.isBusy,
          ),
        )
        .toBe(false)
      expect(server.answeredSaves).toEqual([{ baseVersion: 2, status: 201 }])
    })

    await test.step('save a second edit', async () => {
      await note.fill('Second edit')
      await note.blur()
      await topbar.triggerTopbarCommand(['File', 'Save'])
      await expect
        .poll(() => server.answeredSaves)
        .toEqual([
          { baseVersion: 2, status: 201 },
          { baseVersion: 2, status: 409 },
        ])
    })

    await expect(
      toast.toastErrors.filter({ hasText: 'version conflict' }),
    ).toBeVisible()
    await expect(note).toHaveValue('Second edit')
    expect(server.latestContent()).toMatchObject({
      nodes: [{ widgets_values: ['First edit'] }],
    })
  })
})
