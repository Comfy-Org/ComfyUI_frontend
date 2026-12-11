import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import {
  PACK_TAGS,
  addPackNode,
  expectPackLoaded,
  showEmptyGraphAtZoomOne
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'

test.describe(
  'cg-use-everywhere restrictions editor on Nodes 2.0',
  { tag: [...PACK_TAGS, '@node', '@vue-nodes'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await expectPackLoaded(comfyPage, 'cg-use-everywhere')
      await showEmptyGraphAtZoomOne(comfyPage)
    })

    test('double-clicking the node body opens the restrictions editor', async ({
      comfyPage
    }) => {
      const id = await addPackNode(
        comfyPage,
        'Anything Everywhere',
        [300, 200],
        [260, 120]
      )
      const box = await comfyPage.vueNodes.getNodeLocator(id).boundingBox()
      expect(box).not.toBeNull()
      await comfyPage.page.mouse.dblclick(
        box!.x + box!.width / 2,
        box!.y + box!.height - 12
      )
      await expect(comfyPage.page.locator('.ue_properties_table')).toBeVisible()
    })

    test('double-clicking the title edits it without opening the restrictions editor', async ({
      comfyPage
    }) => {
      const id = await addPackNode(
        comfyPage,
        'Anything Everywhere',
        [300, 200],
        [260, 120]
      )
      const node = comfyPage.vueNodes.getNodeLocator(id)
      await node.getByText('Anything Everywhere', { exact: true }).dblclick()
      await expect(node.getByRole('textbox').first()).toBeFocused()
      await expect(comfyPage.page.locator('.ue_properties_table')).toHaveCount(
        0
      )
    })
  }
)
