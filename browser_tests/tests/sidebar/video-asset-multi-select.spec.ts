import { readFileSync } from 'node:fs'

import { expect, mergeTests } from '@playwright/test'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import {
  createRouteMockJob,
  jobsRouteFixture,
  routeMockJobTimestamp
} from '@e2e/fixtures/jobsRouteFixture'
import { getMimeType } from '@e2e/fixtures/utils/mimeTypeUtil'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { mockViewFiles } from '@e2e/fixtures/utils/viewFileMocks'

const test = mergeTests(comfyPageFixture, jobsRouteFixture)

const videoBytes = readFileSync(assetPath('plain_video.mp4'))

const videoBaseNames = [
  'output_video-a',
  'output_video-b',
  'output_video-c'
] as const

const videoFileNames: readonly string[] = videoBaseNames.map(
  (baseName) => `${baseName}.mp4`
)

const videoViewFiles = Object.fromEntries(
  videoFileNames.map((filename) => [
    filename,
    { body: videoBytes, contentType: getMimeType(filename) }
  ])
)

const videoJobs = videoBaseNames.map((baseName, index) =>
  createRouteMockJob({
    id: `video-${baseName.slice(-1)}`,
    create_time: routeMockJobTimestamp - index * 1_000,
    execution_start_time: routeMockJobTimestamp - index * 1_000,
    execution_end_time: routeMockJobTimestamp,
    preview_output: {
      filename: videoFileNames[index],
      subfolder: '',
      type: 'output',
      nodeId: '1',
      mediaType: 'video'
    }
  })
)

test.describe('Video asset multi-selection', { tag: ['@ui'] }, () => {
  test.beforeEach(async ({ comfyPage, jobsRoutes, page }) => {
    await jobsRoutes.mockJobsQueue([])
    await jobsRoutes.mockJobsHistory(videoJobs)
    await comfyPage.assets.mockInputFiles([])
    await mockViewFiles(page, videoViewFiles)
  })

  test('shift-click and Ctrl/Cmd-click build a multi-selection of video assets', async ({
    comfyPage
  }) => {
    const tab = comfyPage.menu.assetsTab

    await tab.open()

    const [videoA, videoB, videoC] = videoBaseNames.map((baseName) =>
      tab.getAssetCardByName(baseName)
    )

    await test.step('all three videos render unselected', async () => {
      await expect(tab.assetCards).toHaveCount(3)
      for (const card of [videoA, videoB, videoC]) {
        await expect(card).toBeVisible()
        await expect(card).toHaveAttribute('data-selected', 'false')
      }
    })

    await test.step('a plain click on a video plays it instead of selecting it', async () => {
      await videoA.click()
      await expect(tab.selectedCards).toHaveCount(0)
      await expect(tab.selectionCountButton).toBeHidden()
    })

    await test.step('Ctrl/Cmd-click selects a single video', async () => {
      await videoB.click({ modifiers: ['ControlOrMeta'] })

      await expect(tab.selectionCountButton).toHaveText(/\b1 selected\b/)
      await expect(tab.selectedCards).toHaveCount(1)
      await expect(videoB).toHaveAttribute('data-selected', 'true')
    })

    await test.step('shift-click selects from the anchor to the clicked video and leaves the video outside the range unselected', async () => {
      await videoC.click({ modifiers: ['Shift'] })

      await expect(tab.selectionCountButton).toHaveText(/\b2 selected\b/)
      await expect(tab.selectedCards).toHaveCount(2)
      await expect(videoB).toHaveAttribute('data-selected', 'true')
      await expect(videoC).toHaveAttribute('data-selected', 'true')
      await expect(videoA).toHaveAttribute('data-selected', 'false')
    })

    await test.step('Ctrl/Cmd-click toggles one video off and keeps the rest', async () => {
      await videoB.click({ modifiers: ['ControlOrMeta'] })

      await expect(tab.selectionCountButton).toHaveText(/\b1 selected\b/)
      await expect(tab.selectedCards).toHaveCount(1)
      await expect(videoC).toHaveAttribute('data-selected', 'true')
      await expect(videoB).toHaveAttribute('data-selected', 'false')
      await expect(videoA).toHaveAttribute('data-selected', 'false')
    })

    await test.step('bulk actions are offered for the video selection', async () => {
      await expect(tab.deleteSelectedButton).toBeVisible()
      await expect(tab.downloadSelectedButton).toBeVisible()
    })
  })
})
