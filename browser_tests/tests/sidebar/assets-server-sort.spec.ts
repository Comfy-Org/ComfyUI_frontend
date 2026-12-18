import { expect, mergeTests } from '@playwright/test'

import {
  ADDED_PAGED_ASSET_ID,
  NEWEST_PAGED_ASSET_ID,
  OLDEST_PAGED_ASSET_ID,
  pagedAssetPosition,
  pagedAssetsFixture
} from '@e2e/fixtures/pagedAssetsFixture'
import { webSocketFixture } from '@e2e/fixtures/ws'

const test = mergeTests(pagedAssetsFixture, webSocketFixture)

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

test.describe(
  'Assets sidebar - server sort on Cloud',
  { tag: '@cloud' },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.featureFlags.setServerFlagsPersistent({
        asset_management: true
      })
    })

    test('Oldest first starts from an asset that was never loaded and keeps paging', async ({
      comfyPage,
      pagedAssets
    }) => {
      const tab = comfyPage.menu.assetsTab
      await tab.open()
      const firstRenderedId = async () => (await tab.renderedAssetIds()).at(0)
      await expect.poll(firstRenderedId).toBe(NEWEST_PAGED_ASSET_ID)
      expect(pagedAssets.canPageFurther()).toBe(true)

      await tab.openSettingsMenu()
      await tab.sortOldestFirst.click()
      await expect.poll(firstRenderedId).toBe(OLDEST_PAGED_ASSET_ID)

      await test.step('Scrolling loads older-to-newer pages past the first', async () => {
        await expect
          .poll(
            async () => {
              await tab.scrollAssetGridDown()
              return firstRenderedId()
            },
            { timeout: 20_000 }
          )
          .not.toBe(OLDEST_PAGED_ASSET_ID)

        await expect
          .poll(async () => {
            const positions = (await tab.renderedAssetIds()).map(
              pagedAssetPosition
            )
            return (
              positions.length > 1 &&
              positions.every((value, i) => i === 0 || value < positions[i - 1])
            )
          })
          .toBe(true)
      })
    })

    test('Shows an asset a finished job added while sorted by name', async ({
      comfyPage,
      getWebSocket,
      pagedAssets
    }) => {
      const tab = comfyPage.menu.assetsTab
      await tab.open()
      const firstRenderedId = async () => (await tab.renderedAssetIds()).at(0)

      await tab.openSettingsMenu()
      const nameSortedPage = comfyPage.page.waitForResponse((response) =>
        new URL(response.url()).searchParams.has('sort', 'name')
      )
      await tab.sortNameZToA.click()
      await nameSortedPage
      await expect.poll(firstRenderedId).toBe(NEWEST_PAGED_ASSET_ID)

      pagedAssets.addNewest()
      const socket = await getWebSocket()
      socket.send(
        JSON.stringify({
          type: 'status',
          data: { status: { exec_info: { queue_remaining: 0 } } }
        })
      )

      await expect.poll(firstRenderedId).toBe(ADDED_PAGED_ASSET_ID)
    })
  }
)
