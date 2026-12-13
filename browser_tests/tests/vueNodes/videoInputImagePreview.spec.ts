import { mergeTests } from '@playwright/test'

import {
  comfyExpect as expect,
  comfyPageFixture
} from '@e2e/fixtures/ComfyPage'
import { ExecutionHelper } from '@e2e/fixtures/helpers/ExecutionHelper'
import { addSaveVideo, output } from '@e2e/fixtures/helpers/nodeOutputPreview'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { mockViewFiles } from '@e2e/fixtures/utils/viewFileMocks'
import { webSocketFixture } from '@e2e/fixtures/ws'

const test = mergeTests(comfyPageFixture, webSocketFixture)

const IMAGE = 'slate.png'
const VIDEO = 'video-preview-wide.webm'

test.describe(
  'Preview media on nodes with a VIDEO input',
  { tag: '@vue-nodes' },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await mockViewFiles(comfyPage.page, {
        [IMAGE]: {},
        [VIDEO]: {
          path: assetPath(`video/${VIDEO}`),
          contentType: 'video/webm'
        }
      })
    })

    test('shows an image result when the VIDEO input is unconnected', async ({
      comfyPage,
      getWebSocket
    }) => {
      const execution = new ExecutionHelper(comfyPage, await getWebSocket())
      const { id: nodeId } = await comfyPage.nodeOps.addNode(
        'GetVideoComponents',
        undefined,
        { x: 300, y: 150 }
      )
      const node = comfyPage.vueNodes.getNodeLocator(nodeId)

      const jobId = await execution.run()
      execution.executed(jobId, nodeId, {
        images: [{ filename: IMAGE, subfolder: '', type: 'output' }]
      })

      await expect(
        node.getByRole('img', { name: 'View image 1 of 1' })
      ).toBeVisible()
      await expect(node.locator('video')).toHaveCount(0)
    })

    test('still shows a video result on a node with a VIDEO input', async ({
      comfyPage,
      getWebSocket
    }) => {
      const execution = new ExecutionHelper(comfyPage, await getWebSocket())
      const nodeId = await addSaveVideo(comfyPage)
      const node = comfyPage.vueNodes.getNodeLocator(nodeId)

      const jobId = await execution.run()
      execution.executed(jobId, nodeId, output(VIDEO))

      await expect(node.locator('video')).toBeVisible()
    })
  }
)
