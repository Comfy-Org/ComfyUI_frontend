import { pagedAssetsFixture as test } from '@e2e/fixtures/pagedAssetsFixture'
import { expect } from '@playwright/test'

test.beforeEach(async ({ comfyPage }) => {
  await comfyPage.featureFlags.setServerFlagsPersistent({
    assets: true,
    asset_management: true,
  })
})

for (const { distribution, tag } of [
  { distribution: 'local', tag: '@oss' },
  { distribution: 'Cloud', tag: '@cloud' },
]) {
  test.describe(
    `Assets sidebar - view settings on ${distribution}`,
    { tag },
    () => {
      test('Keeps the chosen size and layout in the narrowest panel', async ({
        comfyPage,
        comfyMouse,
      }) => {
        const tab = comfyPage.menu.assetsTab
        await tab.open()
        await tab.resize(comfyMouse, -400)

        await tab.openSettingsMenu()
        await tab.expectColumnsPerCardSize({ large: 1, medium: 2, small: 3 })
        await tab.closeSettingsMenu()

        const card = tab.assetCards.first()
        await card.hover()
        await expect(
          card.getByRole('button', { name: 'More options' }),
        ).toBeVisible()
        await expect.poll(() => tab.cardButtonsOverlap(card)).toBe(false)

        await tab.close()
        await tab.open()
        await expect.poll(() => tab.gridColumnCount()).toBe(3)

        await tab.openSettingsMenu()
        await tab.listLayoutOption.click()
        await expect(tab.listViewItems.first()).toBeVisible()
        await expect(tab.increaseCardSizeButton).toBeDisabled()

        await tab.gridLayoutOption.click()
        await expect.poll(() => tab.gridColumnCount()).toBe(3)
      })
    },
  )
}

test.describe(
  'Assets sidebar - view settings on a phone',
  { tag: '@mobile' },
  () => {
    test('Each card size changes the number of columns', async ({
      comfyPage,
    }) => {
      const tab = comfyPage.menu.assetsTab
      await tab.open()

      await tab.openSettingsMenu()
      await tab.expectColumnsPerCardSize({ large: 1, medium: 2, small: 3 })
    })
  },
)
