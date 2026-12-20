import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import type {
  CreateTopupCheckoutResponse,
  CreateTopupQuoteRequest,
  TopupQuoteResponse,
} from '@comfyorg/ingest-types'

import { TopUpCreditsDialog } from '@e2e/fixtures/components/TopUpCreditsDialog'
import { workspaceRailAuthFixture as test } from '@e2e/fixtures/workspaceRailAuthFixture'

const CHECKOUT_URL = 'https://checkout.stripe.com/c/pay/cs_test_front5346'
const TAX_NOTE =
  'Tax depends on your billing address. Stripe shows the exact amount before you pay.'

type ServedFact = boolean | 'absent'

async function serveQuote(page: Page, served: ServedFact) {
  await page.route('**/api/billing/topup/quote', (route) => {
    const { amount_cents } = route
      .request()
      .postDataJSON() as CreateTopupQuoteRequest
    return route.fulfill({
      json: {
        amount_cents,
        credits: Math.round(amount_cents * 2.11),
        expires_at: '2099-01-01T00:00:00Z',
        ...(served === 'absent' ? {} : { hosted_checkout_required: served }),
      } satisfies TopupQuoteResponse,
    })
  })
}

async function serveCheckout(page: Page) {
  await page.route('**/api/billing/topup/checkout', (route) =>
    route.fulfill({
      json: {
        checkout_url: CHECKOUT_URL,
      } satisfies CreateTopupCheckoutResponse,
    }),
  )
  await page
    .context()
    .route(CHECKOUT_URL, (route) =>
      route.fulfill({ contentType: 'text/html', body: 'checkout' }),
    )
}

async function openWithTwentyDollars(page: Page, served: ServedFact) {
  await serveQuote(page, served)
  await serveCheckout(page)
  const dialog = new TopUpCreditsDialog(page)
  await dialog.open()
  await dialog.amountInput.fill('20')
  await expect(dialog.summary).toContainText('4,220 credits')
  return dialog
}

async function continueToCheckout(page: Page, dialog: TopUpCreditsDialog) {
  const checkoutPage = page.context().waitForEvent('page')
  await dialog.continueButton.click()
  await expect(await checkoutPage).toHaveURL(CHECKOUT_URL)
  await expect(dialog.openedHeading).toHaveText('Checkout opened in a new tab')
}

test.describe(
  'Add credits when Stripe adds tax at checkout',
  { tag: '@ui' },
  () => {
    test('a quote requiring hosted checkout shows the pre-tax amount and the tax rows', async ({
      comfyPage,
    }) => {
      const page = comfyPage.page
      const dialog = await openWithTwentyDollars(page, true)

      await expect(dialog.summary).toContainText('$20.00 plus tax at checkout')

      await continueToCheckout(page, dialog)

      await test.step('Checkout opened lists the pre-tax summary', async () => {
        await expect(dialog.openedSummary).toContainText('Top-up credits$20.00')
        await expect(dialog.openedSummary).not.toContainText('4,220')
        await expect(dialog.openedSummary).toContainText('Subtotal$20.00')
        await expect(dialog.openedSummary).toContainText(
          'Estimated taxShown on Stripe',
        )
        await expect(dialog.openedSummary).toContainText(
          'Total due$20.00 + tax',
        )
        await expect(dialog.openedSummary).not.toContainText('Amount')
        await expect(dialog.root.getByText(TAX_NOTE)).toBeVisible()
      })

      await test.step('Reopen keeps the tax summary and the dialog open', async () => {
        const reopened = page.context().waitForEvent('page')
        await dialog.reopenButton.click()
        await expect(await reopened).toHaveURL(CHECKOUT_URL)
        await expect(dialog.openedSummary).toContainText(
          'Total due$20.00 + tax',
        )
        await expect(dialog.root.getByText(TAX_NOTE)).toBeVisible()
      })
    })

    test('on a 390 px phone the tax summary fits and the note sits between Total due and the buttons', async ({
      comfyPage,
    }) => {
      const page = comfyPage.page
      await page.setViewportSize({ width: 390, height: 844 })
      const dialog = await openWithTwentyDollars(page, true)
      await expect(dialog.summary).toContainText('$20.00 plus tax at checkout')

      await continueToCheckout(page, dialog)

      const totalDue = dialog.root.getByTestId('add-credits-opened-total-due')
      const note = dialog.root.getByTestId('add-credits-opened-tax-note')
      await expect(totalDue).toContainText('Total due$20.00 + tax')
      await expect(note).toHaveText(TAX_NOTE)
      await expect(
        dialog.root.getByRole('button', { name: /tax/i }),
      ).toHaveCount(0)

      const card = await dialog.root
        .getByTestId('add-credits-dialog')
        .boundingBox()
      const totalBox = await totalDue.boundingBox()
      const noteBox = await note.boundingBox()
      const reopenBox = await dialog.reopenButton.boundingBox()
      expect(card).not.toBeNull()
      expect(totalBox).not.toBeNull()
      expect(noteBox).not.toBeNull()
      expect(reopenBox).not.toBeNull()
      expect(
        card!.x,
        'dialog starts inside the viewport',
      ).toBeGreaterThanOrEqual(0)
      expect(
        card!.x + card!.width,
        'dialog ends inside the viewport',
      ).toBeLessThanOrEqual(390)
      expect(noteBox!.y, 'note sits below Total due').toBeGreaterThanOrEqual(
        totalBox!.y + totalBox!.height,
      )
      expect(
        noteBox!.y + noteBox!.height,
        'note sits above the footer buttons',
      ).toBeLessThanOrEqual(reopenBox!.y)
      expect(
        await note.evaluate((el) => el.scrollWidth <= el.clientWidth),
        'note wraps instead of overflowing',
      ).toBe(true)
    })

    test('on a short landscape phone the footer stays on screen and the tax note scrolls into view', async ({
      comfyPage,
    }) => {
      const page = comfyPage.page
      await page.setViewportSize({ width: 844, height: 390 })
      const dialog = await openWithTwentyDollars(page, true)

      await continueToCheckout(page, dialog)

      await expect(dialog.reopenButton).toBeInViewport({ ratio: 1 })
      const note = dialog.root.getByTestId('add-credits-opened-tax-note')
      await note.scrollIntoViewIfNeeded()
      await expect(note).toBeInViewport()
      await expect(dialog.reopenButton).toBeInViewport({ ratio: 1 })
    })

    for (const served of [false, 'absent'] as const) {
      test(`a quote with hosted_checkout_required ${served} keeps the paid-at-checkout copy`, async ({
        comfyPage,
      }) => {
        const page = comfyPage.page
        const dialog = await openWithTwentyDollars(page, served)

        await expect(dialog.summary).toContainText('$20.00, paid at checkout')
        await expect(dialog.summary).not.toContainText('plus tax')

        await continueToCheckout(page, dialog)

        await expect(dialog.openedSummary).toContainText('Credits4,220')
        await expect(dialog.openedSummary).toContainText('Amount$20.00')
        await expect(dialog.openedSummary).not.toContainText('Subtotal')
        await expect(dialog.openedSummary).not.toContainText('tax')
        await expect(dialog.root.getByText(TAX_NOTE)).toBeHidden()
      })
    }
  },
)
