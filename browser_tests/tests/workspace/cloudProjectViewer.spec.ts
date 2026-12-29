import {
  cloudAppFixture as test,
  waitForCloudApp,
} from '@e2e/fixtures/cloudAppFixture'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  VIEWER_PROJECT,
  VIEWER_PROJECT_WORKFLOW,
  VIEWER_PROJECT_WORKFLOW_NAME,
} from '@e2e/fixtures/data/cloudProjects'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import {
  editActiveGraph,
  mockViewerProject,
} from '@e2e/fixtures/utils/cloudProjectViewerMocks'
import { expect } from '@playwright/test'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

test.describe('Cloud project viewer role', { tag: '@cloud' }, () => {
  test.beforeEach(async ({ page }) => {
    await new CloudWorkspaceMockHelper(page).setup()
  })

  test('hides New blank workflow and Run in a project the user can only view', async ({
    page,
  }) => {
    await mockViewerProject(page)
    await page.goto(APP_URL)
    await waitForCloudApp(page)

    const switcher = page.getByTestId('project-switcher-trigger')
    const newBlank = page.getByRole('button', { name: 'New blank workflow' })
    const run = page.getByTestId(TestIds.topbar.queueButton)
    await expect(newBlank).toBeVisible()
    await expect(run).toBeVisible()

    await switcher.click()
    await page.getByRole('menuitemradio', { name: VIEWER_PROJECT.name }).click()
    await expect(switcher).toContainText(VIEWER_PROJECT.name)

    await expect(newBlank).toBeHidden()
    await expect(run).toBeHidden()

    await switcher.click()
    await page.getByRole('menuitemradio', { name: 'Default' }).click()

    await expect(newBlank).toBeVisible()
    await expect(run).toBeVisible()
  })

  test('closing an edited project workflow as a viewer offers no Save and writes nothing', async ({
    page,
  }) => {
    const topbar = new Topbar(page)
    const writes = await mockViewerProject(page)
    const workflowName = VIEWER_PROJECT_WORKFLOW_NAME

    await page.goto(
      `${APP_URL}/?project=${VIEWER_PROJECT.id}&workflowId=${VIEWER_PROJECT_WORKFLOW.id}`,
    )
    await waitForCloudApp(page)
    await expect(topbar.getActiveTab()).toContainText(workflowName)

    await editActiveGraph(page)
    await topbar.closeWorkflowTab(workflowName)

    const dialog = page.getByRole('dialog', { name: 'Close without saving?' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Save' })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Close anyway' }).click()

    await expect(dialog).toBeHidden()
    await expect(topbar.getWorkflowTab(workflowName)).toHaveCount(0)
    expect(writes).toEqual([])
  })
})
