import type { Page } from '@playwright/test'

const USER_STYLESHEET_PATHS = new Set(['/user.css', '/api/userdata/user.css'])

/**
 * Loads the legacy `user.css` stylesheet links as the test's own user.
 *
 * The localhost/desktop `index.html` links `user.css` and
 * `api/userdata/user.css` as plain `<link rel="stylesheet">` tags. A link tag
 * cannot send the `Comfy-User` header, so on the `--multi-user` backend every
 * browser test runs against, the request resolves to a user named `default`
 * that the test backend never registered. The ComfyUI the E2E CI container
 * pins (v0.42.1) answers that with `500 KeyError: Unknown user: default`, and
 * answers the root `/user.css` with a static 404. ComfyUI #17928 (v0.47.0)
 * serves an empty stylesheet for both; until the container carries it, any
 * test that reloads the page and asserts a silent console sees those two
 * failures regardless of what it exercised.
 *
 * This supplies the identity the link cannot, and nothing else: both links are
 * answered by the real per-user `api/userdata/user.css` endpoint for `userId`.
 * Write the user's `user.css` before reloading so the endpoint has a file to
 * serve. A non-OK answer is passed through unchanged, so a broken userdata
 * endpoint still fails a console assertion.
 */
export async function loadUserStylesheetsAsUser(
  page: Page,
  baseUrl: string,
  userId: string
): Promise<void> {
  await page.route(
    (url) => USER_STYLESHEET_PATHS.has(url.pathname),
    async (route) => {
      const response = await route.fetch({
        url: `${baseUrl}/api/userdata/user.css`,
        headers: { ...route.request().headers(), 'comfy-user': userId }
      })
      await route.fulfill({ response })
    }
  )
}
