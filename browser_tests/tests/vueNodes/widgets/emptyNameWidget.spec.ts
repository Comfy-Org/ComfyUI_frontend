import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'

const HOST_NODE_TYPE = 'KSampler'
const HOST_NODE_TITLE = 'KSampler'

test.describe(
  'Empty-name custom widget (#13773)',
  { tag: ['@vue-nodes', '@widget'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.nodeOps.clearGraph()
      await comfyPage.nodeOps.addNode(HOST_NODE_TITLE, undefined, {
        x: 400,
        y: 200,
      })
      await comfyPage.page.evaluate(() => {
        graph!.nodes[0].addWidget('text', '', '', () => {})
      })
    })

    test('renders schema widgets despite an un-keyable sibling', async ({
      comfyPage,
    }) => {
      const node = comfyPage.vueNodes.getNodeByTitle(HOST_NODE_TITLE)
      await expect(node).toBeVisible()

      await expect
        .poll(
          () =>
            comfyPage.page.evaluate((type) => {
              const host = window.app!.graph.nodes.find((n) => n.type === type)
              return host?.widgets?.some((w) => w.name === '') ?? false
            }, HOST_NODE_TYPE),
          {
            message:
              'the empty-name widget must be on the node, or this passes vacuously',
          },
        )
        .toBe(true)

      await expect(node.getByTestId(TestIds.widgets.container)).toBeVisible()
      await expect(node.locator('.node-error')).toHaveCount(0)

      await expect(node.getByLabel('seed', { exact: true })).toBeVisible()
      await expect(node.getByLabel('steps', { exact: true })).toBeVisible()
      await expect(node.getByLabel('cfg', { exact: true })).toBeVisible()
    })
  },
)
