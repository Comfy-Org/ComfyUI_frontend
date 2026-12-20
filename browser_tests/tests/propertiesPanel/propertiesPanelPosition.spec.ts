import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'

test.describe('Properties panel position', () => {
  test.use({ initialSettings: { 'Comfy.NodeLibrary.NewDesign': false } })

  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.menu.nodeLibraryTab.open()
    await comfyPage.actionbar.propertiesButton.click()
  })

  test('positions on the right when sidebar is on the left', async ({
    comfyPage,
  }) => {
    await comfyPage.settings.setSetting('Comfy.Sidebar.Location', 'left')

    const propertiesPanel = comfyPage.page.getByTestId(
      TestIds.propertiesPanel.root,
    )
    const sidebar = comfyPage.page.locator('.side-bar-panel').first()

    await expect(propertiesPanel).toBeVisible()
    await expect(sidebar).toBeVisible()

    await expect
      .poll(async () => {
        const propsBoundingBox = await propertiesPanel.boundingBox()
        const sidebarBoundingBox = await sidebar.boundingBox()

        if (!propsBoundingBox || !sidebarBoundingBox) return false

        return (
          propsBoundingBox.x > sidebarBoundingBox.x + sidebarBoundingBox.width
        )
      })
      .toBe(true)
  })

  test('positions on the left when sidebar is on the right', async ({
    comfyPage,
  }) => {
    await comfyPage.settings.setSetting('Comfy.Sidebar.Location', 'right')

    const propertiesPanel = comfyPage.page.getByTestId(
      TestIds.propertiesPanel.root,
    )
    const sidebar = comfyPage.page.locator('.side-bar-panel').first()

    await expect(propertiesPanel).toBeVisible()
    await expect(sidebar).toBeVisible()

    await expect
      .poll(async () => {
        const propsBoundingBox = await propertiesPanel.boundingBox()
        const sidebarBoundingBox = await sidebar.boundingBox()

        if (!propsBoundingBox || !sidebarBoundingBox) return false

        return (
          propsBoundingBox.x + propsBoundingBox.width < sidebarBoundingBox.x
        )
      })
      .toBe(true)
  })

  test('close button icon updates based on sidebar location', async ({
    comfyPage,
  }) => {
    const propertiesPanel = comfyPage.page.getByTestId(
      TestIds.propertiesPanel.root,
    )

    await comfyPage.settings.setSetting('Comfy.Sidebar.Location', 'left')

    await expect(propertiesPanel).toBeVisible()
    const closeButtonLeft = propertiesPanel
      .locator('button[aria-pressed]')
      .locator('i')
    await expect(closeButtonLeft).toBeVisible()
    await expect(closeButtonLeft).toHaveClass(/lucide--panel-right/)

    await comfyPage.settings.setSetting('Comfy.Sidebar.Location', 'right')

    const closeButtonRight = propertiesPanel
      .locator('button[aria-pressed]')
      .locator('i')
    await expect(closeButtonRight).toBeVisible()
    await expect(closeButtonRight).toHaveClass(/lucide--panel-left/)
  })
})
