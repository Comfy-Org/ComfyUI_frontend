import { STABLE_INPUT_IMAGE } from '@e2e/fixtures/data/assetFixtures'
import { WEB_SESSION_COOKIE } from '@e2e/fixtures/data/webSession'
import { TEAM_WORKSPACE } from '@e2e/fixtures/data/workspaceSwitcher'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { mockViewFiles } from '@e2e/fixtures/utils/viewFileMocks'
import { webSessionTest as test } from '@e2e/fixtures/webSessionFixture'
import { expect } from '@playwright/test'

test.describe('Open an uploaded asset as a workflow', { tag: '@cloud' }, () => {
  test.use({
    firebaseLogin: false,
    serverFeatures: { assets: true },
    initialLocalStorage: {
      'Comfy.Workspace.LastWorkspaceId': TEAM_WORKSPACE.id,
    },
  })

  test('opens the workflow embedded in a PNG uploaded to a team workspace', async ({
    comfyPage,
    page,
  }) => {
    const contentRequests: Record<string, string>[] = []
    await comfyPage.assets.mockCloudAssets({
      assets: [STABLE_INPUT_IMAGE],
      total: 1,
      has_more: false,
    })
    await mockViewFiles(page, {})
    await page.route(
      `**/api/assets/${STABLE_INPUT_IMAGE.id}/content`,
      async (route) => {
        const headers = await route.request().allHeaders()
        contentRequests.push(headers)
        await route.fulfill(
          headers['x-comfy-workspace-id'] === TEAM_WORKSPACE.id
            ? { path: assetPath('workflowInMedia/workflow_itxt.png') }
            : { status: 404 },
        )
      },
    )

    await test.step('open the uploaded PNG as a workflow', async () => {
      const tab = comfyPage.menu.assetsTab
      await tab.open({ waitForAssets: false })
      await tab.switchToImported()
      await tab.rightClickAsset('reference_photo')
      await tab.contextMenuItem('Open as workflow in new tab').click()
    })

    await test.step('verify the embedded workflow opened in its own tab', async () => {
      await expect
        .poll(() => comfyPage.menu.topbar.getTabNames())
        .toEqual(['Unsaved Workflow', 'reference_photo'])
      await expect
        .poll(() => comfyPage.menu.topbar.getActiveTabName())
        .toBe('reference_photo')
      await expect
        .poll(() =>
          page.evaluate(() => window.app!.graph.nodes.map(({ type }) => type)),
        )
        .toEqual(['EmptyLatentImage'])
    })

    await test.step('verify the file was requested for the team workspace', () => {
      expect(contentRequests).toEqual([
        expect.objectContaining({
          cookie: expect.stringContaining(
            `${WEB_SESSION_COOKIE.name}=${WEB_SESSION_COOKIE.value}`,
          ),
          'x-comfy-workspace-id': TEAM_WORKSPACE.id,
        }),
      ])
    })
  })
})
