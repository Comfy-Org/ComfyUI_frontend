import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { expect } from '@playwright/test'

for (const location of ['left', 'right'] as const) {
  test.describe(
    `mobile menu sheet on the ${location} sidebar`,
    { tag: ['@mobile'] },
    () => {
      test.use({
        initialSettings: { 'Comfy.Sidebar.Location': location },
      })

      test('fills the space beside the rail without covering it', async ({
        comfyPage,
      }) => {
        const viewport = comfyPage.page.viewportSize()
        expect(viewport, 'Viewport size is not set').not.toBeNull()
        const rail = comfyPage.menu.sideToolbar
        await expect(rail).toBeVisible()

        await comfyPage.page
          .locator('[data-testid="comfy-menu-button"]:visible')
          .click()
        const sheet = comfyPage.page.locator('[data-menu-mobile-sheet-panel]')
        await expect(sheet).toBeVisible()

        await expect(async () => {
          const [railBox, sheetBox] = await Promise.all([
            rail.boundingBox(),
            sheet.boundingBox(),
          ])
          expect(railBox, 'Rail has no bounding box').not.toBeNull()
          expect(sheetBox, 'Menu sheet has no bounding box').not.toBeNull()
          const expectedLeft =
            location === 'left' ? railBox!.x + railBox!.width : 0
          const expectedWidth =
            location === 'left' ? viewport!.width - expectedLeft : railBox!.x
          expect(Math.abs(sheetBox!.x - expectedLeft)).toBeLessThanOrEqual(1)
          expect(Math.abs(sheetBox!.width - expectedWidth)).toBeLessThanOrEqual(
            1,
          )
          expect(Math.abs(sheetBox!.y)).toBeLessThanOrEqual(1)
          expect(
            Math.abs(sheetBox!.height - viewport!.height),
          ).toBeLessThanOrEqual(1)
        }).toPass({ timeout: 5_000 })

        await comfyPage.page.getByRole('menuitem', { name: 'Close' }).click()
        await expect(sheet).toBeHidden()
      })
    },
  )
}
