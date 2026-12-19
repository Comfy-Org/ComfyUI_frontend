import { expect } from '@playwright/test'

import {
  NEWEST_PAGED_ASSET_ID,
  pagedAssetPosition,
  pagedAssetsFixture as test,
} from '@e2e/fixtures/pagedAssetsFixture'

test.describe('Assets sidebar - sort while paging', { tag: '@cloud' }, () => {
  test('Changing sort while scrolled partway down re-sorts the list and keeps paging', async ({
    comfyPage,
    pagedAssets,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    const firstRenderedId = () =>
      tab.assetCards.first().getAttribute('data-asset-id')

    const renderedPositions = async () =>
      (await tab.renderedAssetIds()).map(pagedAssetPosition)

    const isStrictlyAscending = (values: number[]) =>
      values.every((value, i) => i === 0 || value > values[i - 1])

    await test.step('Default order heads with the newest asset', async () => {
      await expect.poll(firstRenderedId).toBe(NEWEST_PAGED_ASSET_ID)
      await expect.poll(() => tab.assetGridScrollTop()).toBe(0)
    })

    await test.step('Scroll down until the grid no longer renders the top of the list', async () => {
      await expect
        .poll(
          async () => {
            await tab.scrollAssetGridDown()
            return firstRenderedId()
          },
          { timeout: 20_000 },
        )
        .not.toBe(NEWEST_PAGED_ASSET_ID)

      await expect.poll(() => tab.assetGridScrollTop()).toBeGreaterThan(0)
    })

    const servedBeforeSort = pagedAssets.furthestServed()
    expect(pagedAssets.canPageFurther()).toBe(true)

    await test.step('The grid is showing newest-first before the sort changes', async () => {
      const positions = await renderedPositions()
      expect(positions.length).toBeGreaterThan(1)
      expect(isStrictlyAscending(positions)).toBe(true)
    })

    await test.step('Changing the sort order re-sorts the list while scrolled', async () => {
      await tab.openSettingsMenu()
      await tab.sortOldestFirst.click()

      await expect
        .poll(async () => {
          const positions = await renderedPositions()
          return (
            positions.length > 1 &&
            isStrictlyAscending([...positions].reverse())
          )
        })
        .toBe(true)
    })

    await test.step('The re-sorted list continues to page in more items', async () => {
      await expect
        .poll(
          async () => {
            await tab.scrollAssetGridDown()
            return pagedAssets.furthestServed()
          },
          { timeout: 20_000 },
        )
        .toBeGreaterThan(servedBeforeSort)
    })

    await test.step('Newly paged assets reach the grid in the selected order', async () => {
      const pagedAfterSort = pagedAssets.furthestServed()
      await tab.scrollAssetGridToTop()

      await expect
        .poll(async () => {
          const positions = await renderedPositions()
          return (
            positions.length > 1 &&
            positions[0] >= pagedAfterSort &&
            isStrictlyAscending([...positions].reverse())
          )
        })
        .toBe(true)
    })
  })
})
