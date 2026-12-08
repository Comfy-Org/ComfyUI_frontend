import { expect } from '@playwright/test'

import {
  cloudAppFixture as test,
  waitForCloudApp
} from '@e2e/fixtures/cloudAppFixture'
import {
  PROJECTS_AVAILABLE,
  PROJECTS_NOT_AVAILABLE
} from '@e2e/fixtures/data/cloudProjects'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

test.describe('Cloud projects entry', { tag: '@cloud' }, () => {
  test.beforeEach(async ({ page }) => {
    await new CloudWorkspaceMockHelper(page).setup()
  })

  test('shows the project entry in the account menu when the workspace has Projects', async ({
    page
  }) => {
    await page.route('**/api/projects', (route) =>
      route.fulfill(jsonRoute(PROJECTS_AVAILABLE))
    )
    await page.goto(APP_URL)
    await waitForCloudApp(page)

    await page.getByRole('button', { name: 'Current user' }).click()

    await expect(
      page
        .getByTestId('current-user-popover')
        .getByRole('button', { name: 'New project', exact: true })
    ).toBeVisible()
  })

  test('opens Projects from the rail and restores the canvas on close', async ({
    page
  }) => {
    await page.route('**/api/projects', (route) =>
      route.fulfill(jsonRoute(PROJECTS_AVAILABLE))
    )
    await page.goto(APP_URL)
    await waitForCloudApp(page)

    const projectsTab = page.getByTestId('projects-tab-button')
    await expect(projectsTab).toBeVisible()
    await projectsTab.click()

    await expect(page.getByTestId('projects-page')).toBeVisible()
    await expect(projectsTab).toHaveClass(/side-bar-button-selected/)
    await expect(
      page.locator('#graph-canvas-container > div[inert]')
    ).toHaveCount(1)

    await page.getByTestId('projects-page-close').click()

    await expect(page.getByTestId('projects-page')).toHaveCount(0)
    await expect(projectsTab).not.toHaveClass(/side-bar-button-selected/)
    await expect(
      page.locator('#graph-canvas-container > div[inert]')
    ).toHaveCount(0)
    await expect(page.locator('#graph-canvas')).toBeVisible()
  })

  test('blocks graph editing shortcuts while Projects is open and restores them on close', async ({
    page
  }) => {
    await page.route('**/api/projects', (route) =>
      route.fulfill(jsonRoute(PROJECTS_AVAILABLE))
    )
    await page.goto(APP_URL)
    await waitForCloudApp(page)

    await expect
      .poll(() => page.evaluate(() => window.app?.graph.nodes.length ?? 0))
      .toBeGreaterThan(0)

    const initialState = await page.evaluate(() => {
      const app = window.app
      if (!app) throw new Error('window.app not ready')
      const nodes = app.graph.nodes
      app.canvas.selectNode(nodes[0])
      return {
        nodes: nodes.length,
        groups: app.graph.groups.length
      }
    })

    await page.getByTestId('projects-tab-button').click()
    await expect(page.getByTestId('projects-page')).toBeVisible()

    await page.keyboard.press('ControlOrMeta+z')
    await page.keyboard.press('ControlOrMeta+g')
    await page.keyboard.press('Delete')

    await page.getByTestId('projects-page-close').focus()
    await page.keyboard.press('Delete')

    await page.getByTestId('projects-page-close').click()
    await expect(page.getByTestId('projects-page')).toHaveCount(0)

    expect(
      await page.evaluate(() => ({
        nodes: window.app?.graph.nodes.length ?? 0,
        groups: window.app?.graph.groups.length ?? 0
      }))
    ).toEqual(initialState)

    await page.locator('#graph-canvas').focus()
    await page.keyboard.press('ControlOrMeta+g')
    await expect
      .poll(() => page.evaluate(() => window.app?.graph.groups.length ?? 0))
      .toBe(initialState.groups + 1)
  })

  test('does not paste a copied graph node while Projects is open and pastes normally after close', async ({
    page
  }) => {
    await page.route('**/api/projects', (route) =>
      route.fulfill(jsonRoute(PROJECTS_AVAILABLE))
    )
    await page.goto(APP_URL)
    await waitForCloudApp(page)

    await expect
      .poll(() => page.evaluate(() => window.app?.graph.nodes.length ?? 0))
      .toBeGreaterThan(0)

    const initialNodeCount = await page.evaluate(() => {
      const app = window.app
      if (!app) throw new Error('window.app not ready')
      const note = window.LiteGraph?.createNode('Note')
      if (!note) throw new Error('Note node type unavailable')
      app.graph.add(note)
      app.canvas.selectNode(note)
      return app.graph.nodes.length
    })

    await page.locator('#graph-canvas').focus()
    await page.keyboard.press('ControlOrMeta+c')

    await page.getByTestId('projects-tab-button').click()
    await expect(page.getByTestId('projects-page')).toBeVisible()

    await page.getByTestId('projects-page-close').focus()
    await page.keyboard.press('ControlOrMeta+v')

    await page.getByTestId('projects-page-close').click()
    await expect(page.getByTestId('projects-page')).toHaveCount(0)

    expect(await page.evaluate(() => window.app?.graph.nodes.length ?? 0)).toBe(
      initialNodeCount
    )

    await page.locator('#graph-canvas').focus()
    await page.keyboard.press('ControlOrMeta+v')
    await expect
      .poll(() => page.evaluate(() => window.app?.graph.nodes.length ?? 0))
      .toBe(initialNodeCount + 1)
  })

  test('restores the workflow when Comfy.UseNewMenu is set to Disabled while Projects is open', async ({
    page
  }) => {
    await page.route('**/api/projects', (route) =>
      route.fulfill(jsonRoute(PROJECTS_AVAILABLE))
    )
    await page.goto(APP_URL)
    await waitForCloudApp(page)

    await page.getByTestId('projects-tab-button').click()
    await expect(page.getByTestId('sidebar-full-page')).toBeVisible()

    await page.evaluate(async () => {
      const app = window.app
      if (!app) throw new Error('window.app not ready')
      await app.extensionManager.setting.set('Comfy.UseNewMenu', 'Disabled')
    })

    await expect(page.getByTestId('sidebar-full-page')).toHaveCount(0)
    await expect(
      page.locator('#graph-canvas-container > div[inert]')
    ).toHaveCount(0)
    await expect(page.locator('#graph-canvas')).toBeVisible()
  })

  test('hides the Projects rail entry and account menu button without an error when Projects is not available', async ({
    page
  }) => {
    await page.route('**/api/projects', (route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify(PROJECTS_NOT_AVAILABLE)
      })
    )
    const refusal = page.waitForResponse('**/api/projects')
    await page.goto(APP_URL)
    await waitForCloudApp(page)
    await (await refusal).finished()

    await expect(page.getByTestId('assets-tab-button')).toBeVisible()
    await expect(page.getByTestId('projects-tab-button')).toHaveCount(0)

    await page.getByRole('button', { name: 'Current user' }).click()

    await expect(page.getByTestId('current-user-popover')).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'New project', exact: true })
    ).toHaveCount(0)
    await expect(page.getByTestId(TestIds.toast.panel)).toHaveCount(0)
  })
})
