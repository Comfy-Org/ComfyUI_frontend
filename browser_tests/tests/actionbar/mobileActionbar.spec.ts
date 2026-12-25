import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { expect } from '@playwright/test'

const COMPACT_VIEWPORT_WIDTH = 360

test.describe('Actionbar on mobile', { tag: ['@mobile'] }, () => {
  test('keeps every control inside a narrow portrait viewport', async ({
    comfyPage,
  }) => {
    await comfyPage.page.setViewportSize({
      width: COMPACT_VIEWPORT_WIDTH,
      height: 800,
    })
    const card = comfyPage.page.getByTestId('action-bar-card')
    await expect(card).toBeVisible()
    await expect(comfyPage.page.getByTestId('queue-button')).toBeVisible()
    await expect(
      comfyPage.page.getByTestId('queue-overlay-toggle'),
    ).toBeVisible()
    await expect(
      comfyPage.page.getByRole('button', { name: 'Toggle properties panel' }),
    ).toBeVisible()

    const cardBox = await card.boundingBox()
    expect(cardBox, 'Action bar has no bounding box').not.toBeNull()
    expect(cardBox!.x).toBeGreaterThanOrEqual(0)
    expect(cardBox!.x + cardBox!.width).toBeLessThanOrEqual(
      COMPACT_VIEWPORT_WIDTH + 1,
    )

    const controlBoxes = await comfyPage.page
      .locator(
        '[data-testid="action-bar-card"] button:visible, [data-testid="action-bar-card"] input:visible',
      )
      .evaluateAll((elements) =>
        elements.map((element) => {
          const rect = element.getBoundingClientRect()
          return { left: rect.left, right: rect.right }
        }),
      )
    expect(controlBoxes.length).toBeGreaterThan(0)
    expect(
      Math.min(...controlBoxes.map((box) => box.left)),
    ).toBeGreaterThanOrEqual(-0.5)
    expect(
      Math.max(...controlBoxes.map((box) => box.right)),
    ).toBeLessThanOrEqual(COMPACT_VIEWPORT_WIDTH + 0.5)
  })
})
