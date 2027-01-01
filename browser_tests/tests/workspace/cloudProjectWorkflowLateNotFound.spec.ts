import type {
  WorkflowListResponse,
  WorkflowResponse,
} from '@comfyorg/ingest-types'
import {
  cloudAppFixture as test,
  waitForCloudApp,
} from '@e2e/fixtures/cloudAppFixture'
import { WorkflowsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  EDITABLE_PROJECT,
  EDITABLE_PROJECT_WORKFLOW,
  EDITABLE_PROJECT_WORKFLOW_CONTENT,
  EDITABLE_PROJECT_WORKFLOW_NOTE,
  PROJECTS_WITH_EDITABLE,
} from '@e2e/fixtures/data/cloudProjects'
import { TEAM_WORKSPACE } from '@e2e/fixtures/data/cloudWorkspace'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { deferred } from '@e2e/fixtures/utils/agentDeferred'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

const OTHER_WORKFLOW = {
  ...EDITABLE_PROJECT_WORKFLOW,
  id: 'wf-studio-2',
  name: 'older-campaign',
  updated_at: '2026-01-01T00:00:00Z',
} satisfies WorkflowResponse

const NOT_FOUND = { code: 'not_found', message: 'Workflow not found' }

/**
 * Reloads into the Studio project as a deployment switch does, so startup
 * opens its newest workflow. The first content read for that workflow waits for `answerStartup`.
 */
async function bootWithHeldStartupRead(page: Page) {
  const answer = deferred<'content' | 'not-found'>()
  const startupRead = deferred<void>()
  let newestReads = 0

  await new CloudWorkspaceMockHelper(page).setup()
  await page.route('**/api/features', (route) =>
    route.fulfill(jsonRoute({ open_latest_saved_workflow_enabled: true })),
  )
  await page.addInitScript(
    (selection) => {
      sessionStorage.setItem(
        'Comfy.DeploymentSwitch.Project',
        JSON.stringify(selection),
      )
    },
    { workspaceId: TEAM_WORKSPACE.id, projectId: EDITABLE_PROJECT.id },
  )
  await page.route('**/api/projects', (route) =>
    route.fulfill(jsonRoute(PROJECTS_WITH_EDITABLE)),
  )

  const rows = [EDITABLE_PROJECT_WORKFLOW, OTHER_WORKFLOW]
  async function answerNewestContent(route: Route) {
    newestReads++
    if (newestReads > 1)
      return route.fulfill(jsonRoute(EDITABLE_PROJECT_WORKFLOW_CONTENT))
    startupRead.resolve()
    const outcome = await answer.promise
    return route.fulfill(
      outcome === 'content'
        ? jsonRoute(EDITABLE_PROJECT_WORKFLOW_CONTENT)
        : { ...jsonRoute(NOT_FOUND), status: 404 },
    )
  }
  await page.route('**/api/workflows**', (route) => {
    const request = route.request()
    if (request.method() !== 'GET') return route.fallback()
    const { pathname } = new URL(request.url())
    if (pathname.endsWith('/api/workflows')) {
      const data =
        request.headers()['x-comfy-project-id'] === EDITABLE_PROJECT.id
          ? rows
          : []
      const body: WorkflowListResponse = {
        data,
        pagination: { has_more: false, limit: 100, offset: 0, total: 0 },
      }
      return route.fulfill(jsonRoute(body))
    }
    const row = rows.find(({ id }) => pathname.includes(`/${id}`))
    if (!row) return route.fallback()
    if (pathname.endsWith('/content'))
      return row === EDITABLE_PROJECT_WORKFLOW
        ? answerNewestContent(route)
        : route.fulfill(jsonRoute(EDITABLE_PROJECT_WORKFLOW_CONTENT))
    return route.fulfill(jsonRoute(row))
  })

  await page.goto(APP_URL)
  await startupRead.promise
  await waitForCloudApp(page)
  await expect(page.getByTestId('app-loading-overlay')).toBeHidden({
    timeout: 8000,
  })
  return { answerStartup: answer.resolve }
}

test.describe(
  'Cloud project workflow after a timed-out startup read',
  { tag: '@cloud' },
  () => {
    test('a late 404 keeps the reopened workflow and its unsaved edit', async ({
      page,
    }) => {
      const topbar = new Topbar(page)
      const sidebar = new WorkflowsSidebarTab(page)
      const note = page.getByRole('textbox', { name: 'text', exact: true })
      const newest = EDITABLE_PROJECT_WORKFLOW.name
      const { answerStartup } = await bootWithHeldStartupRead(page)
      try {
        await sidebar.open()

        await test.step('reopen and edit the newest workflow', async () => {
          await sidebar.getPersistedItem(newest).click()
          await expect(topbar.getActiveTab()).toContainText(newest)
          await expect(note).toHaveValue(EDITABLE_PROJECT_WORKFLOW_NOTE)
          await note.fill('Unsaved edit')
          await note.blur()
        })

        await test.step('switch to another workflow', async () => {
          await sidebar.getPersistedItem(OTHER_WORKFLOW.name).click()
          await expect(topbar.getActiveTab()).toContainText(OTHER_WORKFLOW.name)
        })

        await test.step('the startup read answers 404', async () => {
          const response = page.waitForResponse(
            (res) =>
              res.status() === 404 &&
              res.url().includes(`/${EDITABLE_PROJECT_WORKFLOW.id}/content`),
          )
          answerStartup('not-found')
          await (await response).finished()
        })

        await expect(topbar.getActiveTab()).toContainText(OTHER_WORKFLOW.name)
        await expect(sidebar.getPersistedItem(newest)).toBeVisible()
        await topbar.getWorkflowTab(newest).click()
        await expect(topbar.getActiveTab()).toContainText(newest)
        await expect(note).toHaveValue('Unsaved edit')
      } finally {
        answerStartup('content')
      }
    })
  },
)
