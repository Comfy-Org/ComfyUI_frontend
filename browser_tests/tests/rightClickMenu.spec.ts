import { expect } from '@playwright/test'

import { NodeBadgeMode } from '@/types/nodeSource'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { DefaultGraphPositions } from '@e2e/fixtures/constants/defaultGraphPositions'
import {
  expectElementScreenshot,
  expectRegionScreenshot,
  graphItems
} from '@e2e/fixtures/utils/screenshotRegion'

test.use({ initialSettings: { 'Comfy.UseNewMenu': 'Disabled' } })

const EMPTY_LATENT_NODE_ID = 5

function emptyLatentNode(comfyPage: ComfyPage) {
  return comfyPage.nodeOps.getNodeRefById(EMPTY_LATENT_NODE_ID)
}

async function expectCanvasMenuScreenshot(comfyPage: ComfyPage) {
  await expectElementScreenshot(
    comfyPage.contextMenu.litegraphContextMenu,
    'right-click-menu.png'
  )
}

async function expectNodeMenuScreenshot(comfyPage: ComfyPage, name: string) {
  await comfyPage.nextFrame()
  await expectRegionScreenshot(
    comfyPage.page,
    [
      await emptyLatentNode(comfyPage),
      comfyPage.contextMenu.litegraphContextMenu
    ],
    name
  )
}

test.describe(
  'Canvas Right Click Menu',
  { tag: ['@screenshot', '@ui'] },
  () => {
    test('Can add node', async ({ comfyPage }) => {
      await comfyPage.canvasOps.rightClick()
      await expectCanvasMenuScreenshot(comfyPage)
      await comfyPage.page.getByText('Add Node').click()
      await comfyPage.page.getByText('model', { exact: true }).click()
      await comfyPage.page.getByText('loaders').click()
      await comfyPage.page.getByText('Load VAE', { exact: true }).click()
      await comfyPage.contextMenu.waitForHidden()
      await comfyPage.nextFrame()
      await expectRegionScreenshot(
        comfyPage.page,
        [await comfyPage.nodeOps.getNodeRefByType('VAELoader')],
        'add-node-node-added.png'
      )
    })

    test('Can add group', async ({ comfyPage }) => {
      await comfyPage.canvasOps.rightClick()
      await expectCanvasMenuScreenshot(comfyPage)
      await comfyPage.page.getByText('Add Group', { exact: true }).click()
      await comfyPage.contextMenu.waitForHidden()
      await comfyPage.nextFrame()
      await expectRegionScreenshot(
        comfyPage.page,
        [graphItems(comfyPage.page, 'groups')],
        'add-group-group-added.png'
      )
    })
  }
)

test.describe('Add Node Menu', { tag: ['@canvas', '@ui'] }, () => {
  test('Lists frontend-only core nodes above the custom section', async ({
    comfyPage
  }) => {
    const { page, contextMenu } = comfyPage
    await comfyPage.canvasOps.mouseClickAt(DefaultGraphPositions.emptySpace, {
      button: 'right'
    })
    await contextMenu.clickLitegraphMenuItem('Add Node')
    const addNodeMenu = contextMenu.litegraphMenuContaining('model >')
    const utilities = addNodeMenu
      .getByRole('menuitem', { name: 'utilities >', exact: true })
      .first()
    const separator = addNodeMenu.locator('.separator')
    await expect(utilities).toBeVisible()
    await expect(separator).toBeVisible()
    const utilitiesBounds = await utilities.boundingBox()
    const separatorBounds = await separator.boundingBox()
    expect(utilitiesBounds!.y).toBeLessThan(separatorBounds!.y)

    await utilities.hover()
    await expect(
      page.getByRole('menuitem', { name: 'Note', exact: true })
    ).toBeVisible()
    await expect(
      page.getByRole('menuitem', { name: 'Markdown Note', exact: true })
    ).toBeVisible()
    await expect(
      page.getByRole('menuitem', { name: 'Reroute', exact: true })
    ).toBeVisible()
    await page
      .getByRole('menuitem', { name: 'primitive >', exact: true })
      .hover()
    await expect(
      page.getByRole('menuitem', { name: 'Primitive', exact: true })
    ).toBeVisible()
  })

  test('Opens category submenus on hover', async ({ comfyPage }) => {
    const { contextMenu } = comfyPage
    const canvasMenu = contextMenu.litegraphMenuContaining('Add Node >')
    const addNodeMenu = contextMenu.litegraphMenuContaining('model >')
    const modelMenu = contextMenu.litegraphMenuContaining('loaders >')
    const loadersMenu = contextMenu.litegraphMenuContaining('Load VAE')
    const category = (name: string) =>
      addNodeMenu.getByRole('menuitem', { name, exact: true })

    await test.step('Hovering a category opens its submenu', async () => {
      await comfyPage.canvasOps.mouseClickAt(DefaultGraphPositions.emptySpace, {
        button: 'right'
      })
      await contextMenu.clickLitegraphMenuItem('Add Node')
      await category('model >').hover()
      await expect(modelMenu).toBeVisible()
    })

    await test.step('Clicking an open category keeps nested submenus', async () => {
      await modelMenu
        .getByRole('menuitem', { name: 'loaders >', exact: true })
        .hover()
      await expect(loadersMenu).toBeVisible()
      await category('model >').click()
      await expect(loadersMenu).toBeVisible()
    })

    await test.step('Gliding diagonally past sibling categories keeps the open submenu', async () => {
      const sampling = modelMenu.getByRole('menuitem', {
        name: 'sampling >',
        exact: true
      })
      await category('model >').hover({ position: { x: 10, y: 5 } })
      const target = (await sampling.boundingBox())!
      await comfyPage.page.mouse.move(
        target.x + target.width / 2,
        target.y + target.height / 2,
        { steps: 10 }
      )
      await expect(sampling).toHaveAttribute('aria-expanded', 'true')
      await expect(modelMenu).toBeVisible()
    })

    await test.step('Hovering another category swaps the submenu', async () => {
      await category('latent >').hover()
      await expect(modelMenu).toBeHidden()
      await expect(category('latent >')).toHaveAttribute(
        'aria-expanded',
        'true'
      )
      await expect(contextMenu.litegraphContextMenu).toHaveCount(3)
    })

    await test.step('Submenus at the right edge open leftward', async () => {
      const { width, height } = (await comfyPage.canvas.boundingBox())!
      await comfyPage.canvasOps.mouseClickAt({
        x: DefaultGraphPositions.emptySpace.x,
        y: height - 50
      })
      await contextMenu.waitForHidden()
      await comfyPage.toast.closeToasts()
      await comfyPage.canvasOps.mouseClickAt(
        { x: width - 10, y: DefaultGraphPositions.emptySpace.y },
        { button: 'right' }
      )
      await contextMenu.clickLitegraphMenuItem('Add Node')
      await category('model >').hover()
      await expect(modelMenu).toBeVisible()
      await expect
        .poll(async () => {
          const [parent, child, grandchild] = await Promise.all(
            [canvasMenu, addNodeMenu, modelMenu].map((menu) =>
              menu.boundingBox()
            )
          )
          return (
            child!.x + child!.width <= parent!.x + 1 &&
            grandchild!.x + grandchild!.width <= child!.x + 1
          )
        }, 'each submenu sits left of its parent')
        .toBe(true)
    })
  })
})

test.describe('Add Node Menu regressions', { tag: ['@canvas', '@ui'] }, () => {
  test.use({ viewport: { width: 650, height: 900 } })

  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.workflow.newBlankWorkflow()
    await comfyPage.canvasOps.rightClick(400, 320)
    await comfyPage.contextMenu.clickLitegraphMenuItem('Add Node')
  })

  test('Keeps nested menus separate when the left edge is exhausted', async ({
    comfyPage
  }) => {
    const { page, contextMenu } = comfyPage
    await page
      .getByRole('menuitem', { name: 'model >', exact: true })
      .first()
      .hover()
    await page
      .getByRole('menuitem', { name: 'sampling >', exact: true })
      .hover()
    await page
      .getByRole('menuitem', { name: 'schedulers >', exact: true })
      .hover()

    const parentMenu = contextMenu.litegraphMenuContaining('schedulers >')
    const childMenu = contextMenu.litegraphMenuContaining('BasicScheduler')
    await expect(childMenu).toBeVisible()
    const parent = await parentMenu.evaluate((menu) => {
      const { left, right } = menu.getBoundingClientRect()
      return { left, right }
    })
    const child = await childMenu.evaluate((menu) => {
      const { left, right, width } = menu.getBoundingClientRect()
      return { left, right, width }
    })

    expect(
      parent.right + child.width,
      'The child fits to the right'
    ).toBeLessThanOrEqual(650)
    expect(
      Math.max(
        0,
        Math.min(parent.right, child.right) - Math.max(parent.left, child.left)
      ),
      'The child must not cover its parent when another side has room'
    ).toBe(0)
  })
})

test.describe('Node Right Click Menu', { tag: ['@screenshot', '@ui'] }, () => {
  test('Can open properties panel', async ({ comfyPage }) => {
    await comfyPage.canvas.click({
      position: DefaultGraphPositions.emptyLatentWidgetClick,
      button: 'right'
    })
    await comfyPage.page.mouse.move(10, 10)
    await expectNodeMenuScreenshot(comfyPage, 'right-click-node.png')
    await comfyPage.page.getByText('Properties Panel').click()
    await comfyPage.contextMenu.waitForHidden()
    await comfyPage.nextFrame()
    await expectRegionScreenshot(
      comfyPage.page,
      [await emptyLatentNode(comfyPage), comfyPage.page.locator('#node-panel')],
      'right-click-node-properties-panel.png'
    )
  })

  test('Can collapse', async ({ comfyPage }) => {
    await comfyPage.canvas.click({
      position: DefaultGraphPositions.emptyLatentWidgetClick,
      button: 'right'
    })
    await comfyPage.page.mouse.move(10, 10)
    await expectNodeMenuScreenshot(comfyPage, 'right-click-node.png')
    await comfyPage.page.getByText('Collapse').click()
    await comfyPage.contextMenu.waitForHidden()
    await comfyPage.nextFrame()
    await expectRegionScreenshot(
      comfyPage.page,
      [await emptyLatentNode(comfyPage)],
      'right-click-node-collapsed.png'
    )
  })

  test('Can collapse (Node Badge)', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting(
      'Comfy.NodeBadge.NodeIdBadgeMode',
      NodeBadgeMode.ShowAll
    )
    await comfyPage.settings.setSetting(
      'Comfy.NodeBadge.NodeSourceBadgeMode',
      NodeBadgeMode.ShowAll
    )

    await comfyPage.canvas.click({
      position: DefaultGraphPositions.emptyLatentWidgetClick,
      button: 'right'
    })
    await comfyPage.page.mouse.move(10, 10)
    await comfyPage.nextFrame()
    await comfyPage.page.getByText('Collapse').click()
    await comfyPage.contextMenu.waitForHidden()
    await comfyPage.nextFrame()
    await expectRegionScreenshot(
      comfyPage.page,
      [await emptyLatentNode(comfyPage)],
      'right-click-node-collapsed-badge.png'
    )
  })

  test('Can bypass', async ({ comfyPage }) => {
    await comfyPage.canvas.click({
      position: DefaultGraphPositions.emptyLatentWidgetClick,
      button: 'right'
    })
    await comfyPage.page.mouse.move(10, 10)
    await comfyPage.page.getByText('Bypass').click()
    await comfyPage.contextMenu.waitForHidden()
    await comfyPage.nextFrame()
    const node = await emptyLatentNode(comfyPage)
    await expect.poll(() => node.isBypassed()).toBe(true)
    await expectRegionScreenshot(
      comfyPage.page,
      [node],
      'right-click-node-bypassed.png'
    )
  })

  test('Can pin and unpin', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting('Comfy.Graph.AutoPanSpeed', 0)
    const latentNode = await emptyLatentNode(comfyPage)
    const originalPosition = await latentNode.getPosition()
    await latentNode.clickContextMenuOption('Pin')
    await comfyPage.contextMenu.waitForHidden()
    await comfyPage.nextFrame()
    await expect.poll(() => latentNode.isPinned()).toBe(true)
    const titlePos = await latentNode.getTitlePosition()
    await comfyPage.canvasOps.dragAndDrop(titlePos, { x: 16, y: 16 })
    await comfyPage.nextFrame()
    await expect.poll(() => latentNode.getPosition()).toEqual(originalPosition)
    await latentNode.click('title', { button: 'right' })
    await comfyPage.contextMenu.menuItems.filter({ hasText: /^Unpin$/ }).click()
    await comfyPage.contextMenu.waitForHidden()
    await comfyPage.nextFrame()
    await expect.poll(() => latentNode.isPinned()).toBe(false)

    await comfyPage.canvasOps.dragAndDrop(titlePos, { x: 200, y: 590 })
    await expect
      .poll(() => latentNode.getPosition())
      .not.toEqual(originalPosition)
    await latentNode.click('title', { button: 'right' })
    await expect(
      comfyPage.contextMenu.menuItems.filter({ hasText: /^Pin$/ })
    ).toBeVisible()
    await comfyPage.page.keyboard.press('Escape')
  })

  test('Can pin/unpin selected nodes', async ({ comfyPage }) => {
    const pinTargets = [
      ...(await comfyPage.nodeOps.getNodeRefsByTitle(
        'CLIP Text Encode (Prompt)'
      )),
      await emptyLatentNode(comfyPage)
    ]
    const unselectedNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
    await comfyPage.nodeOps.selectNodes(['CLIP Text Encode (Prompt)'])
    await comfyPage.page.keyboard.down('Control')
    await comfyPage.canvas.click({
      position: DefaultGraphPositions.emptyLatentWidgetClick,
      button: 'right'
    })
    await comfyPage.page.mouse.move(10, 10)
    await comfyPage.nextFrame()
    await comfyPage.contextMenu.menuItems.filter({ hasText: /^Pin$/ }).click()
    await comfyPage.page.keyboard.up('Control')
    await comfyPage.contextMenu.waitForHidden()
    await comfyPage.nextFrame()
    await expect
      .poll(() =>
        Promise.all(
          [...pinTargets, unselectedNode].map((node) => node.isPinned())
        )
      )
      .toEqual([true, true, true, false])
    await comfyPage.canvas.click({
      position: DefaultGraphPositions.emptyLatentWidgetClick,
      button: 'right'
    })
    await comfyPage.page.mouse.move(10, 10)
    await comfyPage.nextFrame()
    await comfyPage.contextMenu.menuItems.filter({ hasText: /^Unpin$/ }).click()
    await comfyPage.contextMenu.waitForHidden()
    await comfyPage.nextFrame()
    await expect
      .poll(() =>
        Promise.all(
          [...pinTargets, unselectedNode].map((node) => node.isPinned())
        )
      )
      .toEqual([false, false, false, false])
  })

  test('Can clone pinned nodes', async ({ comfyPage }) => {
    const nodeCount = await comfyPage.nodeOps.getGraphNodesCount()
    const node = (await comfyPage.nodeOps.getFirstNodeRef())!
    await node.clickContextMenuOption('Pin')
    await comfyPage.contextMenu.waitForHidden()
    await node.click('title', { button: 'right' })
    await expect(
      comfyPage.page.locator('.litemenu-entry:has-text("Unpin")')
    ).toBeAttached()
    const cloneItem = comfyPage.page.locator(
      '.litemenu-entry:has-text("Clone")'
    )
    await cloneItem.click()
    await comfyPage.contextMenu.waitForHidden()
    await comfyPage.expectNodeCount(nodeCount + 1)
  })
})
