import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { extensionTest as test } from '@e2e/fixtures/extensionFixture'
import type { DataOnlyExtension } from '@e2e/fixtures/helpers/ExtensionHelper'
import type { Page } from '@playwright/test'

const STYLESHEET_PATH = '/e2e-provided-theme.css'

const chalkboardExtension: DataOnlyExtension = {
  name: 'E2E.ProvidedTheme',
  themes: [
    {
      preset: {
        id: 'e2e-chalkboard',
        name: 'E2E Chalkboard',
        stylesheet: 'e2e-chalkboard',
        colors: { node_slot: {}, litegraph_base: {}, comfy_base: {} },
      },
      stylesheetUrl: STYLESHEET_PATH,
    },
  ],
}

async function serveThemeStylesheet(page: Page) {
  await page.route(`**${STYLESHEET_PATH}`, (route) =>
    route.fulfill({
      contentType: 'text/css',
      body: ':root { --e2e-provided-theme: chalk; }',
    }),
  )
}

function readStylesheetMarker(page: Page) {
  return page.evaluate(() =>
    getComputedStyle(document.documentElement)
      .getPropertyValue('--e2e-provided-theme')
      .trim(),
  )
}

test.describe('Extension-provided themes', { tag: '@settings' }, () => {
  test('applies the theme and its stylesheet without saving it as a custom palette', async ({
    comfyPage,
    extensions,
    page,
  }) => {
    await serveThemeStylesheet(page)
    await extensions.register(chalkboardExtension)

    await test.step('Select the provided theme', async () => {
      await comfyPage.settings.setSetting(
        'Comfy.ColorPalette',
        'e2e-chalkboard',
      )
      await expect(page.locator('html')).toHaveAttribute(
        'data-theme',
        'e2e-chalkboard',
      )
      await expect.poll(() => readStylesheetMarker(page)).toBe('chalk')
      expect(
        await comfyPage.settings.getSetting('Comfy.CustomColorPalettes'),
      ).not.toHaveProperty('e2e-chalkboard')
    })

    await test.step('Switch back to Dark', async () => {
      await comfyPage.settings.setSetting('Comfy.ColorPalette', 'dark')
      await expect(page.locator('html')).not.toHaveAttribute(
        'data-theme',
        'e2e-chalkboard',
      )
      await expect.poll(() => readStylesheetMarker(page)).toBe('')
    })
  })

  test.describe('Stored selection of a late extension', () => {
    test.use({ initialSettings: { 'Comfy.ColorPalette': 'e2e-chalkboard' } })

    test('keeps the selection and applies it once the extension registers', async ({
      comfyPage,
      extensions,
      page,
    }) => {
      await serveThemeStylesheet(page)

      await test.step('Boot renders the default without an error', async () => {
        await expect(page.locator('html')).not.toHaveAttribute(
          'data-theme',
          'e2e-chalkboard',
        )
        await expect(comfyPage.toast.toastErrors).toHaveCount(0)
        expect(
          await comfyPage.settings.getPersistedSetting('Comfy.ColorPalette'),
        ).toBe('e2e-chalkboard')
      })

      await test.step('Registering the extension applies the stored theme', async () => {
        await extensions.register(chalkboardExtension)
        await expect(page.locator('html')).toHaveAttribute(
          'data-theme',
          'e2e-chalkboard',
        )
        await expect.poll(() => readStylesheetMarker(page)).toBe('chalk')
      })
    })
  })
})
