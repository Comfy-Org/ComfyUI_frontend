import {
  comfyPageFixture as test,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import { requireBoundingBox } from '@e2e/fixtures/utils/locatorBox'
import { magentaPixel, screenPixelAt } from '@e2e/fixtures/utils/screenPixel'

test('@vue-nodes @widget shows what a legacy widget draws past the corner of its row', async ({
  comfyPage,
}) => {
  await comfyPage.nodeOps.clearGraph()
  const legacyNode = await comfyPage.nodeOps.addNode(
    'DevToolsNodeWithLegacyWidget',
    undefined,
    { x: 400, y: 200 },
  )
  const hitArea = comfyPage.vueNodes
    .getNodeLocator(legacyNode.id)
    .getByTestId(TestIds.widgets.legacyHitArea)
  await expect(hitArea).toBeVisible()

  await comfyPage.page.evaluate((nodeId) => {
    const widget = window.app!.graph.getNodeById(nodeId)!.widgets![0]
    widget.draw = (ctx, _node, _width, y) => {
      ctx.fillStyle = '#ff00ff'
      ctx.fillRect(-6, y - 6, 12, 12)
    }
    widget.triggerDraw?.()
  }, legacyNode.id)

  await expect
    .poll(async () => {
      const { x, y } = await requireBoundingBox(hitArea)
      return screenPixelAt(comfyPage.page, { x: x - 2, y: y - 2 })
    })
    .toEqual(magentaPixel)
})
