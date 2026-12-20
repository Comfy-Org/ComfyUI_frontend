import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

test.describe('i18n locale fallback with an unsupported navigator.language and Comfy.Locale unset', () => {
  test.use({
    initialSettings: {
      'Comfy.Sidebar.Size': 'normal',
    },
  })

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'language', {
        value: 'de-DE',
        configurable: true,
      })
      Object.defineProperty(navigator, 'languages', {
        value: ['de-DE', 'de'],
        configurable: true,
      })
    })
  })

  test('sidebar labels render translated strings, not raw i18n keys', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    await page.setViewportSize({ width: 1920, height: 1080 })

    const labelTexts = await page
      .getByTestId('side-toolbar')
      .locator('.side-bar-button-label')
      .allTextContents()

    expect(
      labelTexts.length,
      'labels render only at the normal sidebar size, which small viewports do not default to',
    ).toBeGreaterThan(0)
    for (const text of labelTexts) {
      expect(text).not.toContain('sideToolbar.labels')
    }
  })
})
