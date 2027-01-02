import {
  NEWEST_PAGED_ASSET_ID,
  OLDEST_PAGED_ASSET_ID,
  pagedAssetsFixture as test,
} from '@e2e/fixtures/pagedAssetsFixture'
import { expect } from '@playwright/test'

for (const { distribution, tag } of [
  { distribution: 'local', tag: '@oss' },
  { distribution: 'Cloud', tag: '@cloud' },
]) {
  test.describe(
    `Assets sidebar - server filters on ${distribution}`,
    { tag },
    () => {
      test('Finds the only video on a page that was never loaded', async ({
        comfyPage,
        pagedAssets,
      }) => {
        await comfyPage.featureFlags.setServerFlagsPersistent({
          assets: true,
          asset_management: true,
        })
        const tab = comfyPage.menu.assetsTab
        await tab.open()
        const firstRenderedId = async () => (await tab.renderedAssetIds()).at(0)
        await expect.poll(firstRenderedId).toBe(NEWEST_PAGED_ASSET_ID)
        expect(
          pagedAssets.canPageFurther(),
          'the video is on a page that is not loaded yet',
        ).toBe(true)

        await tab.openFilterMenu()
        await tab.toggleMediaTypeFilter('video')
        await expect
          .poll(() => tab.renderedAssetIds())
          .toEqual([OLDEST_PAGED_ASSET_ID])
        expect(
          pagedAssets.canPageFurther(),
          'the video came from the server, not from loading every page',
        ).toBe(true)

        await test.step('A date filter narrows the videos further', async () => {
          await tab.selectDateFilter('Past 7 days')
          await tab.closeFilterMenu()
          await expect(tab.emptyStateMessage).toBeVisible()
          await expect(tab.assetCards).toHaveCount(0)
        })

        await tab.removeFilterButton('Past 7 days').click()
        await expect
          .poll(() => tab.renderedAssetIds())
          .toEqual([OLDEST_PAGED_ASSET_ID])

        await tab.removeFilterButton('Video').click()
        await expect.poll(firstRenderedId).toBe(NEWEST_PAGED_ASSET_ID)
      })
    },
  )
}
