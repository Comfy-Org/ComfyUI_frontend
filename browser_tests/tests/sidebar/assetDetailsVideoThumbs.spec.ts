import { expect, mergeTests } from '@playwright/test'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import {
  createRouteMockJob,
  jobsRouteFixture
} from '@e2e/fixtures/jobsRouteFixture'
import { mockViewFiles } from '@e2e/fixtures/utils/viewFileMocks'

const VIDEO_COUNT = 40
const FAR_VIDEO = `clip-${VIDEO_COUNT}.mp4`

const imageJob = createRouteMockJob({
  id: 'image-job',
  preview_output: {
    filename: 'first.png',
    subfolder: '',
    type: 'output',
    nodeId: '1',
    mediaType: 'images'
  }
})

const videoJobs = Array.from({ length: VIDEO_COUNT }, (_, at) => {
  const number = String(at + 1).padStart(2, '0')
  return createRouteMockJob({
    id: `video-job-${number}`,
    preview_output: {
      filename: `clip-${number}.mp4`,
      subfolder: '',
      type: 'output',
      nodeId: '1',
      mediaType: 'video'
    }
  })
})

const videoThumbsFixture = jobsRouteFixture.extend<{
  requestedVideos: () => ReadonlySet<string>
}>({
  requestedVideos: [
    async ({ jobsRoutes, page }, use) => {
      await jobsRoutes.mockJobsQueue([])
      await jobsRoutes.mockJobsHistory([imageJob, ...videoJobs])
      await page.route('**/internal/files/input**', (route) =>
        route.fulfill({ json: [] })
      )
      await mockViewFiles(page, { 'first.png': {} })
      const requested = new Set<string>()
      await page.route(/\/api\/view\?.*filename=clip-\d+\.mp4/, (route) => {
        const filename = new URL(route.request().url()).searchParams.get(
          'filename'
        )
        if (filename) requested.add(filename)
        return route.fulfill({
          contentType: 'video/mp4',
          path: 'browser_tests/assets/plain_video.mp4'
        })
      })
      await use(() => requested)
    },
    { auto: true }
  ]
})

const test = mergeTests(comfyPageFixture, videoThumbsFixture)

test.describe(
  'Asset details filmstrip video thumbnails',
  { tag: '@ui' },
  () => {
    test('asks for a video only once its thumbnail scrolls into view', async ({
      comfyPage,
      requestedVideos
    }) => {
      await comfyPage.featureFlags.setServerFlagsPersistent({
        asset_management: true
      })
      const tab = comfyPage.menu.assetsTab
      await tab.open()
      await tab.getAssetCardByName('first').dblclick()

      const modal = comfyPage.page.getByTestId('asset-details-modal')
      const filmstrip = modal.getByRole('list', { name: 'Assets in this list' })
      await expect(
        filmstrip.getByTestId('asset-details-thumb-video').first()
      ).toBeVisible()
      expect(requestedVideos().has(FAR_VIDEO)).toBe(false)

      const farThumb = filmstrip.getByRole('button', { name: FAR_VIDEO })
      await farThumb.scrollIntoViewIfNeeded()

      await expect(
        farThumb.getByTestId('asset-details-thumb-video')
      ).toBeVisible()
      await expect.poll(() => requestedVideos().has(FAR_VIDEO)).toBe(true)
    })
  }
)
