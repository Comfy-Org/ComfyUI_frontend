import type { JobAssetsResponse } from '@comfyorg/ingest-types'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import {
  MULTI_OUTPUT_FIRST,
  MULTI_OUTPUT_JOB_ID,
  MULTI_OUTPUT_SECOND,
} from '@e2e/fixtures/data/assetFixtures'
import { AssetsHelper } from '@e2e/fixtures/helpers/AssetsHelper'
import { expect } from '@playwright/test'

for (const { distribution, tag } of [
  { distribution: 'local ComfyUI', tag: '@oss' },
  { distribution: 'Cloud', tag: '@cloud' },
]) {
  test.describe(
    `Assets sidebar - files of a job in list view on ${distribution}`,
    { tag },
    () => {
      test.use({
        initialLocalStorage: { 'Comfy.Assets.Sidebar.ViewMode': 'list' },
      })

      test.beforeEach(async ({ page }) => {
        const jobAssets = {
          job_id: MULTI_OUTPUT_JOB_ID,
          assets: [MULTI_OUTPUT_FIRST, MULTI_OUTPUT_SECOND],
          pagination: { offset: 0, limit: 100, total: 2, has_more: false },
        } satisfies JobAssetsResponse
        await page.route(
          new RegExp(`/api/jobs/${MULTI_OUTPUT_JOB_ID}/assets(\\?.*)?$`),
          (route) => route.fulfill({ json: jobAssets }),
        )
        await new AssetsHelper(page).mockCloudAssets({
          assets: [MULTI_OUTPUT_FIRST, MULTI_OUTPUT_SECOND],
          total: 2,
          has_more: false,
        })
      })

      test('lists the file shown on the card once when the job is opened', async ({
        comfyPage,
      }) => {
        await comfyPage.featureFlags.setServerFlagsPersistent({ assets: true })
        const tab = comfyPage.menu.assetsTab
        await tab.open({ waitForAssets: false })
        await expect(tab.listRowByName(MULTI_OUTPUT_SECOND.name)).toHaveCount(1)

        await tab.expandOutputStack()

        await expect(tab.listRowByName(MULTI_OUTPUT_FIRST.name)).toHaveCount(1)
        await expect(tab.listRowByName(MULTI_OUTPUT_SECOND.name)).toHaveCount(1)
      })
    },
  )
}
