import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import {
  MULTI_OUTPUT_FIRST,
  MULTI_OUTPUT_JOB_ID,
  MULTI_OUTPUT_SECOND,
} from '@e2e/fixtures/data/assetFixtures'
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

      test.beforeEach(async ({ comfyPage }) => {
        await comfyPage.featureFlags.setServerFlagsPersistent({ assets: true })
        await comfyPage.assets.mockCloudAssets({
          assets: [MULTI_OUTPUT_FIRST, MULTI_OUTPUT_SECOND],
          total: 2,
          has_more: false,
        })
        await comfyPage.page.route(
          new RegExp(`/api/jobs/${MULTI_OUTPUT_JOB_ID}/assets(\\?.*)?$`),
          (route) =>
            route.fulfill({
              json: {
                job_id: MULTI_OUTPUT_JOB_ID,
                assets: [MULTI_OUTPUT_FIRST, MULTI_OUTPUT_SECOND].map(
                  ({ id, name, mime_type }) => ({ id, name, mime_type }),
                ),
              },
            }),
        )
      })

      test('lists the file shown on the card once when the job is opened', async ({
        comfyPage,
      }) => {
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
