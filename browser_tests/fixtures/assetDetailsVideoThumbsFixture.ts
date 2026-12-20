import { mergeTests } from '@playwright/test'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import {
  createRouteMockJob,
  jobsRouteFixture,
} from '@e2e/fixtures/jobsRouteFixture'
import { mockViewFiles } from '@e2e/fixtures/utils/viewFileMocks'

const VIDEO_COUNT = 40
export const FAR_VIDEO = `clip-${VIDEO_COUNT}.mp4`

const imageJob = createRouteMockJob({
  id: 'image-job',
  preview_output: {
    filename: 'first.png',
    subfolder: '',
    type: 'output',
    nodeId: '1',
    mediaType: 'images',
  },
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
      mediaType: 'video',
    },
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
        route.fulfill({ json: [] }),
      )
      await mockViewFiles(page, { 'first.png': {} })
      const requested = new Set<string>()
      await page.route(/\/api\/view\?.*filename=clip-\d+\.mp4/, (route) => {
        const filename = new URL(route.request().url()).searchParams.get(
          'filename',
        )
        if (filename) requested.add(filename)
        return route.fulfill({
          contentType: 'video/mp4',
          path: 'browser_tests/assets/plain_video.mp4',
        })
      })
      await use(() => requested)
    },
    { auto: true },
  ],
})

export const test = mergeTests(comfyPageFixture, videoThumbsFixture)
