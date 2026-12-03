import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

test.describe('Node library sidebar V2', () => {
  test.beforeEach(async ({ comfyPage }) => {
    const tab = comfyPage.menu.nodeLibraryTabV2
    await tab.open()
  })

  test('All tab displays node tree with folders', async ({ comfyPage }) => {
    const tab = comfyPage.menu.nodeLibraryTabV2

    await expect(tab.allTab).toHaveAttribute('aria-selected', 'true')
    await expect(tab.getFolder('model')).toBeVisible()
  })

  test('Can expand folder and see nodes in All tab', async ({ comfyPage }) => {
    const tab = comfyPage.menu.nodeLibraryTabV2

    await tab.expandFolder('model')
    await tab.expandFolder('sampling')
    await expect(tab.getNode('KSampler (Advanced)')).toBeVisible()
  })

  test('Clicking a folder focuses it for keyboard navigation', async ({
    comfyPage
  }) => {
    const tab = comfyPage.menu.nodeLibraryTabV2

    await tab.expandFolder('model')
    await expect(tab.getFolder('model')).toBeFocused()

    await comfyPage.page.keyboard.press('ArrowLeft')
    await expect(tab.getFolder('model')).toHaveAttribute(
      'aria-expanded',
      'false'
    )
  })

  test('Search filters nodes in All tab', async ({ comfyPage }) => {
    const tab = comfyPage.menu.nodeLibraryTabV2

    await expect(tab.getNode('KSampler (Advanced)')).toBeHidden()

    await tab.searchInput.fill('KSampler (Advanced)')
    await expect(tab.getNode('KSampler (Advanced)')).toBeVisible()
    await expect(tab.getNode('CLIPLoader')).toBeHidden()
  })

  test('Drag node to canvas adds it', async ({ comfyPage }) => {
    const tab = comfyPage.menu.nodeLibraryTabV2

    await tab.expandFolder('model')
    await tab.expandFolder('sampling')
    await expect(tab.getNode('KSampler (Advanced)')).toBeVisible()

    const initialCount = await comfyPage.nodeOps.getGraphNodesCount()

    await expect
      .poll(
        async () => await comfyPage.page.locator('#graph-canvas').boundingBox()
      )
      .toBeTruthy()
    const canvasBoundingBox = (await comfyPage.page
      .locator('#graph-canvas')
      .boundingBox())!
    const targetPosition = {
      x: canvasBoundingBox.x + canvasBoundingBox.width / 2,
      y: canvasBoundingBox.y + canvasBoundingBox.height / 2
    }

    const nodeLocator = tab.getNode('KSampler (Advanced)')
    await nodeLocator.dragTo(comfyPage.page.locator('#graph-canvas'), {
      targetPosition
    })

    await comfyPage.expectNodeCount(initialCount + 1)
  })

  test('Right-click node shows context menu with bookmark option', async ({
    comfyPage
  }) => {
    const tab = comfyPage.menu.nodeLibraryTabV2
    const menu = comfyPage.contextMenu

    await tab.expandFolder('model')
    await tab.expandFolder('sampling')
    const node = tab.getNode('KSampler (Advanced)')
    await expect(node).toBeVisible()

    await menu.openFor(node)
    await menu.hoverItem('Bookmark Node', 'content')

    const hoverStyle = await menu.getItemStyle('Bookmark Node')
    const expectedBackground = await menu.resolveBackgroundToken('--accent')
    expect.soft(hoverStyle).toEqual({
      backgroundColor: expectedBackground,
      borderRadius: '6px',
      paddingBottom: '6px',
      paddingLeft: '12px',
      paddingRight: '12px',
      paddingTop: '6px'
    })

    await menu.focusItemWithKeyboard('Bookmark Node')
    expect.soft(await menu.getItemStyle('Bookmark Node')).toEqual(hoverStyle)

    await menu.clickMenuItemExact('Bookmark Node')
    await expect(tab.getNodes('KSampler (Advanced)')).toHaveCount(2)

    await menu.openFor(tab.getNode('KSampler (Advanced)').first())
    await menu.clickMenuItemExact('Unbookmark Node')
    await expect(tab.getNodes('KSampler (Advanced)')).toHaveCount(1)
  })

  test('Search clear restores folder view', async ({ comfyPage }) => {
    const tab = comfyPage.menu.nodeLibraryTabV2

    await expect(tab.getFolder('model')).toBeVisible()

    await tab.searchInput.fill('KSampler (Advanced)')
    await expect(tab.getNode('KSampler (Advanced)')).toBeVisible()

    await tab.searchInput.clear()
    await tab.searchInput.press('Enter')

    await expect(tab.getFolder('model')).toBeVisible()
  })

  test('Sort dropdown shows sorting options', async ({ comfyPage }) => {
    const tab = comfyPage.menu.nodeLibraryTabV2

    await tab.sortButton.click()

    // Reka UI DropdownMenuRadioItem renders with role="menuitemradio"
    const options = comfyPage.page.getByRole('menuitemradio')
    await expect(options.first()).toBeVisible()
    await expect.poll(() => options.count()).toBeGreaterThanOrEqual(2)
  })

  test('Blueprint previews include description', async ({ comfyPage }) => {
    const tab = comfyPage.menu.nodeLibraryTabV2
    await tab.allTab.click()

    await tab.expandFolder('Comfy Blueprints')
    await tab.getNode('test blueprint').hover()
    await expect(tab.nodePreview, 'Preview displays on hover').toBeVisible()
    await expect(tab.nodePreview).toContainText('Inverts the image')
  })

  test('Click-to-place from sidebar selects the newly added node', async ({
    comfyPage
  }) => {
    const tab = comfyPage.menu.nodeLibraryTabV2
    await comfyPage.nodeOps.clearGraph()
    await tab.expandFolder('model')
    await tab.expandFolder('sampling')

    const canvasBox = (await comfyPage.canvas.boundingBox())!
    const target = {
      x: canvasBox.width / 2,
      y: canvasBox.height / 2
    }

    await tab.getNode('KSampler (Advanced)').click()
    await comfyPage.canvas.click({ position: target })

    await comfyPage.expectNodeCount(1)
    await expect
      .poll(() => comfyPage.nodeOps.getSelectedGraphNodesCount())
      .toBe(1)
  })

  test.describe('Bookmark button scrollbar overlap', () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.settings.setSetting('Comfy.NodeLibrary.Bookmarks.V2', [])
    })

    test('Bookmark button is not clipped by the scroll container', async ({
      comfyPage
    }) => {
      const tab = comfyPage.menu.nodeLibraryTabV2

      await tab.searchInput.fill('e')
      await tab.searchInput.press('Enter')
      const entry = tab.sidebarContent
        .getByRole('treeitem')
        .filter({
          has: comfyPage.page.getByRole('button', { name: 'Bookmark' })
        })
        .first()
      await expect(entry).toBeVisible()
      await entry.hover()

      const bookmarkButton = entry.getByRole('button', { name: 'Bookmark' })
      await expect(bookmarkButton).toBeVisible()

      const scrollContainer = entry.locator(
        'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " scrollbar-gutter-stable ")]'
      )
      await expect
        .poll(() =>
          scrollContainer.evaluate(
            (element) => element.scrollHeight > element.clientHeight
          )
        )
        .toBe(true)

      await expect
        .poll(async () => {
          const buttonBox = await bookmarkButton.boundingBox()
          const containerRect = await scrollContainer.evaluate((element) => ({
            left: element.getBoundingClientRect().left,
            clientWidth: element.clientWidth
          }))
          if (!buttonBox) return false
          const contentRight = containerRect.left + containerRect.clientWidth
          return buttonBox.x + buttonBox.width <= contentRight
        })
        .toBe(true)
    })

    test('Bookmark button click toggles bookmark state', async ({
      comfyPage
    }) => {
      const tab = comfyPage.menu.nodeLibraryTabV2

      await tab.searchInput.fill('KSampler')
      const node = tab.getNode('KSampler (Advanced)')
      await expect(node).toBeVisible()

      await node.hover()
      const bookmarkButton = node.getByRole('button', { name: 'Bookmark' })
      await bookmarkButton.click()

      await expect
        .poll(() =>
          comfyPage.settings.getPersistedSetting<string[]>(
            'Comfy.NodeLibrary.Bookmarks.V2'
          )
        )
        .toContain('KSamplerAdvanced')
    })

    test('Bookmark button is clickable after search populates many results', async ({
      comfyPage
    }) => {
      const tab = comfyPage.menu.nodeLibraryTabV2

      await tab.searchInput.fill('e')
      await tab.searchInput.press('Enter')

      const firstResult = tab.sidebarContent
        .getByRole('treeitem')
        .filter({
          has: comfyPage.page.getByRole('button', { name: 'Bookmark' })
        })
        .first()
      await expect(firstResult).toBeVisible()

      await firstResult.hover()
      const bookmarkButton = firstResult.getByRole('button', {
        name: 'Bookmark'
      })
      await bookmarkButton.click()

      await expect
        .poll(() =>
          comfyPage.settings
            .getPersistedSetting<string[]>('Comfy.NodeLibrary.Bookmarks.V2')
            .then((bookmarks) => bookmarks?.length ?? 0)
        )
        .toBeGreaterThan(0)
    })
  })
})
