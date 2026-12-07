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
    test('focus moves into the offer, stays there, lands on the toast offer when it closes, and the toast offer opens the frame', async ({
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

      await test.step('Tab from the title stays inside the offer', async () => {
        await page.keyboard.press('Tab')
        await expect(dialog.locator(':focus')).toHaveCount(1)
      })

      await test.step('Tab past the last control wraps back inside the offer', async () => {
        const close = dialog.getByRole('button', { name: 'Close' })
        await dialog
          .getByRole('link', { name: 'Create a Custom Build' })
          .focus()
        await page.keyboard.press('Tab')
        await expect(close).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(close).not.toBeFocused()
        await expect(dialog.locator(':focus')).toHaveCount(1)
      })

      await test.step('Escape hands focus to the toast offer', async () => {
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
        await expect(toastOffer).toBeFocused()
      })

      await test.step('The toast offer opens the Custom Build frame, not the offer again', async () => {
        await page.keyboard.press('Enter')
        await expect(page.getByTestId('platform-frame')).toBeVisible()
        await expect(title).toBeHidden()
      })
    })
  }
)
