import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { expect } from '@playwright/test'

test.describe('dialogs on mobile', { tag: ['@mobile'] }, () => {
  test('settings dialog fills the viewport without modal gutters', async ({
    comfyPage,
  }) => {
    const viewport = comfyPage.page.viewportSize()
    expect(viewport, 'Viewport size is not set').not.toBeNull()
    const dialog = comfyPage.settingDialog
    await dialog.open()
    await expect(dialog.root).toBeVisible()

    await expect(async () => {
      const box = await dialog.root.boundingBox()
      expect(box, 'Settings dialog has no bounding box').not.toBeNull()
      expect(Math.abs(box!.x)).toBeLessThanOrEqual(1)
      expect(Math.abs(box!.y)).toBeLessThanOrEqual(1)
      expect(Math.abs(box!.width - viewport!.width)).toBeLessThanOrEqual(1)
      expect(Math.abs(box!.height - viewport!.height)).toBeLessThanOrEqual(1)
    }).toPass({ timeout: 5_000 })

    await dialog.close()
    await expect(dialog.root).toBeHidden()
  })
})
