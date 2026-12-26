import type {
  ListProjectsResponse,
  Project,
  WorkflowListResponse,
  WorkflowResponse,
  WorkflowVersionContentResponse,
} from '@comfyorg/ingest-types'
import {
  cloudAppFixture as test,
  waitForCloudApp,
} from '@e2e/fixtures/cloudAppFixture'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { PROJECTS_AVAILABLE } from '@e2e/fixtures/data/cloudProjects'
import { TEAM_WORKSPACE } from '@e2e/fixtures/data/cloudWorkspace'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import type { Route } from '@playwright/test'
import { expect } from '@playwright/test'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

const STUDIO_PROJECT: Project = {
  id: 'proj-studio',
  workspace_id: TEAM_WORKSPACE.id,
  name: 'Studio',
  is_default: false,
  writable: true,
  can_publish: false,
  can_cancel_runs: true,
  shared_cloud_allowed: true,
  capabilities: { can_change_run_on: true, can_edit: true },
  permissions: { 'project.workflow': 'write' },
  create_time: '2026-01-01T00:00:00Z',
  update_time: '2026-01-01T00:00:00Z',
}

const EMPTY_PROJECT: Project = {
  ...STUDIO_PROJECT,
  id: 'proj-empty',
  name: 'Autumn campaign',
}

const PROJECTS_LIST: ListProjectsResponse = {
  ...PROJECTS_AVAILABLE,
  projects: [PROJECTS_AVAILABLE.projects[0], STUDIO_PROJECT, EMPTY_PROJECT],
  projects_in_use: true,
  quota: { active: 2, max_active: 25, can_create: true },
}

const STUDIO_WORKFLOW: WorkflowResponse = {
  id: 'wf-studio-1',
  name: 'studio-campaign',
  latest_version: 2,
  project_id: 'proj-studio',
  created_at: '2026-01-01T00:00:00Z',
  created_by: 'u-alice',
  delete_restorable: true,
  updated_at: '2026-01-02T00:00:00Z',
}

const STUDIO_WORKFLOW_CONTENT: WorkflowVersionContentResponse = {
  id: 'ver-2',
  version: 2,
  created_at: '2026-01-02T00:00:00Z',
  created_by: 'u-alice',
  workflow_json: {
    id: '11111111-1111-4111-8111-111111111111',
    revision: 0,
    last_node_id: 0,
    last_link_id: 0,
    nodes: [],
    links: [],
    groups: [],
    config: {},
    extra: {},
    version: 0.4,
  },
}

function handleStudioWorkflowRequest(
  route: Route,
  method: string,
  pathname: string,
) {
  if (method === 'GET' && pathname.endsWith('/api/workflows/wf-studio-1')) {
    return route.fulfill(jsonRoute(STUDIO_WORKFLOW))
  }
  if (
    method === 'GET' &&
    pathname.endsWith('/api/workflows/wf-studio-1/content')
  ) {
    return route.fulfill(jsonRoute(STUDIO_WORKFLOW_CONTENT))
  }
  if (method === 'DELETE' && pathname.endsWith('/api/workflows/wf-studio-1')) {
    return route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'permission_denied',
        message: 'Viewer cannot delete workflows',
      }),
    })
  }
  return route.fulfill({ status: 404, body: '' })
}

test.describe('Cloud project workflows panel', { tag: '@cloud' }, () => {
  test.beforeEach(async ({ page }) => {
    await new CloudWorkspaceMockHelper(page).setup()
  })

  test('reads userdata in default project and /api/workflows in non-default projects', async ({
    page,
  }) => {
    await page.route('**/api/projects', (route) =>
      route.fulfill(jsonRoute(PROJECTS_LIST)),
    )

    await page.route('**/api/userdata**', (route) => {
      const url = new URL(route.request().url())
      if (url.searchParams.get('dir') === 'workflows') {
        return route.fulfill(
          jsonRoute([
            {
              path: 'default-only-flow.json',
              modified: 1700000000000,
              size: 128,
            },
          ]),
        )
      }
      return route.fulfill({ status: 404, body: '' })
    })

    const workflowRequests: Array<{
      method: string
      path: string
      projectId: string | null
    }> = []

    await page.route('**/api/workflows**', (route) => {
      const req = route.request()
      const url = new URL(req.url())
      const projectId = req.headers()['x-comfy-project-id'] ?? null
      workflowRequests.push({
        method: req.method(),
        path: url.pathname,
        projectId,
      })

      if (req.method() === 'GET' && url.pathname.endsWith('/api/workflows')) {
        const rows = projectId === 'proj-studio' ? [STUDIO_WORKFLOW] : []
        const body: WorkflowListResponse = {
          data: rows,
          pagination: {
            has_more: false,
            limit: 100,
            offset: 0,
            total: rows.length,
          },
        }
        return route.fulfill(jsonRoute(body))
      }

      return handleStudioWorkflowRequest(route, req.method(), url.pathname)
    })

    await page.goto(APP_URL)
    await waitForCloudApp(page)

    await page.getByRole('button', { name: 'Workflows' }).click()
    const sidebar = page.getByTestId('workflows-sidebar')
    await expect(sidebar).toBeVisible()
    await expect(sidebar.getByText('default-only-flow')).toBeVisible()

    const studioList = page.waitForResponse(
      (res) =>
        res.url().includes('/api/workflows') &&
        res.request().method() === 'GET' &&
        res.request().headers()['x-comfy-project-id'] === 'proj-studio',
    )
    await page.getByTestId('project-switcher-trigger').click()
    await page.getByRole('menuitemradio', { name: 'Studio' }).click()
    await studioList

    await expect(sidebar.getByText('studio-campaign')).toBeVisible()
    await expect(sidebar.getByText('default-only-flow')).toHaveCount(0)

    const contentFetch = page.waitForResponse((res) =>
      res.url().includes('/api/workflows/wf-studio-1/content'),
    )
    await sidebar.getByText('studio-campaign').click()
    await contentFetch

    const openCalls = workflowRequests.filter((r) =>
      r.path.includes('/wf-studio-1'),
    )
    expect(openCalls.every((r) => r.projectId === null)).toBe(true)

    await sidebar.getByText('studio-campaign').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    const deleteDialog = page.getByRole('dialog', { name: 'Delete workflow?' })
    await expect(deleteDialog).toBeVisible()
    await expect(
      deleteDialog.getByText('Are you sure you want to delete this workflow?'),
    ).toBeVisible()
    await expect(deleteDialog.getByRole('listitem')).toHaveText(
      'studio-campaign',
    )
    await expect(
      deleteDialog.getByText(
        "You can contact support to restore it within 30 days. After that, it's permanently deleted.",
      ),
    ).toBeVisible()
    await deleteDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(deleteDialog).toBeHidden()
    expect(workflowRequests.some((r) => r.method === 'DELETE')).toBe(false)

    await sidebar.getByText('studio-campaign').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await expect(deleteDialog).toBeVisible()
    await deleteDialog.getByRole('button', { name: 'Delete workflow' }).click()

    await expect(
      page.getByRole('region', { name: /Notifications/ }),
    ).toContainText('permission_denied')

    const emptyList = page.waitForResponse(
      (res) =>
        res.url().includes('/api/workflows') &&
        res.request().method() === 'GET' &&
        res.request().headers()['x-comfy-project-id'] === 'proj-empty',
    )
    await page.getByTestId('project-switcher-trigger').click()
    await page.getByRole('menuitemradio', { name: 'Autumn campaign' }).click()
    await emptyList

    await expect(sidebar.getByText('No workflows found.')).toBeVisible()
  })

  test('opens a non-default project workflow from ?project= and ?workflowId= without calling sidebar-file', async ({
    page,
  }) => {
    const topbar = new Topbar(page)
    const sidebarFileRequests: string[] = []

    await page.route('**/api/projects', (route) =>
      route.fulfill(jsonRoute(PROJECTS_LIST)),
    )
    await page.route('**/api/workflows**', (route) => {
      const req = route.request()
      const url = new URL(req.url())
      const projectId = req.headers()['x-comfy-project-id'] ?? null
      if (url.pathname.includes('/sidebar-file')) {
        sidebarFileRequests.push(url.pathname)
      }
      if (req.method() === 'GET' && url.pathname.endsWith('/api/workflows')) {
        const rows = projectId === 'proj-studio' ? [STUDIO_WORKFLOW] : []
        const body: WorkflowListResponse = {
          data: rows,
          pagination: {
            has_more: false,
            limit: 100,
            offset: 0,
            total: rows.length,
          },
        }
        return route.fulfill(jsonRoute(body))
      }
      return handleStudioWorkflowRequest(route, req.method(), url.pathname)
    })

    await page.goto(`${APP_URL}/?project=proj-studio&workflowId=wf-studio-1`)
    await waitForCloudApp(page)

    await expect(page.getByTestId('project-switcher-trigger')).toContainText(
      'Studio',
    )
    await expect(topbar.getActiveTab()).toContainText('studio-campaign')
    await expect
      .poll(() => {
        const url = new URL(page.url())
        return {
          project: url.searchParams.get('project'),
          workflowId: url.searchParams.get('workflowId'),
        }
      })
      .toEqual({ project: null, workflowId: null })
    expect(sidebarFileRequests).toEqual([])
  })

  test('shows the project not-found toast when ?project= names an unknown project', async ({
    page,
  }) => {
    const contentRequests: string[] = []

    await page.route('**/api/projects', (route) =>
      route.fulfill(jsonRoute(PROJECTS_LIST)),
    )
    await page.route('**/api/workflows**', (route) => {
      const url = new URL(route.request().url())
      if (
        url.pathname.includes('/content') ||
        url.pathname.includes('/sidebar-file')
      ) {
        contentRequests.push(url.pathname)
      }
      return route.fulfill(
        jsonRoute({
          data: [],
          pagination: { has_more: false, limit: 100, offset: 0, total: 0 },
        }),
      )
    })

    await page.goto(`${APP_URL}/?project=proj-missing&workflowId=wf-studio-1`)
    await waitForCloudApp(page)

    await expect(
      page.getByRole('region', { name: /Notifications/ }),
    ).toContainText(
      "This project can't be found. It may have been removed, or you may no longer have access.",
    )
    await expect
      .poll(() => {
        const url = new URL(page.url())
        return {
          project: url.searchParams.get('project'),
          workflowId: url.searchParams.get('workflowId'),
        }
      })
      .toEqual({ project: null, workflowId: null })
    expect(contentRequests).toEqual([])
  })
})
