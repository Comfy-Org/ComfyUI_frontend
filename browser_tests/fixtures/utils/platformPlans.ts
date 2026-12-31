import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

export const PLATFORM_PLANS_PATH = '/profile/billing/plans'

/** Serves the platform Plans page locally, runs `open`, and returns the tab it opened. */
export async function expectPlatformPlansOpened(
  page: Page,
  open: () => Promise<void>,
): Promise<Page> {
  await page
    .context()
    .route(`**${PLATFORM_PLANS_PATH}**`, (route) =>
      route.fulfill({ contentType: 'text/html', body: 'Plans' }),
    )
  const opened = page.context().waitForEvent('page')
  await open()
  const plans = await opened
  await expect
    .poll(() => new URL(plans.url()).pathname)
    .toBe(PLATFORM_PLANS_PATH)
  expect(new URL(plans.url()).origin, 'opens on the platform host').not.toBe(
    new URL(page.url()).origin,
  )
  await expect(
    page.locator('[data-dialog-key="subscription-required"]'),
  ).toHaveCount(0)
  return plans
}

/** Expects the dialog linking to the platform Plans page, with the in-app pricing dialog closed behind it. */
export async function expectPlansLinkDialog(
  page: Page,
  title: "Plans page didn't open" | "Your checkout didn't finish",
): Promise<void> {
  const dialog = page.getByTestId('platform-plans-link-dialog')
  await expect(dialog.getByText(title)).toBeVisible({ timeout: 45_000 })
  await expect(
    dialog.getByRole('link', { name: 'Open Plans page' }),
  ).toHaveAttribute('href', new RegExp(PLATFORM_PLANS_PATH))
  await expect(page.getByRole('dialog')).toHaveCount(1)
}

/** Turns the new billing UX off and blocks only the Plans tab, so the app opens the in-app pricing table; a `window.open` stub installed later still handles every other URL. */
export async function keepPricingTableInApp(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const fetchFeatures = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const response = await fetchFeatures(input, init)
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        location.href,
      )
      if (!url.pathname.endsWith('/api/features') || !response.ok) {
        return response
      }
      const features: Record<string, unknown> = await response.json()
      return new Response(
        JSON.stringify({ ...features, billing_new_ux_enabled: false }),
        { status: response.status, headers: response.headers },
      )
    }
  })
  await page.addInitScript((plansPath) => {
    let open = window.open.bind(window)
    const openUnlessPlans: typeof window.open = (url, target, features) =>
      url !== undefined && new URL(url, location.href).pathname === plansPath
        ? null
        : open(url, target, features)
    Object.defineProperty(window, 'open', {
      configurable: true,
      get: () => openUnlessPlans,
      set: (replacement: typeof window.open) => {
        open = replacement
      },
    })
  }, PLATFORM_PLANS_PATH)
}
