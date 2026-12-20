import { expect } from '@playwright/test'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'
const SHARE_AUTH_STORAGE_KEY = 'Comfy.PreservedQuery.share_auth'
const SETTINGS_STORAGE_KEY = 'Comfy.PreservedQuery.settings'

test.describe('Cloud distribution UI', { tag: '@cloud' }, () => {
  test('cloud build redirects unauthenticated users to login', async ({
    page,
  }) => {
    await page.goto(APP_URL)
    await expect(
      page,
      '/cloud/login exists only in the cloud distribution; OSS tree-shakes it',
    ).toHaveURL(/\/cloud\/login/, { timeout: 10_000 })
  })

  test('preserves share auth attribution before redirecting logged-out users', async ({
    page,
  }) => {
    await page.goto(new URL('/?share=abc', APP_URL).toString())

    await expect(page).toHaveURL(/\/cloud\/login/, { timeout: 10_000 })
    await expect
      .poll(() =>
        page.evaluate(
          (key) => sessionStorage.getItem(key),
          SHARE_AUTH_STORAGE_KEY,
        ),
      )
      .toBe(JSON.stringify({ share: 'abc' }))
  })

  test('preserves the settings deep link before redirecting logged-out users', async ({
    page,
  }) => {
    await page.goto(new URL('/?settings=plan-credits', APP_URL).toString())

    await expect(page).toHaveURL(/\/cloud\/login/, { timeout: 10_000 })
    await expect
      .poll(() =>
        page.evaluate(
          (key) => sessionStorage.getItem(key),
          SETTINGS_STORAGE_KEY,
        ),
      )
      .toBe(JSON.stringify({ settings: 'plan-credits' }))
  })

  test('cloud login page renders sign-in options', async ({ page }) => {
    await page.goto(APP_URL)
    await expect(page).toHaveURL(/\/cloud\/login/, { timeout: 10_000 })
    await expect(page.getByRole('button', { name: /google/i })).toBeVisible()
  })

  test('unknown paths redirect to cloud login instead of hanging on splash screen', async ({
    page,
  }) => {
    await page.goto(APP_URL)
    await expect(page).toHaveURL(/\/cloud\/login/, { timeout: 10_000 })

    await page.evaluate(() => {
      window.history.pushState(null, '', '/woiadawd')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expect(
      page,
      'the catch-all route redirects to /, then the auth guard sends the user to /cloud/login',
    ).toHaveURL(/\/cloud\/login/, { timeout: 10_000 })
  })
})
