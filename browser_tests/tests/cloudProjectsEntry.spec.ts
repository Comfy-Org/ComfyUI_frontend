import {
  cloudAppFixture as test,
  waitForCloudApp,
} from '@e2e/fixtures/cloudAppFixture'
import { CurrentUserPopover } from '@e2e/fixtures/components/CurrentUserPopover'
import {
  PROJECTS_AVAILABLE,
  PROJECTS_NOT_AVAILABLE,
} from '@e2e/fixtures/data/cloudProjects'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

test.describe('Cloud projects entry', { tag: '@cloud' }, () => {
  test.beforeEach(async ({ page }) => {
    await new CloudWorkspaceMockHelper(page).setup()
  })

  test('does not show a New project button in the account menu when the workspace has Projects', async ({
    page,
  }) => {
    await page.route('**/api/projects', (route) =>
      route.fulfill(jsonRoute(PROJECTS_AVAILABLE)),
    )
    await page.goto(APP_URL)
    await waitForCloudApp(page)

    await expect(page.getByTestId('assets-tab-button')).toBeVisible()
    await expect(page.getByTestId('projects-tab-button')).toHaveCount(0)

    await page.getByTestId('project-switcher-trigger').click()
    await expect(page.getByTestId('project-switcher-create')).toBeVisible()

    const popover = new CurrentUserPopover(page)
    await popover.open()

    await expect(
      popover.root.getByRole('button', { name: 'New project', exact: true }),
    ).toHaveCount(0)
  })

  test('hides the project entry without an error when Projects is not available', async ({
    page,
  }) => {
    await page.route('**/api/projects', (route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify(PROJECTS_NOT_AVAILABLE),
      }),
    )
    const refusal = page.waitForResponse('**/api/projects')
    await page.goto(APP_URL)
    await waitForCloudApp(page)
    await (await refusal).finished()

    await expect(page.getByTestId('assets-tab-button')).toBeVisible()
    await expect(page.getByTestId('projects-tab-button')).toHaveCount(0)
    await expect(page.getByTestId('project-switcher')).toHaveCount(0)

    await page.getByRole('button', { name: 'Current user' }).click()

    await expect(page.getByTestId('current-user-popover')).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'New project', exact: true }),
    ).toHaveCount(0)
    await expect(page.getByTestId(TestIds.toast.panel)).toHaveCount(0)
  })
})
