import { expect, mergeTests } from '@playwright/test'

import {
  ADDED_PAGED_ASSET_ID,
  NEWEST_PAGED_ASSET_ID,
  OLDEST_PAGED_ASSET_ID,
  PAGED_ASSETS_PAGE_SIZE,
  pagedAssetPosition,
  pagedAssetsFixture
} from '@e2e/fixtures/pagedAssetsFixture'
import { ExecutionHelper } from '@e2e/fixtures/helpers/ExecutionHelper'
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
      const renderedPositions = async () =>
        (await tab.renderedAssetIds()).map(pagedAssetPosition)
      const newest = pagedAssetPosition(NEWEST_PAGED_ASSET_ID)
      const oldest = pagedAssetPosition(OLDEST_PAGED_ASSET_ID)

      await expect
        .poll(async () => (await renderedPositions()).at(0))
        .toBe(newest)
      expect(
        pagedAssets.canPageFurther(),
        'the oldest asset is on a page the newest-first list has not loaded'
      ).toBe(true)

      await tab.openSettingsMenu()
      await tab.sortOldestFirst.click()
      await expect
        .poll(async () => (await renderedPositions()).at(0))
        .toBe(oldest)

      await test.step('Scrolling past the first page shows later pages in the same order', async () => {
        await expect
          .poll(
            async () => {
              await tab.scrollAssetGridDown()
              return (await renderedPositions()).at(0)
            },
            { timeout: 8_000 }
          )
          .toBeLessThan(oldest - PAGED_ASSETS_PAGE_SIZE)

        await expect
          .poll(async () => {
            const positions = await renderedPositions()
            return (
              positions.length > 1 &&
              positions.every((value, i) => i === 0 || value < positions[i - 1])
            )
          })
          .toBe(true)
      })
    })

    test('Refreshes a name-sorted list when a job finishes', async ({
      comfyPage,
      getWebSocket,
      pagedAssets
    }) => {
      const tab = comfyPage.menu.assetsTab
      await tab.open()
      const firstRenderedId = async () => (await tab.renderedAssetIds()).at(0)

      await tab.openSettingsMenu()
      const nameSortedPage = comfyPage.page.waitForResponse(
        (response) =>
          new URL(response.url()).searchParams.get('sort') === 'name'
      )
      await tab.sortZToA.click()
      await nameSortedPage
      await expect.poll(firstRenderedId).toBe(NEWEST_PAGED_ASSET_ID)

      pagedAssets.addNewest()
      const execution = new ExecutionHelper(comfyPage, await getWebSocket())
      await expect(async () => {
        execution.status(0)
        expect(await firstRenderedId()).toBe(ADDED_PAGED_ASSET_ID)
      }).toPass({ timeout: 5_000 })
    })
  }
)
