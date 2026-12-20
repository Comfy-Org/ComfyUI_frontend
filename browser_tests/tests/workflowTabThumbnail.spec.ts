import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'

test.describe('Workflow Tab Thumbnails', { tag: '@workflow' }, () => {
  async function getTab(comfyPage: ComfyPage, index: number) {
    return comfyPage.menu.topbar.getTab(index)
  }

  async function getTabPopover(
    comfyPage: ComfyPage,
    index: number,
    name?: string,
  ) {
    const tab = await getTab(comfyPage, index)
    await tab.hover()

    const popover = comfyPage.page.locator('.workflow-popover-fade')
    await expect(popover).toHaveCount(1)
    await expect(popover).toBeVisible()
    if (name) {
      await expect(popover).toContainText(name)
    }
    return popover
  }

  async function getTabThumbnailImage(
    comfyPage: ComfyPage,
    index: number,
    name?: string,
  ) {
    const popover = await getTabPopover(comfyPage, index, name)
    const thumbnailImg = popover.locator('.workflow-preview-thumbnail img')
    return thumbnailImg
  }

  async function getNodeThumbnailBase64(comfyPage: ComfyPage, index: number) {
    const thumbnailImg = await getTabThumbnailImage(comfyPage, index)
    const src = (await thumbnailImg.getAttribute('src'))!

    const base64 = await comfyPage.page.evaluate(async (src: string) => {
      const blob = await fetch(src).then((res) => res.blob())
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onloadend = () => resolve(reader.result)
        reader.onerror = reject
        reader.readAsDataURL(blob)
      })
    }, src)
    return base64
  }

  test('Should show thumbnail when hovering over a non-active tab', async ({
    comfyPage,
  }) => {
    await comfyPage.menu.topbar.triggerTopbarCommand(['New'])
    const thumbnailImg = await getTabThumbnailImage(
      comfyPage,
      0,
      'Unsaved Workflow',
    )
    await expect(thumbnailImg).toBeVisible()
    const tab = await getTab(comfyPage, 0)
    const popover = comfyPage.page.getByRole('dialog')
    await expect(async () => {
      const tabBox = await tab.boundingBox()
      const popoverBox = await popover.boundingBox()
      if (!tabBox || !popoverBox) throw new Error('Missing tab preview bounds')
      expect(popoverBox.x).toBeLessThan(tabBox.x + tabBox.width)
      expect(popoverBox.x + popoverBox.width).toBeGreaterThan(tabBox.x)
      const gap = popoverBox.y - (tabBox.y + tabBox.height)
      expect(gap).toBeGreaterThanOrEqual(0)
      expect(gap).toBeLessThanOrEqual(16)
    }).toPass({ timeout: 5000 })
  })

  test('Should not show thumbnail for active tab', async ({ comfyPage }) => {
    await comfyPage.menu.topbar.triggerTopbarCommand(['New'])
    const thumbnailImg = await getTabThumbnailImage(
      comfyPage,
      1,
      'Unsaved Workflow (2)',
    )
    await expect(thumbnailImg).toBeHidden()
  })

  test('Ctrl/Cmd+S saves while a tab thumbnail is visible', async ({
    comfyPage,
  }) => {
    await comfyPage.menu.topbar.triggerTopbarCommand(['New'])
    const popover = await getTabPopover(comfyPage, 0)
    await expect(popover).not.toHaveAttribute('aria-modal', 'true')

    await comfyPage.page.keyboard.press('ControlOrMeta+s')

    await expect(comfyPage.menu.topbar.getSaveDialog()).toBeVisible()
  })

  async function addNode(comfyPage: ComfyPage, category: string, node: string) {
    const canvasArea = await comfyPage.canvas.boundingBox()

    await comfyPage.page.mouse.move(
      canvasArea!.x + canvasArea!.width / 2,
      canvasArea!.y + canvasArea!.height / 2,
    )
    await expect(comfyPage.page.locator('.workflow-popover-fade')).toHaveCount(
      0,
    )

    await comfyPage.canvasOps.rightClick(200, 200)
    await comfyPage.page.getByText('Add Node').click()
    await comfyPage.nextFrame()
    await comfyPage.page.getByText('model', { exact: true }).click()
    await comfyPage.nextFrame()
    await comfyPage.page.getByText(category).click()
    await comfyPage.nextFrame()
    await comfyPage.page.getByText(node, { exact: true }).click()
    await comfyPage.nextFrame()
  }

  test('Thumbnail should update when switching tabs', async ({ comfyPage }) => {
    test.slow()

    await comfyPage.nextFrame()

    await comfyPage.menu.topbar.triggerTopbarCommand(['New'])
    await comfyPage.nextFrame()

    const tab0ThumbnailWithNodes = await getNodeThumbnailBase64(comfyPage, 0)

    await addNode(comfyPage, 'loaders', 'Load Checkpoint')
    await comfyPage.nextFrame()

    await (await getTab(comfyPage, 0)).click()
    await comfyPage.nextFrame()

    const tab1ThumbnailWithNode = await getNodeThumbnailBase64(comfyPage, 1)

    expect(tab0ThumbnailWithNodes).not.toBe(tab1ThumbnailWithNode)

    const tab1ThumbnailBefore = await getNodeThumbnailBase64(comfyPage, 1)

    await (await getTab(comfyPage, 1)).click()
    await comfyPage.nextFrame()
    await (await getTab(comfyPage, 0)).click()
    await comfyPage.nextFrame()

    const tab1ThumbnailAfter = await getNodeThumbnailBase64(comfyPage, 1)
    expect(tab1ThumbnailBefore).toBe(tab1ThumbnailAfter)

    await comfyPage.nodeOps.addNode('VAELoader', undefined, { x: 200, y: 200 })
    await comfyPage.nextFrame()

    await comfyPage.workflow.switchToTab('Unsaved Workflow (2)')

    const tab0ThumbnailAfterNewNode = await getNodeThumbnailBase64(comfyPage, 0)

    expect(tab0ThumbnailWithNodes).not.toBe(tab0ThumbnailAfterNewNode)
  })
})
