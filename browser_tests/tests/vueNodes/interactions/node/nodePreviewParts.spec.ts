import {
  comfyExpect as expect,
  comfyPageFixture,
} from '@e2e/fixtures/ComfyPage'
import { ExecutionHelper } from '@e2e/fixtures/helpers/ExecutionHelper'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { mockViewFiles } from '@e2e/fixtures/utils/viewFileMocks'
import type { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'
import { webSocketFixture } from '@e2e/fixtures/ws'
import { mergeTests } from '@playwright/test'

const test = mergeTests(comfyPageFixture, webSocketFixture)

const still = { filename: 'example.png', subfolder: '', type: 'input' }
const clip = {
  filename: 'video-preview-wide.webm',
  subfolder: '',
  type: 'output',
}

function videoDecoded(node: VueNodeFixture) {
  return node.root
    .getByTestId('main-video')
    .evaluate(
      (video: HTMLVideoElement) =>
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA,
    )
}

function imageLoaded(node: VueNodeFixture) {
  return node.root
    .getByTestId('main-image')
    .evaluate((image: HTMLImageElement) => image.naturalWidth > 0)
}

test.describe('Node preview parts', { tag: ['@vue-nodes', '@node'] }, () => {
  test.beforeEach(async ({ comfyPage }) => {
    await mockViewFiles(comfyPage.page, {
      [still.filename]: { path: assetPath('images/picker-tiny-24x24.png') },
      [clip.filename]: {
        path: assetPath(`video/${clip.filename}`),
        contentType: 'video/webm',
      },
    })
  })

  test('A run that saves images and a video shows both at the same time', async ({
    comfyPage,
    getWebSocket,
  }) => {
    await comfyPage.nodeOps.clearGraph()
    await comfyPage.searchBoxV2.addNode('Preview Image')
    const node = await comfyPage.vueNodes.getFixtureByTitle('Preview Image')
    const execution = new ExecutionHelper(comfyPage, await getWebSocket())

    execution.executed(await execution.run(), '1', { images: [still, clip] })

    await expect(
      node.root.getByRole('region', { name: /Image preview/ }),
    ).toBeVisible()
    await expect(
      node.root.getByRole('region', { name: /Video preview/ }),
    ).toBeVisible()
    await expect
      .poll(async () => ({
        image: await imageLoaded(node),
        video: await videoDecoded(node),
      }))
      .toEqual({ image: true, video: true })
  })

  test('A node shows an image gallery or a video player, matching what its latest run produced', async ({
    comfyPage,
    getWebSocket,
  }) => {
    await comfyPage.nodeOps.clearGraph()
    await comfyPage.searchBoxV2.addNode('Preview Image')
    const node = await comfyPage.vueNodes.getFixtureByTitle('Preview Image')
    const gallery = node.root.getByRole('region', { name: /Image preview/ })
    const player = node.root.getByRole('region', { name: /Video preview/ })
    const execution = new ExecutionHelper(comfyPage, await getWebSocket())
    async function finishRun(output: Record<string, unknown>) {
      const run = await execution.run()
      execution.executed(run, '1', output)
      execution.executionSuccess(run)
    }

    await test.step('a run configured for stills shows the gallery', async () => {
      await finishRun({ images: [still] })
      await expect(gallery).toBeVisible()
      await expect(player).toBeHidden()
    })

    await test.step('a run configured for video shows the player', async () => {
      await finishRun({ images: [clip], animated: [true] })
      await expect(player).toBeVisible()
      await expect(gallery).toBeHidden()
      await expect.poll(() => videoDecoded(node)).toBe(true)
    })

    await test.step('switching back to stills shows the gallery again', async () => {
      await finishRun({ images: [still] })
      await expect(gallery).toBeVisible()
      await expect(player).toBeHidden()
    })
  })

  test('A node that sends progress text and live frames in one run shows both', async ({
    comfyPage,
    getWebSocket,
  }) => {
    await comfyPage.nodeOps.clearGraph()
    await comfyPage.searchBoxV2.addNode('KSampler')
    const node = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
    const execution = new ExecutionHelper(comfyPage, await getWebSocket())

    const run = await execution.run()
    execution.nodeRunning(run, '1', 3, 20)
    execution.progressText(run, '1', 'Denoising step 3 of 20')
    execution.latentPreview(run, '1')

    await expect(node.root.getByText('Denoising step 3 of 20')).toBeVisible()
    await expect(
      node.root.getByRole('img', { name: 'Live sampling preview' }),
    ).toBeVisible()
  })
})
