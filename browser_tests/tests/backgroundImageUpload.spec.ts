import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { Tooltip } from '@e2e/fixtures/components/Tooltip'
import { assetPath } from '@e2e/fixtures/utils/paths'

test.use({
  initialSettings: {
    'Comfy.UseNewMenu': 'Disabled',
  },
})

test.beforeEach(async ({ page }) => {
  await page.route('https://example.com/*.png', (route) =>
    route.fulfill({ path: assetPath('image32x32.webp') }),
  )
})

test.describe('Background Image Upload', () => {
  test('should show background image upload component in settings', async ({
    comfyPage,
  }) => {
    await comfyPage.page.keyboard.press('Control+,')

    const appearanceOption = comfyPage.page.locator('text=Appearance')
    await appearanceOption.click()

    const backgroundImageSetting = comfyPage.page.locator(
      '#Comfy\\.Canvas\\.BackgroundImage',
    )
    await expect(backgroundImageSetting).toBeVisible()

    const urlInput = backgroundImageSetting.getByRole('textbox')
    await expect(urlInput).toBeVisible()
    await expect(urlInput).toHaveAttribute('placeholder')

    const uploadButton = backgroundImageSetting.getByRole('button', {
      name: /upload/i,
    })
    await expect(uploadButton).toBeVisible()

    const clearButton = backgroundImageSetting.getByRole('button', {
      name: /clear/i,
    })
    await expect(clearButton).toBeVisible()
    await expect(clearButton).toBeDisabled()
  })

  test('should upload image file and set as background', async ({
    comfyPage,
  }) => {
    await comfyPage.page.keyboard.press('Control+,')

    const appearanceOption = comfyPage.page.locator('text=Appearance')
    await appearanceOption.click()

    const backgroundImageSetting = comfyPage.page.locator(
      '#Comfy\\.Canvas\\.BackgroundImage',
    )
    const uploadButton = backgroundImageSetting.getByRole('button', {
      name: /upload/i,
    })

    const fileChooserPromise = comfyPage.page.waitForEvent('filechooser')
    await uploadButton.click()
    const fileChooser = await fileChooserPromise

    await fileChooser.setFiles(comfyPage.assetPath('image32x32.webp'))

    const urlInput = backgroundImageSetting.getByRole('textbox')
    await expect(urlInput).toHaveValue(/^\/api\/view\?.*subfolder=backgrounds/)

    const clearButton = backgroundImageSetting.getByRole('button', {
      name: /clear/i,
    })
    await expect(clearButton).toBeEnabled()

    const settingValue = await comfyPage.settings.getSetting(
      'Comfy.Canvas.BackgroundImage',
    )
    expect(settingValue).toMatch(/^\/api\/view\?.*subfolder=backgrounds/)
  })

  test('should accept URL input for background image', async ({
    comfyPage,
  }) => {
    const testImageUrl = 'https://example.com/test-image.png'

    await comfyPage.page.keyboard.press('Control+,')

    const appearanceOption = comfyPage.page.locator('text=Appearance')
    await appearanceOption.click()

    const backgroundImageSetting = comfyPage.page.locator(
      '#Comfy\\.Canvas\\.BackgroundImage',
    )
    const urlInput = backgroundImageSetting.getByRole('textbox')
    await urlInput.fill(testImageUrl)

    await urlInput.blur()

    const clearButton = backgroundImageSetting.getByRole('button', {
      name: /clear/i,
    })
    await expect(clearButton).toBeEnabled()

    const settingValue = await comfyPage.settings.getSetting(
      'Comfy.Canvas.BackgroundImage',
    )
    expect(settingValue).toBe(testImageUrl)
  })

  test('should clear background image when clear button is clicked', async ({
    comfyPage,
  }) => {
    const testImageUrl = 'https://example.com/test-image.png'

    await comfyPage.settings.setSetting(
      'Comfy.Canvas.BackgroundImage',
      testImageUrl,
    )

    await comfyPage.page.keyboard.press('Control+,')

    const appearanceOption = comfyPage.page.locator('text=Appearance')
    await appearanceOption.click()

    const backgroundImageSetting = comfyPage.page.locator(
      '#Comfy\\.Canvas\\.BackgroundImage',
    )
    const urlInput = backgroundImageSetting.getByRole('textbox')
    await expect(urlInput).toHaveValue(testImageUrl)

    const clearButton = backgroundImageSetting.getByRole('button', {
      name: /clear/i,
    })
    await expect(clearButton).toBeEnabled()

    await clearButton.click()

    await expect(urlInput).toHaveValue('')

    await expect(clearButton).toBeDisabled()

    const settingValue = await comfyPage.settings.getSetting(
      'Comfy.Canvas.BackgroundImage',
    )
    expect(settingValue).toBe('')
  })

  test('should show tooltip on upload and clear buttons', async ({
    comfyPage,
  }) => {
    await comfyPage.page.keyboard.press('Control+,')

    const appearanceOption = comfyPage.page.locator('text=Appearance')
    await appearanceOption.click()

    const backgroundImageSetting = comfyPage.page.locator(
      '#Comfy\\.Canvas\\.BackgroundImage',
    )
    const uploadButton = backgroundImageSetting.getByRole('button', {
      name: /upload/i,
    })
    await uploadButton.hover()

    const tooltips = new Tooltip(comfyPage.page)
    const uploadTooltip = tooltips.named('Upload')
    await expect(uploadTooltip).toBeVisible()

    await comfyPage.page.locator('body').hover()
    await expect(uploadTooltip).toBeHidden()

    const urlInput = backgroundImageSetting.getByRole('textbox')
    await urlInput.fill('https://example.com/test.png')
    await urlInput.blur()

    const clearButton = backgroundImageSetting.getByRole('button', {
      name: /clear/i,
    })
    await clearButton.hover()

    await expect(tooltips.named('Clear')).toBeVisible()
  })

  test('should maintain reactive updates between URL input and clear button state', async ({
    comfyPage,
  }) => {
    await comfyPage.page.keyboard.press('Control+,')

    const appearanceOption = comfyPage.page.locator('text=Appearance')
    await appearanceOption.click()

    const backgroundImageSetting = comfyPage.page.locator(
      '#Comfy\\.Canvas\\.BackgroundImage',
    )
    const urlInput = backgroundImageSetting.getByRole('textbox')
    const clearButton = backgroundImageSetting.getByRole('button', {
      name: /clear/i,
    })

    await expect(clearButton).toBeDisabled()

    await urlInput.fill('test')
    await expect(clearButton).toBeEnabled()

    await urlInput.fill('')
    await expect(clearButton).toBeDisabled()

    await urlInput.fill('https://example.com/image.png')
    await expect(clearButton).toBeEnabled()

    await clearButton.click()
    await expect(urlInput).toHaveValue('')
    await expect(clearButton).toBeDisabled()
  })
})
