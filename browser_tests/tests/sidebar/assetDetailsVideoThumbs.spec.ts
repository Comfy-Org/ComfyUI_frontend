import { expect } from '@playwright/test'

import { FAR_VIDEO, test } from '@e2e/fixtures/assetDetailsVideoThumbsFixture'

test.describe(
  'Asset details filmstrip video thumbnails',
  { tag: '@ui' },
  () => {
    test('asks for a video only once its thumbnail scrolls into view', async ({
      comfyPage,
      requestedVideos,
    }) => {
      await comfyPage.featureFlags.setServerFlagsPersistent({
        asset_management: true,
      })
      const tab = comfyPage.menu.assetsTab
      await tab.open()
      await tab.getAssetCardByName('first').dblclick()

      const modal = comfyPage.page.getByTestId('asset-details-modal')
      const filmstrip = modal.getByRole('list', { name: 'Assets in this list' })
      await expect(
        filmstrip.getByTestId('asset-details-thumb-video').first(),
      ).toBeVisible()
      expect(requestedVideos().has(FAR_VIDEO)).toBe(false)

      const farThumb = filmstrip.getByRole('button', { name: FAR_VIDEO })
      await farThumb.scrollIntoViewIfNeeded()

      await expect(
        farThumb.getByTestId('asset-details-thumb-video'),
      ).toBeVisible()
      await expect.poll(() => requestedVideos().has(FAR_VIDEO)).toBe(true)
    })
  },
)
