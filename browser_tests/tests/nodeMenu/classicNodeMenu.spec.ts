import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

test.describe('Classic node menu', { tag: ['@canvas', '@node'] }, () => {
  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow('nodes/single_ksampler')
  })

  test.describe('on the litegraph canvas', () => {
    test('opens the classic menu where litegraph did, offset from where auto opens it', async ({
      comfyPage,
    }) => {
      const ksampler = (
        await comfyPage.nodeOps.getNodeRefsByTitle('KSampler')
      )[0]
      await ksampler.centerOnNode()
      const cursor = await comfyPage.canvasOps.toAbsolute(
        await ksampler.getTitlePosition(),
      )
      const { mouse } = comfyPage.page
      const menu = comfyPage.contextMenu.ariaMenu

      await mouse.click(cursor.x, cursor.y, { button: 'right' })
      await expect(menu).toBeVisible()
      await expect
        .poll(() => comfyPage.contextMenu.distanceFrom(cursor), {
          message: 'auto opens the menu at the cursor',
        })
        .toBeLessThan(5)
      const autoBox = await menu.boundingBox()
      await comfyPage.page.keyboard.press('Escape')
      await expect(menu).toBeHidden()

      await comfyPage.settings.setSetting('Comfy.NodeMenu.Style', 'classic')
      await mouse.click(cursor.x, cursor.y, { button: 'right' })

      await expect
        .poll(async () => {
          const box = await menu.boundingBox()
          return box && { x: box.x - autoBox!.x, y: box.y - autoBox!.y }
        })
        .toEqual({ x: -10, y: -30 })
    })
  })

  test.describe('with Vue nodes', { tag: '@vue-nodes' }, () => {
    test.use({ initialSettings: { 'Comfy.NodeMenu.Style': 'classic' } })

    test('releasing the button that opened the menu runs no item', async ({
      comfyPage,
    }) => {
      await (
        await comfyPage.nodeOps.getNodeRefsByTitle('KSampler')
      )[0].centerOnNode()
      const header = comfyPage.vueNodes
        .getNodeByTitle('KSampler')
        .locator('.lg-node-header')
      const box = await header.boundingBox()
      expect(box, 'KSampler header is on screen').not.toBeNull()
      const { mouse } = comfyPage.page
      await mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)

      await mouse.down({ button: 'right' })
      await expect(
        comfyPage.contextMenu.ariaMenu,
        'the menu opens on press, before the release',
      ).toBeVisible()
      await mouse.up({ button: 'right' })

      await expect(comfyPage.contextMenu.ariaMenu).toBeVisible()
      await expect(comfyPage.vueNodes.getNodeByTitle('KSampler')).toHaveCount(1)
      await expect.poll(() => comfyPage.nodeOps.getGraphNodesCount()).toBe(1)
    })
  })
})
