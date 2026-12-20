import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { AGENT_VIDEO_ASSET } from '@e2e/fixtures/data/assetFixtures'
import { TestIds } from '@e2e/fixtures/selectors'
import { assetPath } from '@e2e/fixtures/utils/paths'

test.describe('Agent-generated video asset (#15381)', { tag: '@cloud' }, () => {
  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.assets.mockCloudAssets({
      assets: [AGENT_VIDEO_ASSET],
      total: 1,
      has_more: false,
    })

    await comfyPage.page.route(
      /\/api\/assets\/[^/]+\/content(\?.*)?$/,
      async (route) =>
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 'ASSET_NOT_FOUND',
            message: 'Asset not found',
          }),
        }),
    )
    await comfyPage.page.route(
      new RegExp(`/api/assets/${AGENT_VIDEO_ASSET.id}/content(\\?.*)?$`),
      async (route) =>
        await route.fulfill({
          path: assetPath('workflowInMedia/workflow.mp4'),
          contentType: 'video/mp4',
        }),
    )
    await comfyPage.page.route(
      /\/api\/view\?(.*&)?filename=blake3%3A2{64}(&.*)?$/,
      async (route) =>
        await route.fulfill({
          path: assetPath('workflowInMedia/workflow.mp4'),
          contentType: 'video/mp4',
        }),
    )
  })

  test('plays the video from its content hash, not a black tile', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    const card = tab.getAssetCardByName('agent_generated_video')
    await expect(card).toBeVisible()

    const video = card.getByTestId(TestIds.assets.videoPreview)
    await expect(video).toBeVisible()
    await expect
      .poll(() => video.evaluate((el: HTMLVideoElement) => el.currentSrc))
      .toContain(
        `/api/view?filename=${encodeURIComponent(AGENT_VIDEO_ASSET.hash ?? '')}`,
      )
    await expect
      .poll(() => video.evaluate((el: HTMLVideoElement) => el.videoWidth))
      .toBeGreaterThan(0)

    await video.click()

    await expect
      .poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime))
      .toBeGreaterThan(0)
  })

  test('dragging the video asset onto the canvas opens its embedded workflow', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    const card = tab.getAssetCardByName('agent_generated_video')
    await expect(card).toBeVisible()

    const targetPosition = { x: 400, y: 100 }
    await card.dragTo(comfyPage.canvas, { targetPosition })

    const getTabName = () => comfyPage.menu.topbar.getActiveTabName()
    await expect
      .poll(getTabName, {
        message:
          'a video asset with an embedded workflow opens in a tab named after it, through the same handleFile path as images',
      })
      .toContain('agent_generated_video')
    await comfyPage.expectNodeCount(2)
  })
})
