import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import {
  MISSING_PACK_WORKFLOW,
  bootCloudWithoutBuilds
} from '@e2e/fixtures/utils/customBuildOfferCloud'

test.describe(
  'Custom Build offer from the keyboard',
  { tag: ['@cloud', '@ui'] },
  () => {
    test('focus moves into the offer, stays there, and lands on the toast offer when it closes', async ({
      page
    }) => {
      test.slow()
      await bootCloudWithoutBuilds(page)
      await page.locator('#graph-canvas').focus()

      const dialog = page.getByRole('dialog')
      const title = dialog.getByRole('heading', {
        name: 'Create a Custom Build to run this workflow'
      })
      const toastOffer = page.getByTestId('error-overlay-custom-build')

      await test.step('The offer opens with focus on its title', async () => {
        await page
          .locator('#comfy-file-input')
          .setInputFiles(MISSING_PACK_WORKFLOW)
        await expect(title).toBeFocused({ timeout: 15_000 })
      })

      await test.step('Tab walks the offer and wraps back inside it', async () => {
        const docsLink = dialog.getByRole('link', { name: 'Read the docs' })
        await page.keyboard.press('Tab')
        await expect(docsLink).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(
          dialog.getByRole('link', { name: 'Create a Custom Build' })
        ).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(
          dialog.getByRole('button', { name: 'Close' })
        ).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(docsLink).toBeFocused()
      })

      await test.step('Escape hands focus to the toast offer', async () => {
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
        await expect(toastOffer).toBeFocused()
      })

      await test.step('The toast offer reopens it and gets focus back', async () => {
        await page.keyboard.press('Enter')
        await expect(title).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(toastOffer).toBeFocused()
      })
    })
  }
)
