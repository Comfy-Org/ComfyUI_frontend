import { cloudAppFixture } from '@e2e/fixtures/cloudAppFixture'
import { AssetDetailsModal } from '@e2e/fixtures/components/AssetDetailsModal'
import { AssetLineageHelper } from '@e2e/fixtures/helpers/AssetLineageHelper'
import type { Page } from '@playwright/test'

async function stopAppBeforeMocksAreRemoved(page: Page) {
  await page.goto('about:blank')
}

export const assetLineageFixture = cloudAppFixture.extend<{
  assetDetails: AssetDetailsModal
  lineage: AssetLineageHelper
}>({
  assetDetails: async ({ page }, use) => {
    await use(new AssetDetailsModal(page))
  },
  lineage: async ({ page }, use) => {
    await use(new AssetLineageHelper(page))
    await stopAppBeforeMocksAreRemoved(page)
  },
})
