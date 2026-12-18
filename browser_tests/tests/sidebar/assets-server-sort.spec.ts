import { expect } from '@playwright/test'

import {
  NEWEST_PAGED_ASSET_ID,
  OLDEST_PAGED_ASSET_ID,
  pagedAssetsFixture as test
} from '@e2e/fixtures/pagedAssetsFixture'

test.describe('Assets sidebar - server sort', { tag: '@oss' }, () => {
  test('Oldest first starts from an asset that was never loaded', async ({
    comfyPage,
    pagedAssets
  }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({
      assets: true,
      asset_management: true
    })
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    const firstRenderedId = async () => (await tab.renderedAssetIds()).at(0)
    await expect.poll(firstRenderedId).toBe(NEWEST_PAGED_ASSET_ID)
    expect(pagedAssets.canPageFurther()).toBe(true)

    await tab.openSettingsMenu()
    await tab.sortOldestFirst.click()
    await expect.poll(firstRenderedId).toBe(OLDEST_PAGED_ASSET_ID)

    await tab.sortNewestFirst.click()
    await expect.poll(firstRenderedId).toBe(NEWEST_PAGED_ASSET_ID)
  })

  test('Shows no sort options while asset management is off', async ({
    comfyPage
  }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({
      assets: true,
      asset_management: false
    })
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.openSettingsMenu()

    await expect(tab.listViewOption).toBeVisible()
    await expect(tab.sortOldestFirst).toBeHidden()
  })
})
