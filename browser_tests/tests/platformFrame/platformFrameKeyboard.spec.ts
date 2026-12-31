import { PLATFORM_KEYBOARD_PAGE } from '@e2e/fixtures/data/platformFrameKeyboardPage'
import { platformFrameTest as test } from '@e2e/fixtures/platformFrameFixture'
import { expect } from '@playwright/test'

test.describe('Platform frame from the keyboard', { tag: '@cloud' }, () => {
  test.describe.configure({ timeout: 120_000 })

  test.beforeEach(async ({ platformFrame }) => {
    await platformFrame.servePage(PLATFORM_KEYBOARD_PAGE)
    await platformFrame.openBuildWizard()
  })

  test('Shift+Tab and Tab wrap between the first and last controls through Close', async ({
    page,
    platformFrame,
  }) => {
    const close = platformFrame.closeButton
    const first = platformFrame.framedButton('How builds work')
    const last = platformFrame.framedButton('Choose models')
    await first.focus()

    await page.keyboard.press('Shift+Tab')
    await expect(close).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(last).toBeFocused()

    await page.keyboard.press('Tab')
    await expect(close).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(first).toBeFocused()
  })

  test('Option+Tab from Close moves to the stop before the frame', async ({
    page,
    platformFrame,
  }) => {
    const close = platformFrame.closeButton
    await close.focus()

    await page.keyboard.press('Alt+Tab')

    await expect(platformFrame.frameStart).toBeFocused()
  })

  test('Escape inside the frame closes it', async ({ page, platformFrame }) => {
    const last = platformFrame.framedButton('Choose models')
    await last.focus()

    await page.keyboard.press('Escape')

    await expect(platformFrame.host).toBeHidden()
  })
})
