import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { DefaultGraphPositions } from '@e2e/fixtures/constants/defaultGraphPositions'
import {
  expectElementScreenshot,
  expectRegionScreenshot,
  graphItems,
} from '@e2e/fixtures/utils/screenshotRegion'
import { expect } from '@playwright/test'

import { NodeBadgeMode } from '@/types/nodeSource'

test.use({ initialSettings: { 'Comfy.UseNewMenu': 'Disabled' } })

const EMPTY_LATENT_NODE_ID = 5

function emptyLatentNode(comfyPage: ComfyPage) {
  return comfyPage.nodeOps.getNodeRefById(EMPTY_LATENT_NODE_ID)
}

function submenu(comfyPage: ComfyPage, name: string) {
  return comfyPage.page.getByRole('menu', { name, exact: true })
}

function menuItem(comfyPage: ComfyPage, name: string) {
  return comfyPage.page.getByRole('menuitem', { name, exact: true }).first()
}

async function glideThroughSubmenus(comfyPage: ComfyPage, names: string[]) {
  const { mouse } = comfyPage.page
  let y: number | undefined
  for (const name of names) {
    const box = await menuItem(comfyPage, name).boundingBox()
    if (!box) throw new Error(`Menu item ${name} is not visible`)
    const x = box.x + box.width / 2
    if (y !== undefined) await mouse.move(x, y, { steps: 8 })
    y = box.y + box.height / 2
    await mouse.move(x, y, { steps: 8 })
  }
}

async function expectCanvasMenuScreenshot(comfyPage: ComfyPage) {
  await expectElementScreenshot(
    comfyPage.contextMenu.ariaMenu,
    'right-click-menu.png',
  )
}

async function expectNodeMenuScreenshot(comfyPage: ComfyPage, name: string) {
  await comfyPage.nextFrame()
  await expectRegionScreenshot(
    comfyPage.page,
    [await emptyLatentNode(comfyPage), comfyPage.contextMenu.ariaMenu],
    name,
  )
}

test.describe(
  'Canvas Right Click Menu',
  { tag: ['@screenshot', '@ui'] },
  () => {
    test('Can add node', async ({ comfyPage }) => {
      await comfyPage.canvasOps.rightClick()
      await expectCanvasMenuScreenshot(comfyPage)
      await menuItem(comfyPage, 'Add Node').hover()
      await menuItem(comfyPage, 'model').hover()
      await menuItem(comfyPage, 'loaders').hover()
      await comfyPage.page.keyboard.press('ArrowRight')
      await menuItem(comfyPage, 'Load VAE').press('Enter')
      await comfyPage.contextMenu.waitForHidden()
      await comfyPage.nextFrame()
      await expectRegionScreenshot(
        comfyPage.page,
        [await comfyPage.nodeOps.getNodeRefByType('VAELoader')],
        'add-node-node-added.png',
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
        'add-group-group-added.png',
      )
    })
  },
)

test.describe('Add Node Menu', { tag: ['@canvas', '@ui'] }, () => {
  test('Lists frontend-only core nodes above the custom section', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    await comfyPage.canvasOps.mouseClickAt(DefaultGraphPositions.emptySpace, {
      button: 'right',
    })
    await menuItem(comfyPage, 'Add Node').hover()
    const addNodeMenu = submenu(comfyPage, 'Add Node')
    const utilities = addNodeMenu
      .getByRole('menuitem', { name: 'utilities', exact: true })
      .first()
    const separator = addNodeMenu.getByRole('separator').last()
    await expect(utilities).toBeVisible()
    await expect(separator).toBeVisible()
    const utilitiesBounds = await utilities.boundingBox()
    const separatorBounds = await separator.boundingBox()
    expect(utilitiesBounds!.y).toBeLessThan(separatorBounds!.y)

    await utilities.hover()
    await expect(
      page.getByRole('menuitem', { name: 'Note', exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('menuitem', { name: 'Markdown Note', exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('menuitem', { name: 'Reroute', exact: true }),
    ).toBeVisible()
    await page.getByRole('menuitem', { name: 'primitive', exact: true }).hover()
    await expect(
      page.getByRole('menuitem', { name: 'Primitive', exact: true }),
    ).toBeVisible()
  })

  test('Opens category submenus on hover', async ({ comfyPage }) => {
    const { contextMenu } = comfyPage
    const canvasMenu = contextMenu.ariaMenu.first()
    const addNodeMenu = submenu(comfyPage, 'Add Node')
    const modelMenu = submenu(comfyPage, 'model')
    const loadersMenu = submenu(comfyPage, 'loaders')
    const category = (name: string) =>
      addNodeMenu.getByRole('menuitem', { name, exact: true }).first()

    await test.step('Hovering a category opens its submenu', async () => {
      await comfyPage.canvasOps.mouseClickAt(DefaultGraphPositions.emptySpace, {
        button: 'right',
      })
      await menuItem(comfyPage, 'Add Node').hover()
      await category('model').hover()
      await expect(modelMenu).toBeVisible()
    })

    await test.step('Nested submenus leave the open category clickable', async () => {
      await modelMenu
        .getByRole('menuitem', { name: 'loaders', exact: true })
        .hover()
      await expect(loadersMenu).toBeVisible()
      await category('model').click()
      await expect(modelMenu).toBeVisible()
    })

    await test.step('Gliding diagonally past sibling categories keeps the open submenu', async () => {
      const sampling = modelMenu.getByRole('menuitem', {
        name: 'sampling',
        exact: true,
      })
      await category('model').hover({ position: { x: 10, y: 5 } })
      const target = (await sampling.boundingBox())!
      await comfyPage.page.mouse.move(
        target.x + target.width / 2,
        target.y + target.height / 2,
        { steps: 10 },
      )
      await expect(sampling).toHaveAttribute('aria-expanded', 'true')
      await expect(modelMenu).toBeVisible()
    })

    await test.step('Hovering another category swaps the submenu', async () => {
      await category('latent').hover()
      await expect(modelMenu).toBeHidden()
      await expect(category('latent')).toHaveAttribute('aria-expanded', 'true')
      await expect(contextMenu.ariaMenu).toHaveCount(3)
    })

    await test.step('Submenus at the right edge open leftward', async () => {
      const { width, height } = (await comfyPage.canvas.boundingBox())!
      await comfyPage.canvasOps.mouseClickAt({
        x: DefaultGraphPositions.emptySpace.x,
        y: height - 50,
      })
      await contextMenu.waitForHidden()
      await comfyPage.toast.closeToasts()
      await comfyPage.canvasOps.mouseClickAt(
        { x: width - 10, y: DefaultGraphPositions.emptySpace.y },
        { button: 'right' },
      )
      await glideThroughSubmenus(comfyPage, ['Add Node', 'model'])
      await expect(modelMenu).toBeVisible()
      await expect
        .poll(async () => {
          const [parent, child, grandchild] = await Promise.all(
            [canvasMenu, addNodeMenu, modelMenu].map((menu) =>
              menu.boundingBox(),
            ),
          )
          return (
            child!.x + child!.width <= parent!.x + 1 &&
            grandchild!.x + grandchild!.width <= child!.x + 1
          )
        }, 'each submenu sits left of its parent')
        .toBe(true)
    })
  })

  test('Opens Advanced Node Search from below Add Group', async ({
    comfyPage,
  }) => {
    await comfyPage.canvasOps.mouseClickAt(DefaultGraphPositions.emptySpace, {
      button: 'right',
    })
    const labels = (
      await comfyPage.page
        .getByRole('menu')
        .getByRole('menuitem')
        .allTextContents()
    ).map((label) => label.trim())
    const addGroup = labels.indexOf('Add Group')
    expect(labels.slice(addGroup, addGroup + 2)).toEqual([
      'Add Group',
      'Advanced Node Search',
    ])

    await menuItem(comfyPage, 'Advanced Node Search').click()
    await expect(comfyPage.searchBoxV2.input).toBeVisible()
  })

  test('Adds a node found by searching across every category', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    await comfyPage.canvasOps.mouseClickAt(DefaultGraphPositions.emptySpace, {
      button: 'right',
    })
    await menuItem(comfyPage, 'Add Node').hover()
    const addNodeMenu = submenu(comfyPage, 'Add Node')

    await expect(
      addNodeMenu.getByRole('searchbox', { name: 'Search Nodes' }),
    ).toBeFocused()
    await page.keyboard.type('vae decode tiled')
    await expect(
      addNodeMenu.getByRole('menuitem', { name: 'model', exact: true }),
    ).toBeHidden()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await comfyPage.contextMenu.waitForHidden()

    await expect
      .poll(
        async () =>
          (await comfyPage.nodeOps.getNodeRefsByType('VAEDecodeTiled')).length,
      )
      .toBe(1)
  })

  test('Adds the only search match on Enter', async ({ comfyPage }) => {
    const { page } = comfyPage
    await comfyPage.canvasOps.mouseClickAt(DefaultGraphPositions.emptySpace, {
      button: 'right',
    })
    await menuItem(comfyPage, 'Add Node').hover()
    const addNodeMenu = submenu(comfyPage, 'Add Node')

    await expect(
      addNodeMenu.getByRole('searchbox', { name: 'Search Nodes' }),
    ).toBeFocused()
    await page.keyboard.type('vae encode tiled')
    await expect(addNodeMenu.getByRole('menuitem')).toHaveCount(1)
    await page.keyboard.press('Enter')
    await comfyPage.contextMenu.waitForHidden()

    await expect
      .poll(
        async () =>
          (await comfyPage.nodeOps.getNodeRefsByType('VAEEncodeTiled')).length,
      )
      .toBe(1)
  })

  test('Lists title matches first, closest first', async ({ comfyPage }) => {
    await comfyPage.canvasOps.mouseClickAt(DefaultGraphPositions.emptySpace, {
      button: 'right',
    })
    await menuItem(comfyPage, 'Add Node').hover()
    const addNodeMenu = submenu(comfyPage, 'Add Node')

    await addNodeMenu
      .getByRole('searchbox', { name: 'Search Nodes' })
      .fill('comp ima')

    const results = addNodeMenu.getByRole('menuitem')
    await expect(results.nth(0)).toContainText('Compare Images')
    await expect(results.nth(1)).toContainText('Image Composite Masked')
    await expect(results.last()).toContainText('Combine Masks')
  })

  test('Reaches every match of a broad search from the keyboard', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    await comfyPage.canvasOps.mouseClickAt(DefaultGraphPositions.emptySpace, {
      button: 'right',
    })
    await menuItem(comfyPage, 'Add Node').hover()
    const addNodeMenu = submenu(comfyPage, 'Add Node')
    await addNodeMenu.getByRole('searchbox', { name: 'Search Nodes' }).fill('v')

    const highlighted = addNodeMenu
      .getByRole('menuitem')
      .and(page.locator('[data-highlighted]'))
    const visited = new Set<string>()
    for (let step = 0; step < 60; step++) {
      await page.keyboard.press('ArrowDown')
      visited.add(await highlighted.innerText())
    }
    expect(visited.size).toBe(60)
  })

  test('Browses, searches, adds and undoes a node from the canvas menu', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    const addNodeMenu = submenu(comfyPage, 'Add Node')

    await test.step('Browse Add Node by category', async () => {
      await comfyPage.canvasOps.mouseClickAt(DefaultGraphPositions.emptySpace, {
        button: 'right',
      })
      await menuItem(comfyPage, 'Add Node').hover()
      await menuItem(comfyPage, 'model').hover()
      await menuItem(comfyPage, 'loaders').hover()
      await expect(menuItem(comfyPage, 'Load VAE')).toBeVisible()
    })

    await test.step('Search every category and add the match', async () => {
      await addNodeMenu
        .getByRole('searchbox', { name: 'Search Nodes' })
        .pressSequentially('vae decode tiled')
      await expect(
        addNodeMenu.getByRole('menuitem', { name: 'model', exact: true }),
      ).toBeHidden()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await comfyPage.contextMenu.waitForHidden()
      await expect
        .poll(
          async () =>
            (await comfyPage.nodeOps.getNodeRefsByType('VAEDecodeTiled'))
              .length,
        )
        .toBe(1)
    })

    await test.step('Undo the added node in one step', async () => {
      await comfyPage.keyboard.undo()
      await expect
        .poll(
          async () =>
            (await comfyPage.nodeOps.getNodeRefsByType('VAEDecodeTiled'))
              .length,
        )
        .toBe(0)
    })
  })
})

test.describe('Add Node Menu regressions', { tag: ['@canvas', '@ui'] }, () => {
  test.use({ viewport: { width: 650, height: 900 } })

  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.workflow.newBlankWorkflow()
    await comfyPage.canvasOps.rightClick(400, 320)
    await menuItem(comfyPage, 'Add Node').hover()
  })

  test('Keeps nested menus separate when the left edge is exhausted', async ({
    comfyPage,
  }) => {
    await glideThroughSubmenus(comfyPage, [
      'Add Node',
      'model',
      'sampling',
      'schedulers',
    ])

    const parentMenu = submenu(comfyPage, 'sampling')
    const childMenu = submenu(comfyPage, 'schedulers')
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
      'The child fits to the right',
    ).toBeLessThanOrEqual(650)
    expect(
      Math.max(
        0,
        Math.min(parent.right, child.right) - Math.max(parent.left, child.left),
      ),
      'The child must not cover its parent when another side has room',
    ).toBe(0)
  })
})

test.describe('Node Right Click Menu', { tag: ['@screenshot', '@ui'] }, () => {
  test('Can collapse', async ({ comfyPage }) => {
    await comfyPage.canvas.click({
      position: DefaultGraphPositions.emptyLatentWidgetClick,
      button: 'right',
    })
    await comfyPage.page.mouse.move(10, 10)
    await expectNodeMenuScreenshot(comfyPage, 'right-click-node.png')
    await menuItem(comfyPage, 'Minimize Node').click()
    await comfyPage.contextMenu.waitForHidden()
    await comfyPage.nextFrame()
    await expectRegionScreenshot(
      comfyPage.page,
      [await emptyLatentNode(comfyPage)],
      'right-click-node-collapsed.png',
    )
  })

  test('Can collapse (Node Badge)', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting(
      'Comfy.NodeBadge.NodeIdBadgeMode',
      NodeBadgeMode.ShowAll,
    )
    await comfyPage.settings.setSetting(
      'Comfy.NodeBadge.NodeSourceBadgeMode',
      NodeBadgeMode.ShowAll,
    )

    await comfyPage.canvas.click({
      position: DefaultGraphPositions.emptyLatentWidgetClick,
      button: 'right',
    })
    await comfyPage.page.mouse.move(10, 10)
    await comfyPage.nextFrame()
    await menuItem(comfyPage, 'Minimize Node').click()
    await comfyPage.contextMenu.waitForHidden()
    await comfyPage.nextFrame()
    await expectRegionScreenshot(
      comfyPage.page,
      [await emptyLatentNode(comfyPage)],
      'right-click-node-collapsed-badge.png',
    )
  })

  test('Can bypass', async ({ comfyPage }) => {
    await comfyPage.canvas.click({
      position: DefaultGraphPositions.emptyLatentWidgetClick,
      button: 'right',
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
      'right-click-node-bypassed.png',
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
      comfyPage.contextMenu.menuItems.filter({ hasText: /^Pin$/ }),
    ).toBeVisible()
    await comfyPage.page.keyboard.press('Escape')
  })

  test('Can pin/unpin selected nodes', async ({ comfyPage }) => {
    const pinTargets = [
      ...(await comfyPage.nodeOps.getNodeRefsByTitle(
        'CLIP Text Encode (Prompt)',
      )),
      await emptyLatentNode(comfyPage),
    ]
    const unselectedNode = await comfyPage.nodeOps.getNodeRefByType('KSampler')
    await comfyPage.nodeOps.selectNodes(['CLIP Text Encode (Prompt)'])
    await comfyPage.page.keyboard.down('Control')
    await comfyPage.canvas.click({
      position: DefaultGraphPositions.emptyLatentWidgetClick,
      button: 'right',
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
          [...pinTargets, unselectedNode].map((node) => node.isPinned()),
        ),
      )
      .toEqual([true, true, true, false])
    await comfyPage.canvas.click({
      position: DefaultGraphPositions.emptyLatentWidgetClick,
      button: 'right',
    })
    await comfyPage.page.mouse.move(10, 10)
    await comfyPage.nextFrame()
    await comfyPage.contextMenu.menuItems.filter({ hasText: /^Unpin$/ }).click()
    await comfyPage.contextMenu.waitForHidden()
    await comfyPage.nextFrame()
    await expect
      .poll(() =>
        Promise.all(
          [...pinTargets, unselectedNode].map((node) => node.isPinned()),
        ),
      )
      .toEqual([false, false, false, false])
  })

  test('Can clone pinned nodes', async ({ comfyPage }) => {
    const nodeCount = await comfyPage.nodeOps.getGraphNodesCount()
    const node = (await comfyPage.nodeOps.getFirstNodeRef())!
    await node.clickContextMenuOption('Pin')
    await comfyPage.contextMenu.waitForHidden()
    await node.click('title', { button: 'right' })
    await expect(menuItem(comfyPage, 'Unpin')).toBeVisible()
    await menuItem(comfyPage, 'Duplicate').click()
    await comfyPage.contextMenu.waitForHidden()
    await comfyPage.expectNodeCount(nodeCount + 1)
  })
})
