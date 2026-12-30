import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { expectElementScreenshot } from '@e2e/fixtures/utils/screenshotRegion'

test.describe('Classic node menu', { tag: ['@canvas', '@node'] }, () => {
  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow('nodes/single_ksampler')
  })

  test.describe('on the litegraph canvas', () => {
    test(
      'opens the classic menu 10px left of and 30px above the cursor, where litegraph did',
      { tag: '@screenshot' },
      async ({ comfyPage }) => {
        const ksampler = (
          await comfyPage.nodeOps.getNodeRefsByTitle('KSampler')
        )[0]
        await ksampler.centerOnNode()
        const cursor = await comfyPage.canvasOps.toAbsolute(
          await ksampler.getTitlePosition(),
        )
        const menu = comfyPage.contextMenu.ariaMenu

        await test.step('auto opens the menu at the cursor', async () => {
          await comfyPage.canvasOps.rightClick(cursor.x, cursor.y)
          await expect(menu).toBeVisible()
          await expect
            .poll(() => comfyPage.contextMenu.distanceFrom(cursor))
            .toBeLessThan(5)
          await comfyPage.page.keyboard.press('Escape')
          await expect(menu).toBeHidden()
        })

        await test.step('classic opens it up and left of the cursor', async () => {
          await comfyPage.settings.setSetting('Comfy.NodeMenu.Style', 'classic')
          await comfyPage.canvasOps.rightClick(cursor.x, cursor.y)

          await expect
            .poll(async () => {
              const box = await menu.boundingBox()
              return box && { x: box.x - cursor.x, y: box.y - cursor.y }
            })
            .toEqual({ x: -10, y: -30 })
          await expectElementScreenshot(menu, 'classic-node-menu.png')
        })
      },
    )

    test.describe('from the selection toolbox', () => {
      test.use({
        initialSettings: {
          'Comfy.Canvas.SelectionToolbox': true,
          'Comfy.NodeMenu.Style': 'classic',
        },
      })

      test('a second click on More Options closes the classic menu without running an item', async ({
        comfyPage,
      }) => {
        const ksampler = (
          await comfyPage.nodeOps.getNodeRefsByTitle('KSampler')
        )[0]
        await ksampler.centerOnNode()
        await ksampler.click('title')
        const moreOptions = comfyPage.selectionToolbox.getByRole('button', {
          name: 'More Options',
          exact: true,
        })

        await moreOptions.click()
        await expect(comfyPage.contextMenu.ariaMenu).toBeVisible()
        await moreOptions.click()

        await expect(comfyPage.contextMenu.ariaMenu).toBeHidden()
        await expect
          .poll(
            async () =>
              (await comfyPage.nodeOps.getNodeRefsByTitle('KSampler')).length,
          )
          .toBe(1)
      })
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
      const { header } = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
      const box = await header.boundingBox()
      expect(box, 'KSampler header is on screen').not.toBeNull()
      const { mouse } = comfyPage.page
      await mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)

      await test.step('the menu opens on press', async () => {
        await mouse.down({ button: 'right' })
        await expect(comfyPage.contextMenu.ariaMenu).toBeVisible()
      })

      await test.step('the release leaves the menu open and the graph unchanged', async () => {
        await mouse.up({ button: 'right' })

        await expect(comfyPage.contextMenu.ariaMenu).toBeVisible()
        await expect(comfyPage.vueNodes.getNodeByTitle('KSampler')).toHaveCount(
          1,
        )
        await expect.poll(() => comfyPage.nodeOps.getGraphNodesCount()).toBe(1)
      })
    })
  })
})
