import { zPreviewSubscribeRequest } from '@comfyorg/ingest-types/zod'
import type { Locator, Page } from '@playwright/test'

import { installFakeStripe } from './fixtures/stripe'
import { entryPath, expect, test } from './fixtures/test'

const plan = 'standard-monthly'

const savedAddress = {
  line1: '123 Market St',
  city: 'San Francisco',
  state: 'CA',
  postal_code: '94105',
  country: 'US',
}

function addressForCheckout(saved: boolean, embedded: boolean) {
  return saved || embedded ? savedAddress : undefined
}

function orderSummary(page: Page, embedded: boolean) {
  return embedded
    ? page.getByRole('main')
    : page.getByRole('region', { name: 'Order summary' })
}

function quoteAmounts(
  tax: number,
  promo: string | undefined,
  expired: boolean,
) {
  const discount = promo ? (expired ? 300 : 400) : 0
  const amount = 2000 - discount + tax
  return {
    tax_cents: tax,
    renewal_amount_cents: expired ? undefined : 2000 + tax,
    cost_today_cents: amount,
    amount_due_cents: amount,
    promotion_code: promo,
    discounts: promo
      ? [{ kind: 'promotion', code: promo, amount_off_cents: discount }]
      : [],
  }
}

async function holdTaxQuote(page: Page) {
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/billing/preview-subscribe', async (route) => {
    const request = route.request()
    if (
      request.method() === 'POST' &&
      zPreviewSubscribeRequest.parse(request.postDataJSON()).billing_address
    )
      await gate
    await route.fallback()
  })
  return release
}

async function enterAddress(
  page: Page,
  saved: boolean,
  embedded: boolean,
  summary: Locator,
  pay: Locator,
  postalCode: Locator,
) {
  if (saved) {
    await expect(page.getByText('123 Market St')).toBeVisible()
    await expect(postalCode).toBeHidden()
    await expect(
      page.getByRole('button', { name: 'Update', exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Use this address' }),
    ).toHaveCount(0)
  } else if (embedded) {
    await expect(postalCode).toHaveValue('94105')
  } else {
    await expect(pay).toBeDisabled()
    await expect(summary).toContainText('Pending tax calculation')
    await postalCode.fill('94105')
  }
}

for (const variant of ['full_page', 'embedded']) {
  for (const saved of [true, false]) {
    const embedded = variant === 'embedded'
    const name = variant + (saved ? ' desktop saved card' : ' mobile new card')
    test(
      name + ' pays only the latest address and discount quote',
      async ({ page, context, cloud, signIn }, testInfo) => {
        await installFakeStripe(context)
        if (!saved) {
          await page.setViewportSize({ width: 390, height: 1120 })
          cloud.scenario.paymentMethods = []
        }
        await page.addInitScript(() => {
          Object.assign(window, {
            __e2eStripeAddresses: {
              '00000': {
                line1: 'Unknown St',
                city: 'Portland',
                state: 'OR',
                postal_code: '00000',
                country: 'US',
              },
              '94105': {
                line1: '123 Market St',
                city: 'San Francisco',
                state: 'CA',
                postal_code: '94105',
                country: 'US',
              },
              '97201': {
                line1: '123 Main St',
                city: 'Portland',
                state: 'OR',
                postal_code: '97201',
                country: 'US',
              },
            },
          })
        })
        cloud.scenario.checkoutUi = variant
        const renewal = new Date(cloud.scenario.preview.effective_at)
        renewal.setUTCMonth(renewal.getUTCMonth() + 1)
        cloud.scenario.preview = {
          ...cloud.scenario.preview,
          automatic_tax: true,
          renewal_at: renewal.toISOString(),
          credits_today: 4200,
          credits_next_period: 4200,
          credits_today_cents: 2000,
          credits_next_period_cents: 2000,
          payment_method_configuration_id: 'pmc_e2e',
          quote_version: 2,
          new_plan: {
            ...cloud.scenario.preview.new_plan,
            tier: 'STANDARD',
            slug: plan,
            price_cents: 2000,
            credits_cents: 2000,
            seat_summary: {
              seat_count: 1,
              total_cost_cents: 2000,
              total_credits_cents: 2000,
            },
          },
          amount_due_cents: 2000,
          cost_today_cents: 2000,
          cost_next_period_cents: 2000,
          subtotal_cents: 2000,
        }
        let expired = false
        if (saved) {
          cloud.reply('POST', '/billing/subscribe', () => {
            if (expired)
              return {
                body: { billing_op_id: 'op_subscribe', status: 'subscribed' },
              }
            expired = true
            return {
              status: 400,
              body: {
                code: 'SUBSCRIPTION_QUOTE_STALE',
                message: 'Quote expired',
              },
            }
          })
        }
        const prefill = addressForCheckout(saved, embedded)
        cloud.reply('POST', '/billing/preview-subscribe', ({ body }) => {
          const request = zPreviewSubscribeRequest.parse(body)
          const address = request.billing_address
          if (!address)
            return {
              body: {
                ...cloud.scenario.preview,
                billing_address_prefill: prefill,
              },
            }
          if (address.postal_code === '00000')
            return {
              status: 400,
              body: { code: 'INVALID_REQUEST', message: 'Invalid tax address' },
            }
          const promo = request.promotion_code
          const tax = address.state === 'CA' ? 173 : 0
          return {
            body: {
              ...cloud.scenario.preview,
              quote_id: expired
                ? 'quote_repriced'
                : promo
                  ? 'quote_portland_discount'
                  : address.state,
              ...quoteAmounts(tax, promo, expired),
            },
          }
        })
        const releaseQuote = await holdTaxQuote(page)
        await signIn(entryPath('checkout', { plan }))
        const summary = orderSummary(page, embedded)
        const pay = page.getByRole('button', { name: 'Pay and subscribe' })
        const postalCode = page.getByRole('textbox', {
          name: 'Billing postal code',
        })
        try {
          await enterAddress(page, saved, embedded, summary, pay, postalCode)
          await expect(pay).toBeDisabled()
          await expect(summary).toContainText('Pending tax calculation')
          await expect(summary).not.toContainText(
            /Renews|Estimated (?:renewal )?total/,
          )
        } finally {
          releaseQuote()
        }
        await expect(summary).toContainText('Tax$1.73')
        await expect(summary).toContainText('Total due today$21.73')
        await expect(summary).toContainText(
          /Renews on .+\. Estimated total is \$21\.73\. Tax may change\./,
        )
        await expect(summary).toContainText(/\$20\s*USD\s*\/ mo/)
        expect(
          cloud.requests.filter((r) => r.path === '/billing/subscribe'),
        ).toHaveLength(0)
        await expect(pay).toBeEnabled()
        await pay.scrollIntoViewIfNeeded()
        await page.screenshot({
          path: testInfo.outputPath(name + '-taxed.png'),
          fullPage: true,
        })
        if (saved) {
          await page
            .getByRole('button', { name: 'Update', exact: true })
            .click()
          await expect(postalCode).toHaveValue('94105')
        }
        await postalCode.clear()
        await expect(pay).toBeDisabled()
        await expect(summary).not.toContainText('$21.73')
        await expect(summary).toContainText('Pending tax calculation')
        await expect(summary).not.toContainText(
          /Renews|Estimated (?:renewal )?total/,
        )
        await postalCode.fill('00000')
        await expect(page.getByRole('alert')).toContainText(
          'We couldn’t calculate tax',
        )
        await expect(pay).toBeDisabled()
        await expect(summary).not.toContainText('Tax$0.00')
        await postalCode.fill('97201')
        await expect(page.getByRole('alert')).toBeHidden()
        await expect(summary).toContainText('Tax$0.00')
        await expect(summary).toContainText('Total due today$20.00')
        await expect(summary).toContainText(
          'Estimated total is $20.00. Tax may change.',
        )
        await expect(pay).toBeEnabled()
        await pay.scrollIntoViewIfNeeded()
        await page.screenshot({
          path: testInfo.outputPath(name + '-zero.png'),
          fullPage: true,
        })
        if (!embedded)
          await page.getByRole('button', { name: 'Add promo code' }).click()
        await page.getByRole('textbox', { name: 'Promo code' }).fill('LAUNCH20')
        await page.getByRole('button', { name: 'Apply' }).click()
        await expect(summary).toContainText('Total due today$16.00')
        await expect(summary).toContainText('Estimated total is $20.00.')
        await pay.scrollIntoViewIfNeeded()
        await page.screenshot({
          path: testInfo.outputPath(name + '-discount.png'),
          fullPage: true,
        })
        await pay.click()
        await expect
          .poll(
            () =>
              cloud.requests.find((r) => r.path === '/billing/subscribe')?.body,
          )
          .toMatchObject({
            quote_id: 'quote_portland_discount',
            quote_version: 2,
            promotion_code: 'LAUNCH20',
            ...(saved
              ? { saved_payment_method_id: 'pm_e2e' }
              : { confirmation_token: 'ctok_e2e_fake' }),
          })
        if (saved) {
          if (embedded)
            await expect(
              page.getByText(
                'Your quote changed. Review the updated amount and try again.',
              ),
            ).toBeVisible()
          else
            await expect(page.getByRole('alert')).toContainText(
              'The price has updated',
            )
          await expect(summary).toContainText('Total due today$17.00')
          const renewalDate = renewal.toLocaleDateString('en-US', {
            dateStyle: 'long',
            timeZone: 'UTC',
          })
          await expect(summary).toContainText(
            `Renews on ${renewalDate}. Tax is calculated at renewal. Cancel anytime.`,
          )
          await expect(summary).not.toContainText(
            /Renews at|Estimated (?:renewal )?total/,
          )
          const payments = () =>
            cloud.requests.filter((r) => r.path === '/billing/subscribe')
          expect(payments()).toHaveLength(1)
          await pay.click()
          await expect
            .poll(() => payments().at(1)?.body)
            .toMatchObject({
              quote_id: 'quote_repriced',
              quote_version: 2,
              promotion_code: 'LAUNCH20',
              saved_payment_method_id: 'pm_e2e',
            })
          expect(payments().at(1)?.idempotencyKey).not.toBe(
            payments()[0].idempotencyKey,
          )
        }
      },
    )
  }
}
