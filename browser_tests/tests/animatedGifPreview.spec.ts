import { mergeTests } from '@playwright/test'

import {
  comfyExpect as expect,
  comfyPageFixture
} from '@e2e/fixtures/ComfyPage'
import { ExecutionHelper } from '@e2e/fixtures/helpers/ExecutionHelper'
import { output } from '@e2e/fixtures/helpers/nodeOutputPreview'
import { mockViewFiles } from '@e2e/fixtures/utils/viewFileMocks'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'
import { webSocketFixture } from '@e2e/fixtures/ws'

const test = mergeTests(comfyPageFixture, webSocketFixture)

const GIF = 'animation.gif'
const position = { x: 300, y: 150 }

test.describe('Animated gif output preview', () => {
  test.beforeEach(async ({ comfyPage }) => {
    await mockViewFiles(comfyPage.page, {
      [GIF]: {
        contentType: 'image/gif',
        body: Buffer.from(
          'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
          'base64'
        )
      }
    })
  })

  test('canvas renderer shows an animated gif output as an image', async ({
    comfyPage,
    getWebSocket
  }) => {
    const execution = new ExecutionHelper(comfyPage, await getWebSocket())
    const { id } = await comfyPage.nodeOps.addNode(
      'PreviewImage',
      undefined,
      position
    )

    const jobId = await execution.run()
    execution.executed(jobId, id, output(GIF))

    await expect
      .poll(() =>
        comfyPage.page.evaluate((nodeId) => {
          window.app!.canvas.setDirty(true, true)
          const node = window.app!.graph.getNodeById(nodeId)
          return {
            media: node?.previewMediaType,
            loaded: (node?.imgs?.[0]?.naturalWidth ?? 0) > 0
          }
        }, id)
      )
      .toEqual({ media: 'image', loaded: true })
  })

  test(
    'Vue nodes renderer shows an animated gif output as an image',
    { tag: '@vue-nodes' },
    async ({ comfyPage, getWebSocket }) => {
      const execution = new ExecutionHelper(comfyPage, await getWebSocket())
      const { id } = await comfyPage.nodeOps.addNode(
        'PreviewImage',
        undefined,
        position
      )
      const node = new VueNodeFixture(comfyPage.vueNodes.getNodeLocator(id))

      const jobId = await execution.run()
      execution.executed(jobId, id, output(GIF))

      await node.waitForImageLoaded(GIF)
      await expect(node.root.locator('video')).toHaveCount(0)
    }
  )
})
