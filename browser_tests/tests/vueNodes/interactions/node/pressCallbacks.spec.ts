import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'

const testWithPressTaker = test.extend<{ pressTaker: VueNodeFixture }>({
  pressTaker: async ({ comfyPage }, use) => {
    const [ref] = await comfyPage.nodeOps.getNodeRefsByType(
      'CheckpointLoaderSimple'
    )
    await comfyPage.page.evaluate((id) => {
      const node = window.app!.graph.getNodeById(id)!
      let released = 0
      node.onMouseDown = () => true
      node.onMouseUp = () => {
        node.title = `Released ${++released}`
      }
    }, ref.id)
    await use(
      new VueNodeFixture(comfyPage.vueNodes.getNodeLocator(String(ref.id)))
    )
  }
})

test.describe('Vue node press callbacks', { tag: '@vue-nodes' }, () => {
  testWithPressTaker(
    'A node whose onMouseDown takes a press gets onMouseUp once when it is released off the node',
    async ({ comfyPage, pressTaker }) => {
      const node = await pressTaker.root.boundingBox()
      const header = await pressTaker.header.boundingBox()
      if (!node || !header) throw new Error('Node bounds not found')

      await comfyPage.page.mouse.move(
        node.x + node.width / 3,
        header.y + header.height + 8
      )
      await comfyPage.page.mouse.down()
      await comfyPage.page.mouse.move(
        node.x + node.width + 120,
        node.y + node.height + 120,
        { steps: 5 }
      )
      await comfyPage.page.mouse.up()
      await comfyPage.nextFrame()

      await expect(pressTaker.title).toHaveText('Released 1')
    }
  )
})
