import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { SidebarTab } from '@e2e/fixtures/components/SidebarTab'
import { APP_URL, setupCloudApp } from '@e2e/fixtures/utils/cloudAppSetup'
import { workspace } from '@e2e/fixtures/utils/workspaceMocks'
import { expect } from '@playwright/test'

test.describe('Assets deep link', { tag: '@cloud' }, () => {
  test('opens the Assets panel and strips the param', async ({ page }) => {
    test.slow()
    await setupCloudApp(page, { workspace: workspace('personal', 'owner') })
    const assetsTab = new SidebarTab(page, 'assets')

    await page.goto(`${APP_URL}/?assets=1`)

    await expect(assetsTab.selectedTabButton).toBeVisible({
      timeout: 45_000,
    })
    await expect(page).not.toHaveURL(/[?&]assets=/)
  })

  test('strips an unrecognised value without opening the panel', async ({
    page,
  }) => {
    test.slow()
    await setupCloudApp(page, { workspace: workspace('personal', 'owner') })
    const assetsTab = new SidebarTab(page, 'assets')

    await page.goto(`${APP_URL}/?assets=garbage`)

    await page.waitForURL((url) => !url.searchParams.has('assets'), {
      timeout: 45_000,
    })
    await expect(assetsTab.selectedTabButton).toBeHidden()
  })

  test('strips both params when two deep links arrive together', async ({
    page,
  }) => {
    test.slow()
    await setupCloudApp(page, { workspace: workspace('personal', 'owner') })
    const assetsTab = new SidebarTab(page, 'assets')

    await page.goto(`${APP_URL}/?settings=plan-credits&assets=1`)

    await expect(assetsTab.selectedTabButton).toBeVisible({
      timeout: 45_000,
    })
    await expect(page).not.toHaveURL(/[?&]settings=/)
    await expect(page).not.toHaveURL(/[?&]assets=/)
  })
})
