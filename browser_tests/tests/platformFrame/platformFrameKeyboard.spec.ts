import { expect } from '@playwright/test'

import { platformFrameTest as test } from '@e2e/fixtures/platformFrameFixture'

const FRAMED_PAGE = `<!doctype html>
<button>How builds work</button>
<h1 tabindex="-1">Custom nodes</h1>
<button>Choose models</button>
<script>
  addEventListener('focus', () => requestAnimationFrame(() => {
    if (document.activeElement === document.body)
      document.querySelector('h1').focus()
  }))
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape') parent.postMessage({ type: 'escape' }, '*')
  })
</script>`

test.describe('Platform frame from the keyboard', { tag: '@cloud' }, () => {
  test.describe.configure({ timeout: 120_000 })

  test.beforeEach(async ({ platformFrame }) => {
    await platformFrame.servePage(FRAMED_PAGE)
    await platformFrame.openBuildWizard()
  })

  test('Shift+Tab and Tab wrap between the first and last controls through Close', async ({
    page
  }) => {
    const host = page.getByTestId('platform-frame-host')
    const close = host.getByRole('button', { name: 'Close' })
    const framed = page.getByTestId('platform-frame').contentFrame()
    const first = framed.getByRole('button', { name: 'How builds work' })
    const last = framed.getByRole('button', { name: 'Choose models' })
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

  test('Escape inside the frame closes it', async ({ page }) => {
    await page
      .getByTestId('platform-frame')
      .contentFrame()
      .getByRole('button', { name: 'Choose models' })
      .focus()

    await page.keyboard.press('Escape')

    await expect(page.getByTestId('platform-frame-host')).toBeHidden()
  })
})
