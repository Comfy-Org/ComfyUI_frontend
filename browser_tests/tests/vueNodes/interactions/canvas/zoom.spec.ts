import assert from 'node:assert/strict'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { expectElementScreenshot } from '@e2e/fixtures/utils/screenshotRegion'

test.describe('Vue Nodes Zoom', { tag: '@vue-nodes' }, () => {
  test(
    'should not capture drag while zooming with ctrl+shift+drag',
    { tag: '@screenshot' },
    async ({ comfyPage }) => {
      const checkpointNode =
        comfyPage.vueNodes.getNodeByTitle('Load Checkpoint')
      const nodeBoundingBox = await checkpointNode.boundingBox()
      assert(nodeBoundingBox, 'Node bounding box not available')

      const nodeMidpointX = nodeBoundingBox.x + nodeBoundingBox.width / 2
      const nodeMidpointY = nodeBoundingBox.y + nodeBoundingBox.height / 2

      await comfyPage.page.keyboard.down('Control')
      await comfyPage.page.keyboard.down('Shift')
      await comfyPage.canvasOps.dragAndDrop(
        { x: 200, y: 300 },
        { x: nodeMidpointX, y: nodeMidpointY },
      )

      await expectElementScreenshot(
        comfyPage.canvas,
        'zoomed-in-ctrl-shift.png',
      )
    },
  )
})
