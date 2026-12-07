import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { ListProjectsResponse, Project } from '@comfyorg/ingest-types'

import {
  cloudAppFixture as test,
  waitForCloudApp
} from '@e2e/fixtures/cloudAppFixture'
import { TEAM_WORKSPACE } from '@e2e/fixtures/data/cloudWorkspace'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

const DEFAULT_PROJECT: Project = {
  id: 'project-default',
  workspace_id: TEAM_WORKSPACE.id,
  name: 'Default',
  is_default: true,
  writable: true,
  shared_cloud_allowed: true,
  capabilities: { can_change_run_on: true, can_edit: true },
  permissions: {},
  create_time: '2026-01-01T00:00:00Z',
  update_time: '2026-01-01T00:00:00Z'
}

const PROJECTS_AVAILABLE: ListProjectsResponse = {
  projects: [DEFAULT_PROJECT],
  projects_in_use: false,
  quota: { active: 1, max_active: 5, can_create: true }
}

async function mockCloudTeamWorkspace(page: Page) {
  await new CloudWorkspaceMockHelper(page).setup()
}

test.describe('Cloud projects entry', { tag: '@cloud' }, () => {
  test('shows the project entry in the account menu when the workspace has Projects', async ({
    page
  }) => {
    await mockCloudTeamWorkspace(page)
    await page.route('**/api/projects', (route) =>
      route.fulfill(jsonRoute(PROJECTS_AVAILABLE))
    )
    await page.goto(APP_URL)
    await waitForCloudApp(page)

    await page.getByRole('button', { name: 'Current user' }).click()

    await expect(
      page
        .getByTestId('current-user-popover')
        .getByRole('button', { name: 'Project', exact: true })
    ).toBeVisible()
  })

  test('hides the project entry without an error when Projects is not available', async ({
    page
  }) => {
    await mockCloudTeamWorkspace(page)
    let projectRequests = 0
    await page.route('**/api/projects', (route) => {
      projectRequests++
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'projects_not_available',
          message: 'Projects are not available for this workspace'
        })
      })
    })
    await page.goto(APP_URL)
    await waitForCloudApp(page)

    await page.getByRole('button', { name: 'Current user' }).click()

    await expect(page.getByTestId('current-user-popover')).toBeVisible()
    await expect.poll(() => projectRequests).toBeGreaterThan(0)
    await expect(
      page.getByRole('button', { name: 'Project', exact: true })
    ).toHaveCount(0)
    await expect(page.getByTestId(TestIds.toast.panel)).toHaveCount(0)
  })
})
