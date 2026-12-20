import { expect, mergeTests } from '@playwright/test'

import type { ListAssetsResponse } from '@comfyorg/ingest-types'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { createMockJob } from '@e2e/fixtures/helpers/AssetsHelper'
import { networkIsolationFixture as base } from '@e2e/fixtures/networkIsolationFixture'

const emptyAssetsResponse: ListAssetsResponse = {
  assets: [],
  total: 0,
  has_more: false,
}

const assetsFlagIsolationFixture = base.extend<{ assetListRequests: string[] }>(
  {
    assetListRequests: [
      async ({ page }, use) => {
        const requests: string[] = []
        const pattern = /\/api\/assets(?:\?.*)?$/
        await page.route(pattern, async (route) => {
          requests.push(route.request().url())
          await route.fulfill({ json: emptyAssetsResponse })
        })
        await use(requests)
        await page.unroute(pattern)
      },
      { auto: true },
    ],
  },
)

export const test = mergeTests(comfyPageFixture, assetsFlagIsolationFixture)

export async function expectHistoryOnlyAssets(
  comfyPage: ComfyPage,
  assetListRequests: string[],
) {
  await comfyPage.assets.mockOutputHistory([
    createMockJob({ id: 'legacy-output' }),
  ])
  await comfyPage.assets.mockInputFiles([])

  const tab = comfyPage.menu.assetsTab
  await tab.open({ waitForAssets: false })
  await expect(
    tab.getAssetCardByName('output_legacy-output').or(tab.emptyStateMessage),
  ).toBeVisible()

  await expect(tab.getAssetCardByName('output_legacy-output')).toBeVisible()
  await expect(tab.filterButton).toHaveCount(0)
  expect(assetListRequests).toEqual([])
}
