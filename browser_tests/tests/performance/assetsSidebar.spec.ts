import { expect, mergeTests } from '@playwright/test'

import { assetsStartupFixture } from '@e2e/fixtures/assetsStartupFixture'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { createMockJobs } from '@e2e/fixtures/helpers/AssetsHelper'
import { recordMeasurement } from '@e2e/fixtures/utils/perfReporter'
import { transparentPng } from '@e2e/fixtures/utils/viewFileMocks'

const GENERATED_JOBS = 1000
const IMPORTED_FILES = 10_000
const NO_MATCH = 'zzqxv'

const test = mergeTests(comfyPageFixture, assetsStartupFixture)

test.use({
  trace: 'off',
  assetMocks: {
    setup: async (assets, page) => {
      await assets.mockOutputHistory(createMockJobs(GENERATED_JOBS))
      await assets.mockInputFiles(
        Array.from(
          { length: IMPORTED_FILES },
          (_, i) => `imported_${String(i + 1).padStart(5, '0')}.png`
        )
      )
      await page.route('**/api/view**', (route) =>
        route.fulfill({ body: transparentPng, contentType: 'image/png' })
      )
    }
  }
})

async function measure(
  comfyPage: ComfyPage,
  name: string,
  action: () => Promise<void>
) {
  await comfyPage.perf.startMeasuring()
  await action()
  recordMeasurement(await comfyPage.perf.stopMeasuring(name))
}

async function scrollGrid(comfyPage: ComfyPage) {
  await comfyPage.menu.assetsTab.gridItems.first().hover()
  for (let i = 0; i < 30; i++) {
    await comfyPage.page.mouse.wheel(0, 600)
    await comfyPage.nextFrame()
  }
}

async function searchWithoutMatch(comfyPage: ComfyPage) {
  const tab = comfyPage.menu.assetsTab
  await tab.searchInput.pressSequentially(NO_MATCH)
  await expect(tab.assetCards).toHaveCount(0)
}

test.describe('Assets sidebar', { tag: ['@perf'] }, () => {
  test('open, scroll and search the generated and imported tabs', async ({
    comfyPage
  }) => {
    const tab = comfyPage.menu.assetsTab

    await test.step(`Generated tab, ${GENERATED_JOBS} jobs`, async () => {
      await measure(comfyPage, 'assets-generated-open', async () => {
        await tab.open()
        await expect(tab.gridItems.first()).toBeVisible()
      })
      await measure(comfyPage, 'assets-generated-scroll', () =>
        scrollGrid(comfyPage)
      )
      await measure(comfyPage, 'assets-generated-search', () =>
        searchWithoutMatch(comfyPage)
      )
      await tab.searchInput.clear()
      await expect(tab.gridItems.first()).toBeVisible()
    })

    await test.step(`Imported tab, ${IMPORTED_FILES} files`, async () => {
      await measure(comfyPage, 'assets-imported-open', async () => {
        await tab.switchToImported()
        await expect(tab.gridItems.first()).toBeVisible()
      })
      await measure(comfyPage, 'assets-imported-scroll', () =>
        scrollGrid(comfyPage)
      )
      await measure(comfyPage, 'assets-imported-search', () =>
        searchWithoutMatch(comfyPage)
      )
    })
  })
})
