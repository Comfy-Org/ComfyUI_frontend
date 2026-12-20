import { expect } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

test.describe(
  'Node context menu viewport overflow (#10824)',
  { tag: '@ui' },
  () => {
    test.use({
      initialSettings: {
        'Comfy.UseNewMenu': 'Disabled',
        'Comfy.Canvas.SelectionToolbox': true,
      },
    })

    const viewportShorterThanMenu = { width: 1280, height: 300 }

    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.page.setViewportSize(viewportShorterThanMenu)
      await comfyPage.workflow.loadWorkflow('nodes/single_ksampler')
    })

    async function openMoreOptions(comfyPage: ComfyPage) {
      const ksamplerNodes =
        await comfyPage.nodeOps.getNodeRefsByTitle('KSampler')
      if (ksamplerNodes.length === 0) {
        throw new Error('No KSampler nodes found')
      }

      const nodePos = await ksamplerNodes[0].getPosition()
      const viewportSize = comfyPage.page.viewportSize()!
      const lowerLeftWithLittleRoomBelow = {
        x: viewportSize.width / 3,
        y: viewportSize.height * 0.75,
      }
      await comfyPage.canvasOps.dragAndDrop(
        { x: nodePos.x, y: nodePos.y },
        lowerLeftWithLittleRoomBelow,
      )
      await comfyPage.nextFrame()

      await ksamplerNodes[0].click('title')

      await expect(comfyPage.page.locator('.selection-toolbox')).toBeVisible()

      const moreOptionsBtn = comfyPage.selectionToolbox.getByRole('button', {
        name: 'More Options',
        exact: true,
      })
      await expect(moreOptionsBtn).toBeVisible()
      await moreOptionsBtn.click()
      await comfyPage.nextFrame()

      const menu = comfyPage.page.getByRole('menu')
      await expect(menu).toBeVisible()

      return menu
    }

    test('last menu item "Delete" is reachable via scroll', async ({
      comfyPage,
    }) => {
      const menu = await openMoreOptions(comfyPage)

      await expect
        .poll(() => menu.evaluate((el) => el.scrollHeight > el.clientHeight), {
          message:
            'Menu should overflow vertically so this test exercises the viewport clamp',
        })
        .toBe(true)

      const deleteItem = menu.getByRole('menuitem', {
        name: 'Delete',
        exact: true,
      })
      const didScroll = await menu.evaluate((el) => {
        const previousScrollTop = el.scrollTop
        el.scrollTo({ top: el.scrollHeight })
        return el.scrollTop > previousScrollTop
      })
      expect(didScroll).toBe(true)
      await expect(deleteItem).toBeVisible()
    })

    test('last menu item "Delete" is clickable and removes the node', async ({
      comfyPage,
    }) => {
      const menu = await openMoreOptions(comfyPage)

      const deleteItem = menu.getByRole('menuitem', {
        name: 'Delete',
        exact: true,
      })
      await deleteItem.scrollIntoViewIfNeeded()
      await deleteItem.click()
      await comfyPage.nextFrame()

      await comfyPage.expectNodeCount(0)
    })
  },
)
