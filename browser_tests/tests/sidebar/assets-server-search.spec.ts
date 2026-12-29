import {
  NEWEST_PAGED_ASSET_ID,
  OLDEST_PAGED_ASSET_ID,
  OLDEST_PAGED_ASSET_NAME,
  pagedAssetsFixture as test,
} from '@e2e/fixtures/pagedAssetsFixture'
import { expect } from '@playwright/test'

for (const { distribution, tag } of [
  { distribution: 'local', tag: '@oss' },
  { distribution: 'Cloud', tag: '@cloud' },
]) {
  test.describe(
    `Assets sidebar - server search on ${distribution}`,
    { tag },
    () => {
      test('Finds an asset that was never loaded', async ({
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
          'the oldest asset is on a page that is not loaded yet',
        ).toBe(true)

        await tab.searchInput.fill(OLDEST_PAGED_ASSET_NAME)
        await expect
          .poll(() => tab.renderedAssetIds())
          .toEqual([OLDEST_PAGED_ASSET_ID])

        await tab.searchInput.fill('')
        await expect.poll(firstRenderedId).toBe(NEWEST_PAGED_ASSET_ID)
      })
    },
  )
}
