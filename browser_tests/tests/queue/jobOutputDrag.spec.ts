import { mergeTests } from '@playwright/test'

import {
  comfyExpect as expect,
  comfyPageFixture,
} from '@e2e/fixtures/ComfyPage'
import {
  jobOutputInsertionCases,
  jobOutputInsertionJobs,
} from '@e2e/fixtures/data/jobOutputInsertion'
import { jobsRouteFixture } from '@e2e/fixtures/jobsRouteFixture'
import { assetPath } from '@e2e/fixtures/utils/paths'
import enMessages from '@/locales/en/main.json' with { type: 'json' }

const test = mergeTests(comfyPageFixture, jobsRouteFixture)

function finishedOutput(mediaKind: 'image' | 'video') {
  const job = jobOutputInsertionCases.find(
    (scenario) => scenario.mediaKind === mediaKind,
  )?.job
  const filename = job?.preview_output?.filename
  if (!job || !filename) throw new Error(`No finished ${mediaKind} job`)
  return { jobId: job.id, filename }
}

const finishedImage = finishedOutput('image')
const finishedVideo = finishedOutput('video')

test.describe('Job queue output drag', { tag: ['@ui', '@widget'] }, () => {
  test.use({
    initialSettings: {
      'Comfy.Minimap.Visible': false,
      'Comfy.Queue.QPOV2': false,
    },
  })

  test.beforeEach(async ({ page, jobsRoutes }) => {
    await jobsRoutes.mockJobsScenario({
      history: jobOutputInsertionJobs,
      queue: [],
    })
    await page.route(
      (url) =>
        url.pathname.endsWith('/view') &&
        url.searchParams.get('filename') === finishedImage.filename,
      (route) =>
        route.fulfill({
          path: assetPath('test_upload_image.png'),
          contentType: 'image/png',
        }),
    )
  })

  test('references a finished video dropped on the Load Video player', async ({
    comfyPage,
  }) => {
    const { queuePanel } = comfyPage

    const loadVideo =
      await test.step('open Load Video and the job queue', async () => {
        await comfyPage.page.route(
          (url) =>
            url.pathname.endsWith('/view') &&
            url.searchParams.get('filename') === 'input_clip.mp4',
          (route) =>
            route.fulfill({
              path: assetPath('plain_video.mp4'),
              contentType: 'video/mp4',
            }),
        )
        await comfyPage.workflow.loadWorkflow('widgets/load_video_widget')
        await queuePanel.open()
        const node = await comfyPage.nodeOps.getNodeRefByTitle('Load Video')
        await node.centerOnNode()
        return node
      })

    await test.step('drop the finished video on the player', async () => {
      await queuePanel
        .jobRow(finishedVideo.jobId)
        .dragTo(await loadVideo.getVideoPreview())

      const file = await loadVideo.getWidgetByName('file')
      await expect
        .poll(() => file.getValue())
        .toBe(`${finishedVideo.filename} [output]`)
    })
  })

  test('adds a Load Image node for a finished image dropped on empty canvas', async ({
    comfyPage,
    comfyFiles,
  }) => {
    const { queuePanel } = comfyPage

    await test.step('open a blank workflow and the job queue', async () => {
      await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
      await comfyPage.newTabStart.dismiss()
      await comfyPage.expectNodeCount(0)
      await queuePanel.open()
      comfyFiles.deleteAfterTest({
        filename: finishedImage.filename,
        type: 'input',
      })
    })

    await test.step('drop the finished image on the canvas', async () => {
      await queuePanel.jobRow(finishedImage.jobId).dragTo(comfyPage.canvas)

      await expect
        .poll(() => comfyPage.nodeOps.getNodeRefsByType('LoadImage'))
        .toHaveLength(1)
      const loadImage = await comfyPage.nodeOps.getNodeRefByType('LoadImage')
      const image = await loadImage.getWidgetByName('image')
      await expect.poll(() => image.getValue()).toBe(finishedImage.filename)
    })
  })

  test.describe('in Nodes 2.0', { tag: '@vue-nodes' }, () => {
    test('references a finished image on Load Image and keeps it when a finished video is dropped', async ({
      comfyPage,
    }) => {
      const { queuePanel } = comfyPage
      const loadImageNode = comfyPage.vueNodes.getNodeByTitle('Load Image')

      const loadImage =
        await test.step('open Load Image and the job queue', async () => {
          await comfyPage.workflow.loadWorkflow('widgets/load_image_widget')
          await queuePanel.open()
          const node = await comfyPage.nodeOps.getNodeRefByTitle('Load Image')
          await node.centerOnNode()
          await expect(loadImageNode).toBeVisible()
          return node
        })

      const image = await loadImage.getWidgetByName('image')
      const referencedImage = `${finishedImage.filename} [output]`

      await test.step('drop the finished image on the node', async () => {
        await queuePanel.jobRow(finishedImage.jobId).dragTo(loadImageNode)

        await expect.poll(() => image.getValue()).toBe(referencedImage)
      })

      await test.step('drop the finished video on the node', async () => {
        await queuePanel.jobRow(finishedVideo.jobId).dragTo(loadImageNode)

        await expect(
          comfyPage.toast.toastWarnings.filter({
            hasText: enMessages.mediaAsset.unsupportedFileType,
          }),
        ).toHaveCount(1)
        expect(await image.getValue()).toBe(referencedImage)
      })
    })
  })
})
