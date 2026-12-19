import { mergeTests } from '@playwright/test'

import {
  comfyExpect as expect,
  comfyPageFixture
} from '@e2e/fixtures/ComfyPage'
import { ExecutionHelper } from '@e2e/fixtures/helpers/ExecutionHelper'
import { addSaveImage, output } from '@e2e/fixtures/helpers/nodeOutputPreview'
import {
  mockViewFiles,
  transparentGif
} from '@e2e/fixtures/utils/viewFileMocks'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'
import { webSocketFixture } from '@e2e/fixtures/ws'

const test = mergeTests(comfyPageFixture, webSocketFixture)

const GIF = 'animation.gif'

test.describe('Animated gif output preview', () => {
  test.beforeEach(async ({ comfyPage }) => {
    await mockViewFiles(comfyPage.page, {
      [GIF]: { contentType: 'image/gif', body: transparentGif }
    })
  })

  test('canvas renderer shows an animated gif output as an image', async ({
    comfyPage,
    getWebSocket
  }) => {
    const execution = new ExecutionHelper(comfyPage, await getWebSocket())
    const id = await addSaveImage(comfyPage)

    const jobId = await execution.run()
    execution.executed(jobId, id, output(GIF))

    await expect
      .poll(() =>
        comfyPage.page.evaluate((nodeId) => {
          window.app!.canvas.setDirty(true, true)
          const preview = window
            .app!.graph.getNodeById(nodeId)
            ?.widgets?.find((w) => w.name === '$$comfy_animation_preview')
          const img =
            preview &&
            'element' in preview &&
            preview.element instanceof HTMLElement
              ? preview.element.querySelector('img')
              : null
          return !!img?.isConnected && img.naturalWidth > 0
        }, id)
      )
      .toBe(true)
  })

  test(
    'Vue nodes renderer shows an animated gif output as an image',
    { tag: '@vue-nodes' },
    async ({ comfyPage, getWebSocket }) => {
      const execution = new ExecutionHelper(comfyPage, await getWebSocket())
      const id = await addSaveImage(comfyPage)
      const node = new VueNodeFixture(comfyPage.vueNodes.getNodeLocator(id))

      const jobId = await execution.run()
      execution.executed(jobId, id, output(GIF))

      await expect(node.imagePreview.getByTestId('main-image')).toBeVisible()
      await node.waitForImageLoaded(GIF)
    }
  )
})
