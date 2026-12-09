import { expect } from '@playwright/test'

import type { Asset, ListAssetsResponse } from '@comfyorg/ingest-types'
import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'

// The assets sidebar's attribute filter menu only renders in cloud mode
// (`MediaAssetFilterBar.vue` gates the filter menu behind `isCloud`).
// We tag tests `@cloud` so they run against the cloud Playwright project,
// and register `/api/assets` route handlers as auto fixtures — Playwright
// runs auto fixtures before the `comfyPage` fixture's internal `setup()`,
// so the page first-loads with mocks already in place.
//
// Use `waitForAssets()` not `waitForAssets(MIXED_ASSETS.length)`: VirtualGrid
// can virtualize the 3D card out of the initial render (#11635). Filtering
// reads the full store, so the per-filter count assertions still cover the
// behavior.

const now = Date.now()
const ages = [0, 86_400_000, 8 * 86_400_000, 40 * 86_400_000]
const MIXED_ASSETS: Asset[] = (['images', 'video', 'audio', '3D'] as const).map(
  (kind, i) => {
    const ext = { images: 'png', video: 'mp4', audio: 'wav', '3D': 'glb' }[kind]
    const filename = `output_${kind}-${String(i + 1).padStart(3, '0')}.${ext}`
    const createdAt = new Date(now - (ages[i] ?? 0)).toISOString()
    return {
      id: `${kind}-${String(i + 1).padStart(3, '0')}`,
      name: filename,
      tags: ['output'],
      preview_url: `/api/view?filename=${filename}&type=output`,
      created_at: createdAt,
      updated_at: createdAt
    }
  }
)

// MediaAssetCard renders the filename *without* extension via
// getFilenameDetails(...).filename, so card-text matching uses the basename.
const imageCardName = 'output_images-001'
const videoCardName = 'output_video-002'
const audioCardName = 'output_audio-003'
const threeDCardName = 'output_3D-004'

function makeAssetsResponse(assets: Asset[]): ListAssetsResponse {
  return { assets, total: assets.length, has_more: false }
}

const test = comfyPageFixture.extend<{
  stubCloudAssets: void
  stubInputFiles: void
}>({
  stubCloudAssets: [
    async ({ page }, use) => {
      const pattern = /\/api\/assets(?:\?.*)?$/
      await page.route(pattern, (route) => {
        const url = new URL(route.request().url())
        const csv = (key: string) =>
          (url.searchParams.get(key) ?? '').split(',').filter(Boolean)
        const tagsAny = csv('tags_any')
        const includeTags = csv('include_tags')
        const tagsNone = csv('tags_none')

        if (url.searchParams.get('after')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(makeAssetsResponse([]))
          })
        }

        const matches = MIXED_ASSETS.filter((asset) => {
          if (tagsNone.some((tag) => asset.tags?.includes(tag))) return false
          if (
            includeTags.length &&
            !includeTags.every((tag) => asset.tags?.includes(tag))
          )
            return false
          if (
            tagsAny.length &&
            !tagsAny.some((tag) => asset.tags?.includes(tag))
          )
            return false
          return tagsAny.length > 0 || includeTags.length > 0
        })

        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeAssetsResponse(matches))
        })
      })
      await use()
      await page.unroute(pattern)
    },
    { auto: true }
  ],
  stubInputFiles: [
    async ({ page }, use) => {
      const pattern = /\/internal\/files\/input(?:\?.*)?$/
      await page.route(pattern, (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([])
        })
      )
      await use()
      await page.unroute(pattern)
    },
    { auto: true }
  ]
})

test.describe('Assets sidebar - attribute filters', { tag: '@cloud' }, () => {
  test('Filter menu groups media type and date under Attribute', async ({
    comfyPage
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.waitForAssets()

    await tab.openFilterMenu()

    await expect(tab.mediaTypeFilterMenuItem).toBeVisible()
    await expect(tab.dateFilterMenuItem).toBeVisible()

    await tab.openMediaTypeFilterMenu()

    await expect(tab.filterImageCheckbox).toBeVisible()
    await expect(tab.filterVideoCheckbox).toBeVisible()
    await expect(tab.filterAudioCheckbox).toBeVisible()
    await expect(tab.filter3DCheckbox).toBeVisible()
    for (const cb of [
      tab.filterImageCheckbox,
      tab.filterVideoCheckbox,
      tab.filterAudioCheckbox,
      tab.filter3DCheckbox
    ]) {
      await expect(cb).toHaveAttribute('aria-checked', 'false')
    }
  })

  test('Selecting only "Image" hides non-image assets', async ({
    comfyPage
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.waitForAssets()

    await tab.openFilterMenu()
    await tab.toggleMediaTypeFilter('image')

    await expect(tab.assetCards).toHaveCount(1)
    await expect(tab.getAssetCardByName(imageCardName)).toBeVisible()
    await expect(tab.getAssetCardByName(videoCardName)).toHaveCount(0)
    await expect(tab.getAssetCardByName(audioCardName)).toHaveCount(0)
    await expect(tab.getAssetCardByName(threeDCardName)).toHaveCount(0)
  })

  test('Applied filters survive sidebar remounts', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    const imageFilter = tab.removeFilterButton('Image')
    const dateFilter = tab.removeFilterButton('Past 7 days')

    await tab.open()
    await tab.waitForAssets()
    await tab.openFilterMenu()
    await tab.selectDateFilter('Past 7 days')
    await tab.toggleMediaTypeFilter('image')
    await tab.closeFilterMenu()

    await expect(imageFilter).toBeVisible()
    await expect(dateFilter).toBeVisible()
    await expect(tab.assetCards).toHaveCount(1)

    await comfyPage.menu.nodeLibraryTab.tabButton.click()
    await expect(tab.generatedTab).toBeHidden()
    await tab.open()

    await expect(imageFilter).toBeVisible()
    await expect(dateFilter).toBeVisible()
    await expect(tab.assetCards).toHaveCount(1)

    await tab.close()
    await expect(tab.generatedTab).toBeHidden()
    await tab.open()

    await expect(imageFilter).toBeVisible()
    await expect(dateFilter).toBeVisible()
    await expect(tab.assetCards).toHaveCount(1)
  })

  test('Search results support arrow navigation and Enter selection', async ({
    comfyPage,
    page
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.waitForAssets()

    await tab.openFilterMenu()
    await tab.filterSearchInput.fill('past')

    const pastWeek = tab.dateFilterOption('Past 7 days')
    const pastMonth = tab.dateFilterOption('Past 30 days')

    await tab.filterSearchInput.press('ArrowDown')
    await expect(pastWeek).toBeFocused()

    await page.keyboard.press('ArrowDown')
    await expect(pastMonth).toBeFocused()

    await page.keyboard.press('ArrowUp')
    await expect(pastWeek).toBeFocused()

    await page.keyboard.press('ArrowUp')
    await expect(tab.filterSearchInput).toBeFocused()

    await page.keyboard.press('ArrowUp')
    await expect(pastMonth).toBeFocused()

    await page.keyboard.press('ArrowDown')
    await expect(tab.filterSearchInput).toBeFocused()

    await page.keyboard.press('ArrowDown')
    await expect(pastWeek).toBeFocused()

    await page.keyboard.press('Enter')

    await expect(pastWeek).toHaveAttribute('aria-checked', 'true')
    await expect(tab.filterButton).toHaveAttribute('aria-expanded', 'true')
    await expect(tab.assetCards).toHaveCount(2)

    await page.keyboard.press('Escape')

    await expect(tab.filterButton).toHaveAttribute('aria-expanded', 'false')
  })

  test('Date and media filters compose and applied controls can clear them', async ({
    comfyPage,
    page
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.waitForAssets()

    await tab.openFilterMenu()
    await tab.selectDateFilter('Past 7 days')
    await expect(tab.filterButton).toHaveAttribute('aria-expanded', 'true')
    await tab.toggleMediaTypeFilter('image')
    await tab.closeFilterMenu()

    await expect(tab.assetCards).toHaveCount(1)
    await expect(tab.getAssetCardByName(imageCardName)).toBeVisible()
    await expect(tab.removeFilterButton('Image')).toBeVisible()
    await expect(tab.removeFilterButton('Past 7 days')).toBeVisible()

    await tab.removeFilterButton('Image').click()

    await expect(tab.assetCards).toHaveCount(2)
    await expect(tab.getAssetCardByName(imageCardName)).toBeVisible()
    await expect(tab.getAssetCardByName(videoCardName)).toBeVisible()
    await expect(tab.removeFilterButton('Image')).toHaveCount(0)

    await page.getByRole('button', { name: 'Clear all' }).click()

    await expect(tab.getAssetCardByName(audioCardName)).toBeVisible()
    await expect(tab.removeFilterButton('Past 7 days')).toHaveCount(0)
  })

  test('Unchecking the active filter restores previously hidden cards', async ({
    comfyPage
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.waitForAssets()

    await tab.openFilterMenu()
    await tab.toggleMediaTypeFilter('image')
    await expect(tab.assetCards).toHaveCount(1)

    await tab.toggleMediaTypeFilter('image')

    // TODO(#11635): the 3D preview card does not remount after a filter
    // toggle restores it (only image/video/audio reappear). Image, video,
    // and audio cover the restoration path; once #11635 is fixed, add the
    // 3D card back to this assertion list.
    await expect(tab.getAssetCardByName(imageCardName)).toBeVisible({
      timeout: 10_000
    })
    await expect(tab.getAssetCardByName(videoCardName)).toBeVisible()
    await expect(tab.getAssetCardByName(audioCardName)).toBeVisible()
  })

  // Known bug: the 3D card stays unmounted after the filter that hid it is
  // cleared. Kept separate from the case above so that case still guards the
  // image, video, and audio restoration; this case asserts only the 3D card.
  // Remove `test.fail` once #11635 is fixed, and move the 3D assertions into
  // the case above.
  test('Unchecking the active filter restores the 3D preview card', async ({
    comfyPage
  }) => {
    test.fail(
      true,
      'https://github.com/Comfy-Org/ComfyUI_frontend/issues/11635: the 3D preview card stays unmounted after its filter is cleared'
    )
    // The 3D wait below runs to its full timeout while the bug exists, so give
    // the case room to fail on that assertion rather than on the test budget.
    test.slow()

    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.waitForAssets()

    await tab.openFilterMenu()
    await tab.toggleMediaTypeFilter('image')
    await expect(tab.assetCards).toHaveCount(1)

    await tab.toggleMediaTypeFilter('image')

    const threeDCard = tab.getAssetCardByName(threeDCardName)
    await expect(threeDCard).toBeVisible({ timeout: 10_000 })
    await expect(threeDCard.getByText('3D Model')).toHaveCount(1)
  })
})
