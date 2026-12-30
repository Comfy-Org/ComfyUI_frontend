import type { Locator } from '@playwright/test'

import { installFakeStripe } from './fixtures/stripe'
import { entryPath, expect, test } from './fixtures/test'

async function top(locator: Locator): Promise<number> {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Expected the element to be laid out')
  return box.y
}

for (const { width, automaticTax } of [
  { width: 320, automaticTax: true },
  { width: 390, automaticTax: false },
  { width: 629, automaticTax: true },
  { width: 1279, automaticTax: false },
]) {
  test(`embedded new-card checkout fits a ${width}px window with tax ${automaticTax ? 'on' : 'off'}`, async ({
    page,
    context,
    cloud,
    signIn,
  }) => {
    await installFakeStripe(context)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width, height: 600 })
    cloud.scenario.checkoutUi = 'embedded'
    cloud.scenario.paymentMethods = []
    cloud.scenario.preview.automatic_tax = automaticTax
    cloud.scenario.preview.payment_method_configuration_id = 'pmc_e2e'
    await signIn(entryPath('checkout', { plan: 'pro_monthly' }))

    const main = page.getByRole('main')
    const total = main.getByText('Total due today', { exact: true })
    const close = main.getByRole('button', { name: 'Close', exact: true })
    await expect(total).toBeVisible()
    await expect(
      main.getByRole('group', { name: 'Payment method' }),
    ).toBeVisible()

    await test.step('nothing scrolls sideways', async () => {
      const sidewaysScrollers = await main.evaluate(
        (root) =>
          [root, ...root.querySelectorAll('*')].filter(
            (element) =>
              ['auto', 'scroll'].includes(
                getComputedStyle(element).overflowX,
              ) && element.scrollWidth > element.clientWidth,
          ).length,
      )
      expect(sidewaysScrollers).toBe(0)
    })

    await test.step('the close button scrolls with the checkout', async () => {
      const closeTop = await top(close)
      const totalTop = await top(total)
      await main
        .getByRole('link', { name: 'Terms', exact: true })
        .scrollIntoViewIfNeeded()
      const scrolled = totalTop - (await top(total))
      expect(scrolled).toBeGreaterThan(0)
      expect(closeTop - (await top(close))).toBeCloseTo(scrolled, 0)
    })
  })
}
