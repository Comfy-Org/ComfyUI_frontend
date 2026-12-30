import type { CreateTopupCheckoutError } from '@comfyorg/ingest-types'
import { cloudAppFixture as test } from '@e2e/fixtures/cloudAppFixture'
import { TopUpCreditsDialog } from '@e2e/fixtures/components/TopUpCreditsDialog'
import {
  AUTO_TOP_UP_ACTIVATED,
  AUTO_TOP_UP_CHECKOUT,
  BALANCE_AFTER_FIFTY_DOLLARS,
  CHECKOUT_REFUSED,
} from '@e2e/fixtures/data/autoTopUpAtCheckout'
import {
  mockAutoTopUpPurchase,
  mockPausableTopUps,
} from '@e2e/fixtures/utils/autoTopUpCheckoutMocks'
import { expectElementScreenshot } from '@e2e/fixtures/utils/screenshotRegion'
import type { Locator, Page, Request } from '@playwright/test'
import { expect } from '@playwright/test'

async function pressToVisibleControl(
  page: Page,
  key: 'Tab' | 'Shift+Tab',
  control: Locator,
) {
  await page.keyboard.press(key)
  await expect(control).toBeFocused()
  await expect(control).toBeInViewport({ ratio: 1 })
}

test.describe('Add credits auto top-up at checkout', { tag: '@cloud' }, () => {
  let checkoutRequests: Request[]

  test.describe('with billing_auto_top_up_at_checkout_enabled on', () => {
    test.beforeEach(async ({ page }) => {
      checkoutRequests = await mockAutoTopUpPurchase(page, {
        activation: AUTO_TOP_UP_ACTIVATED,
        atCheckout: true,
      })
    })

    test(
      'turns auto top-up on with the purchase',
      { tag: '@screenshot' },
      async ({ page }) => {
        const dialog = new TopUpCreditsDialog(page)
        await dialog.openFromTopupLink()

        await dialog.autoTopUpCheckbox.click()
        const consent = dialog.root.getByText(
          /^Top-ups are charged to your default card, visa ···· 4242/,
        )
        await consent.scrollIntoViewIfNeeded()
        await expect(consent).toBeInViewport()
        await expectElementScreenshot(
          dialog.root.getByTestId('add-credits-dialog'),
          'add-credits-auto-top-up-consent.png',
        )
        await dialog.payAndReturn(
          AUTO_TOP_UP_CHECKOUT.checkout_url,
          BALANCE_AFTER_FIFTY_DOLLARS,
        )

        await test.step('the purchase carries the checked settings', async () => {
          await expect.poll(() => checkoutRequests.length).toBe(1)
          expect(checkoutRequests[0].postDataJSON()).toMatchObject({
            amount_cents: 5000,
            auto_top_up: {
              threshold_credits: 1000,
              target_credits: 11_550,
              monthly_budget_cents: null,
            },
          })
        })

        const result = dialog.root.getByTestId('add-credits-auto-top-up-on')
        await expect(result).toBeVisible()
        await expect(result).toContainText('Up to $60,000 a month.')
      },
    )

    for (const { status, code, headers } of [
      { status: 409, code: 'TOPUP_CHECKOUT_BUSY' },
      { status: 409, code: 'TOPUP_CHECKOUT_NOT_PAYABLE' },
      {
        status: 503,
        code: 'TOPUP_CHECKOUT_UNAVAILABLE',
        headers: { 'Retry-After': '2' },
      },
    ]) {
      test.describe(`when Cloud first answers ${code}`, () => {
        let checkoutKeys: (string | undefined)[]

        test.beforeEach(async ({ page }) => {
          checkoutKeys = []
          const checkout = '**/api/billing/topup/checkout'
          await page.route(checkout, (route) => {
            checkoutKeys.push(route.request().headers()['idempotency-key'])
            return route.fulfill({ json: AUTO_TOP_UP_CHECKOUT })
          })
          await page.route(
            checkout,
            (route) => {
              checkoutKeys.push(route.request().headers()['idempotency-key'])
              return route.fulfill({
                status,
                headers,
                json: {
                  code,
                  message: 'refused',
                } satisfies CreateTopupCheckoutError,
              })
            },
            { times: 1 },
          )
        })

        test('sends a plain top-up again with a fresh key', async ({
          page,
        }) => {
          const dialog = new TopUpCreditsDialog(page)
          await dialog.openFromTopupLink()

          await dialog.continueToCheckout(AUTO_TOP_UP_CHECKOUT.checkout_url)

          await expect(dialog.openedHeading).toBeVisible()
          expect(checkoutKeys).toHaveLength(2)
          expect(new Set(checkoutKeys).size).toBe(2)
        })

        test('sends an enrolling top-up again only when the buyer asks', async ({
          page,
        }) => {
          const dialog = new TopUpCreditsDialog(page)
          await dialog.openFromTopupLink()
          await dialog.autoTopUpCheckbox.click()

          await dialog.continueButton.click()

          await expect(dialog.notice).toHaveAttribute(
            'data-notice',
            'checkout_failed',
          )
          await expect(dialog.notice).toContainText(
            'Nothing was charged. Try again.',
          )
          await expect(dialog.autoTopUpCheckbox).toBeChecked()
          expect(checkoutKeys).toHaveLength(1)

          await dialog.continueToCheckout(AUTO_TOP_UP_CHECKOUT.checkout_url)

          await expect(dialog.openedHeading).toBeVisible()
          expect(checkoutKeys).toHaveLength(2)
          expect(new Set(checkoutKeys).size).toBe(2)
        })
      })
    }

    test('keeps the amount buttons in place while auto top-up is toggled', async ({
      page,
    }) => {
      const dialog = new TopUpCreditsDialog(page)
      await dialog.openFromTopupLink()
      const consent = dialog.root.getByText(/^Top-ups are charged/)
      await expect
        .poll(
          () =>
            dialog.root.evaluate(
              (root) => root.getAnimations({ subtree: true }).length,
            ),
          { message: 'Add credits dialog never finished opening' },
        )
        .toBe(0)
      const presetsWhenOpened = await dialog.presets.boundingBox()

      await dialog.autoTopUpCheckbox.click()
      await expect(consent).toBeVisible()
      await expect
        .poll(() => dialog.presets.boundingBox(), {
          message: 'Ticking auto top-up moved the amount buttons',
        })
        .toEqual(presetsWhenOpened)

      await dialog.autoTopUpCheckbox.click()
      await expect(consent).toBeHidden()
      await expect
        .poll(() => dialog.presets.boundingBox(), {
          message: 'Unticking auto top-up moved the amount buttons',
        })
        .toEqual(presetsWhenOpened)
    })

    test('keeps the dialog in view when the window shrinks after opening', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 1800 })
      const dialog = new TopUpCreditsDialog(page)
      await dialog.openFromTopupLink()
      await expect(dialog.presets).toBeInViewport()

      await page.setViewportSize({ width: 1280, height: 600 })

      const panel = dialog.root.getByTestId('add-credits-dialog')
      await expect(panel).toBeInViewport({ ratio: 1 })
      await expect(dialog.presets).toBeInViewport()
    })
  })

  test.describe('on a short window when Cloud refuses the checkout', () => {
    test.use({ viewport: { width: 1280, height: 720 } })

    test('brings each refusal into view and lets the keyboard retry', async ({
      page,
    }) => {
      await mockAutoTopUpPurchase(page, {
        activation: AUTO_TOP_UP_ACTIVATED,
        atCheckout: true,
      })
      let refusals = 0
      await page.route('**/api/billing/topup/checkout', (route) => {
        refusals++
        return route.fulfill({ status: 400, json: CHECKOUT_REFUSED })
      })
      const dialog = new TopUpCreditsDialog(page)
      await dialog.openFromTopupLink()
      await dialog.autoTopUpCheckbox.click()

      await dialog.continueButton.press('Enter')

      await expect(dialog.notice).toBeInViewport({ ratio: 1 })
      await expect(dialog.notice).toBeFocused()

      await test.step('a second refusal comes into view again', async () => {
        await page.keyboard.press('Tab')
        await expect(dialog.continueButton).toBeFocused()
        await dialog.preset50.scrollIntoViewIfNeeded()
        await expect(dialog.notice).not.toBeInViewport()
        await page.keyboard.press('Enter')
        await expect.poll(() => refusals).toBe(2)
        await expect(dialog.notice).toBeInViewport({ ratio: 1 })
        await expect(dialog.notice).toBeFocused()
      })
    })
  })

  test.describe('on a short window when top-ups pause while the buyer types', () => {
    test.use({ viewport: { width: 1280, height: 720 } })

    let dialog: TopUpCreditsDialog

    test.beforeEach(async ({ page }) => {
      await mockAutoTopUpPurchase(page, {
        activation: AUTO_TOP_UP_ACTIVATED,
        atCheckout: true,
      })
      const pauseTopUps = await mockPausableTopUps(page)
      dialog = new TopUpCreditsDialog(page)
      await dialog.openFromTopupLink()
      await dialog.autoTopUpCheckbox.click()
      await dialog.amountInput.click()
      await page.keyboard.type('30')
      pauseTopUps()
      await expect(dialog.notice).toHaveAttribute(
        'data-notice',
        'purchases_paused',
        { timeout: 20_000 },
      )
      await expect(dialog.autoTopUpCheckbox).toBeChecked()
    })

    for (const height of [720, 600]) {
      test(`keeps the control the keyboard is on in view at ${height}px tall`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: 1280, height })
        await expect(dialog.amountInput).toBeInViewport({ ratio: 1 })
        await expect(dialog.amountInput).toBeFocused()

        await page.keyboard.type('1')
        await expect(dialog.amountInput).toHaveValue('301')
        await expect(dialog.notice).not.toBeInViewport()

        await test.step('Space toggles a checkbox the buyer can see', async () => {
          await pressToVisibleControl(page, 'Tab', dialog.autoTopUpCheckbox)
          await page.keyboard.press('Space')
          await expect(dialog.autoTopUpCheckbox).not.toBeChecked()
          await page.keyboard.press('Space')
          await expect(dialog.autoTopUpCheckbox).toBeChecked()
          await expect(dialog.autoTopUpCheckbox).toBeInViewport({ ratio: 1 })
        })

        const threshold = dialog.root.getByTestId(
          'add-credits-auto-top-up-threshold',
        )
        const target = dialog.root.getByTestId('add-credits-auto-top-up-target')
        const limitSwitch = dialog.root.getByTestId(
          'add-credits-auto-top-up-limit-switch',
        )
        const billingLink = dialog.root.getByRole('link', { name: 'Billing' })

        await test.step('tabbing on reaches the warning', async () => {
          await pressToVisibleControl(page, 'Tab', threshold)
          await pressToVisibleControl(page, 'Tab', target)
          await pressToVisibleControl(page, 'Tab', limitSwitch)
          await pressToVisibleControl(page, 'Tab', billingLink)
          await expect(dialog.notice).toBeInViewport({ ratio: 1 })
        })

        await test.step('tabbing back keeps each control in view', async () => {
          await pressToVisibleControl(page, 'Shift+Tab', limitSwitch)
          await pressToVisibleControl(page, 'Shift+Tab', target)
          await pressToVisibleControl(page, 'Shift+Tab', threshold)
          await pressToVisibleControl(
            page,
            'Shift+Tab',
            dialog.autoTopUpCheckbox,
          )
        })
      })
    }

    test('lets a click that leaves the field land before the warning scrolls into view', async () => {
      await expect(dialog.notice).not.toBeInViewport()

      await dialog.preset100.click()

      await expect(dialog.notice).toBeInViewport({ ratio: 1 })
      await expect(dialog.preset100).toBeChecked()
    })
  })

  test.describe('when billing serves a tax-inclusive monthly limit', () => {
    const TAX_LINE =
      'Your monthly limit includes tax. You get credits for the price before tax.'

    for (const taxNotice of [true, false]) {
      test(`${taxNotice ? 'says' : 'does not say'} the limit includes tax with auto_top_up_tax_notice_enabled ${taxNotice ? 'on' : 'off'}`, async ({
        page,
      }) => {
        await mockAutoTopUpPurchase(page, {
          activation: AUTO_TOP_UP_ACTIVATED,
          atCheckout: true,
          taxNotice,
        })
        const dialog = new TopUpCreditsDialog(page)
        await dialog.openFromTopupLink()

        await dialog.autoTopUpCheckbox.click()
        await expect(
          dialog.root.getByText(/^Top-ups are charged/),
        ).toBeVisible()
        await expect(dialog.root.getByText(TAX_LINE)).toHaveCount(
          taxNotice ? 1 : 0,
        )
      })
    }
  })

  test.describe('with billing_auto_top_up_at_checkout_enabled off', () => {
    test.beforeEach(async ({ page }) => {
      checkoutRequests = await mockAutoTopUpPurchase(page, {
        activation: AUTO_TOP_UP_ACTIVATED,
        atCheckout: false,
      })
    })

    test('offers no checkbox and sends no settings', async ({ page }) => {
      const dialog = new TopUpCreditsDialog(page)
      await dialog.openFromTopupLink()

      await expect(
        dialog.root.getByTestId('add-credits-auto-top-up'),
      ).toHaveCount(0)
      await dialog.continueToCheckout(AUTO_TOP_UP_CHECKOUT.checkout_url)

      await expect.poll(() => checkoutRequests.length).toBe(1)
      expect(checkoutRequests[0].postDataJSON()).not.toHaveProperty(
        'auto_top_up',
      )
    })
  })
})
