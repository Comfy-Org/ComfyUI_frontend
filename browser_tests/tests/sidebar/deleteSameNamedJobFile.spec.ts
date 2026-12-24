import type { JobAssetsResponse } from '@comfyorg/ingest-types'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import {
  SAME_NAME_FILENAME,
  SAME_NAME_JOB_ID,
  SAME_NAME_PREVIEW,
  SAME_NAME_SAVED,
} from '@e2e/fixtures/data/assetFixtures'
import { AssetsHelper } from '@e2e/fixtures/helpers/AssetsHelper'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { assetPath } from '@e2e/fixtures/utils/paths'

test.describe(
  'Deleting one of two same-named files of a job',
  { tag: '@cloud' },
  () => {
    test.beforeEach(async ({ page }) => {
      await new AssetsHelper(page).mockCloudAssets({
        assets: [SAME_NAME_PREVIEW, SAME_NAME_SAVED],
        total: 2,
        has_more: false,
      })
      await page.route(
        new RegExp(`/api/jobs/${SAME_NAME_JOB_ID}/assets(\\?.*)?$`),
        (route) =>
          route.fulfill(
            jsonRoute({
              job_id: SAME_NAME_JOB_ID,
              assets: [
                {
                  id: SAME_NAME_SAVED.id,
                  name: SAME_NAME_SAVED.name,
                  created_at: SAME_NAME_SAVED.created_at,
                },
              ],
              pagination: { offset: 0, limit: 100, total: 1, has_more: false },
            } satisfies JobAssetsResponse),
          ),
      )
      await page.route(/\/api\/(view|assets\/[^/?#]+\/content)/, (route) =>
        route.fulfill({ path: assetPath('test_upload_image.png') }),
      )
    })

    test('deletes the picked file when the job lists only its twin', async ({
      comfyPage,
    }) => {
      const tab = comfyPage.menu.assetsTab
      await tab.open()

      const jobAssetsResponse = comfyPage.page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname ===
          `/api/jobs/${SAME_NAME_JOB_ID}/assets`,
      )
      await tab.stackToggles.click()
      await jobAssetsResponse
      await expect(tab.backToAssetsButton).toBeVisible()

      const deletedPaths: string[] = []
      await comfyPage.page.route(/\/api\/assets\/[^/?#]+$/, (route) => {
        const request = route.request()
        if (request.method() !== 'DELETE') return route.fallback()
        deletedPaths.push(new URL(request.url()).pathname)
        return route.fulfill({ status: 204, body: '' })
      })
      await tab.rightClickAsset(SAME_NAME_FILENAME.replace(/\.[^.]+$/, ''))
      await tab.contextMenuItem('Delete').click()
      await comfyPage.confirmDialog.click('delete')

      await expect(comfyPage.toast.toastSuccesses).toContainText(
        'Deletion successful',
      )
      expect(deletedPaths).toEqual([`/api/assets/${SAME_NAME_PREVIEW.id}`])
    })
  },
)
