/**
 * The credit top-up on the full page: the quote the server gives for the
 * link's amount, the charge to the method on file, and its endings.
 */
import type { Page } from '@playwright/test'

import type { MockCloud } from './fixtures/cloud'
import { holdNextCloudReply } from './fixtures/cloud'
import {
  capabilitiesWith,
  challengeRequiredOperation,
  succeededOperation,
} from './fixtures/scenario'
import { installFakeStripe } from './fixtures/stripe'
import { entryPath, expect, test as base } from './fixtures/test'

const test = base.extend<{ fullPage: void }>({
  fullPage: [
    async ({ context, cloud }, use) => {
      await installFakeStripe(context)
      cloud.scenario.checkoutUi = 'full_page'
      await use(undefined)
    },
    { auto: true },
  ],
})

const TOPUP = entryPath('top-up', { amount_cents: '2500' })

const payButton = (page: Page) =>
  page.getByRole('button', { name: 'Pay', exact: true })
const creditsIcon = (page: Page) =>
  page.getByTestId('checkout-ending-credits-icon')

test('265-4362: the summary leads with the credits the server quotes and dates their expiry, with no promo entry', async ({
  page,
  cloud,
  signIn,
}) => {
  await signIn(TOPUP)

  const summary = page.getByRole('region', { name: 'Order summary' })
  await expect(summary).toHaveAttribute('aria-busy', 'false')
  await expect(summary).toContainText('Add credits · Personal')
  await expect(summary).toContainText('5,275 credits')
  await expect(summary).toContainText('Credits$25.00')
  await expect(summary).toContainText('Expire September 30, 2027')
  await expect(summary).toContainText('Total due today$25.00')
  await expect(
    page.getByRole('button', { name: 'Add promo code' }),
  ).toBeHidden()
  const quote = cloud.requests.find(
    (request) => request.path === '/billing/topup/quote',
  )
  expect(quote?.body).toEqual({ amount_cents: 2500 })
})

test('names the default card the top-up charges, read-only', async ({
  page,
  cloud,
  signIn,
}) => {
  cloud.scenario.paymentMethods = [
    {
      id: 'pm_e2e_mastercard',
      type: 'card',
      brand: 'mastercard',
      last4: '4402',
      is_default: false,
    },
    {
      id: 'pm_e2e_visa',
      type: 'card',
      brand: 'visa',
      last4: '3184',
      is_default: true,
    },
  ]
  await signIn(TOPUP)

  await expect(
    page.getByRole('heading', { name: 'Payment method' }),
  ).toBeVisible()
  await expect(page.getByText('·· 3184')).toBeVisible()
  await expect(page.getByText('·· 4402')).toBeHidden()
  await expect(page.getByRole('combobox')).toBeHidden()
  await expect(payButton(page)).toBeEnabled()
})

test('a saved-methods read that never answers still opens a payable top-up, naming no card', async ({
  page,
  signIn,
}) => {
  await page.route('**/billing/payment-methods', () => {})
  await signIn(TOPUP)

  await expect(payButton(page)).toBeEnabled()
  await expect(
    page.getByRole('heading', { name: 'Payment method' }),
  ).toBeHidden()
})

test('a failed saved-methods read names no card, and Pay stays live', async ({
  page,
  cloud,
  signIn,
}) => {
  cloud.reply('GET', '/billing/payment-methods', () => ({
    status: 500,
    body: { code: 'INTERNAL', message: 'boom' },
  }))
  await signIn(TOPUP)

  await expect(payButton(page)).toBeEnabled()
  await expect(page.getByText('·· 4242')).toBeHidden()
  await expect(
    page.getByRole('heading', { name: 'Payment method' }),
  ).toBeHidden()
})

test('180-6679: Pay reads just Pay, over terms that authorize one charge and link Terms and Privacy Policy', async ({
  page,
  signIn,
}) => {
  await signIn(TOPUP)

  await expect(payButton(page)).toBeEnabled()
  await expect(
    page.getByText(
      "By continuing, you agree to Comfy Org's Terms and Privacy Policy, and authorize Comfy Org to charge your payment method once for this purchase.",
      { exact: true },
    ),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: 'Terms' })).toHaveAttribute(
    'href',
    'https://comfy.org/terms-of-service/',
  )
  await expect(
    page.getByRole('link', { name: 'Privacy Policy' }),
  ).toHaveAttribute('href', 'https://comfy.org/privacy-policy/')
})

async function retryDefaultCard(
  page: Page,
  cloud: MockCloud,
  signIn: (path: string) => Promise<void>,
  quoteStatus: 400 | 422 | 200,
) {
  const firstQuote = await holdNextCloudReply(page, '/billing/topup/quote', {
    status: quoteStatus,
    body:
      quoteStatus === 200
        ? cloud.scenario.topupQuote
        : {
            code: 'TOPUP_TAX_CLASSIFICATION_REQUIRED',
            message: 'Tax classification required',
          },
  })
  let firstStatus = true
  cloud.reply('GET', '/billing/status', () => {
    if (!firstStatus) return { body: cloud.scenario.status }
    firstStatus = false
    return { status: 503, body: { error: 'unavailable' } }
  })
  cloud.scenario.operations.op_topup = {
    ...succeededOperation('op_topup'),
    amount_charged_cents: 2500,
    credits_added: 5275,
  }
  await signIn(TOPUP)
  await firstQuote.started
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(payButton(page)).toBeEnabled()
  return firstQuote
}

async function releaseQuoteDuringBalance(
  page: Page,
  cloud: MockCloud,
  signIn: (path: string) => Promise<void>,
  quoteStatus: 400 | 422 | 200,
) {
  const firstQuote = await retryDefaultCard(page, cloud, signIn, quoteStatus)
  const balance = await holdNextCloudReply(page, '/billing/balance', {
    body: cloud.scenario.balance,
  })
  const payments = () =>
    cloud.requests.filter((request) => request.path === '/billing/topup')
  await payButton(page).click()
  await balance.started
  expect(payments()).toHaveLength(0)
  expect((await firstQuote.release())?.status()).toBe(quoteStatus)
  await balance.release()
  return payments
}

for (const quoteStatus of [400, 422] as const) {
  test(`default-card Pay stops on a late ${quoteStatus} quote refusal before dispatch`, async ({
    page,
    cloud,
    signIn,
  }) => {
    const payments = await releaseQuoteDuringBalance(
      page,
      cloud,
      signIn,
      quoteStatus,
    )
    const support = page.getByText(
      /can't determine this workspace's tax category/,
    )
    await expect
      .poll(async () => (await support.isVisible()) || payments().length > 0)
      .toBe(true)
    expect(payments()).toHaveLength(0)
    await expect(support).toBeVisible()
    await expect(payButton(page)).toBeHidden()
  })
}

test('default-card Pay sends once when the late quote succeeds', async ({
  page,
  cloud,
  signIn,
}) => {
  const payments = await releaseQuoteDuringBalance(page, cloud, signIn, 200)
  await expect(page.getByTestId('checkout-ending-receipt')).toContainText(
    'Amount paid$25.00',
  )
  expect(payments()).toHaveLength(1)
})

test('default-card Pay keeps the receipt when a refusal follows dispatch', async ({
  page,
  cloud,
  signIn,
}) => {
  const quote = await retryDefaultCard(page, cloud, signIn, 422)
  const payment = await holdNextCloudReply(page, '/billing/topup', {
    body: {
      amount_cents: 2500,
      billing_op_id: 'op_topup',
      status: 'pending',
      topup_id: 'topup_e2e',
    },
  })
  await payButton(page).click()
  expect((await payment.started).method()).toBe('POST')
  expect((await quote.release())?.status()).toBe(422)
  expect((await payment.release())?.status()).toBe(200)
  await expect(page.getByTestId('checkout-ending-receipt')).toContainText(
    'Amount paid$25.00',
  )
  expect(
    cloud.requests.filter((request) => request.path === '/billing/topup'),
    'No additional payment attempt',
  ).toHaveLength(0)
})

test('77-3783: a Pay that goes through names the credits added and what they cost', async ({
  page,
  cloud,
  signIn,
}) => {
  cloud.scenario.operations.op_topup = {
    ...succeededOperation('op_topup'),
    amount_charged_cents: 2500,
    credits_added: 5275,
  }
  await signIn(TOPUP)
  await payButton(page).click()

  await expect(
    page.getByRole('heading', { name: '5,275 credits added' }),
  ).toBeVisible()
  await expect(
    page.getByText('Credits for Personal have been successfully added.'),
  ).toBeVisible()
  await expect(page.getByTestId('checkout-ending-receipt')).toContainText(
    'Added+5,275',
  )
  await expect(page.getByTestId('checkout-ending-receipt')).toContainText(
    'Amount paid$25.00',
  )
  await expect(creditsIcon(page)).toBeVisible()
  const topups = cloud.requests.filter(
    (request) => request.path === '/billing/topup',
  )
  expect(topups).toHaveLength(1)
})

test('FRONT-4219: a refused saved-card challenge ends unpaid and Pay starts a fresh top-up', async ({
  page,
  cloud,
  signIn,
}) => {
  cloud.scenario.operations.op_topup = {
    ...challengeRequiredOperation('op_topup', 'pi_topup_secret'),
    action_url: 'https://invoice.stripe.com/i/e2e_topup',
  }
  cloud.scenario.operations.op_topup_retry = challengeRequiredOperation(
    'op_topup_retry',
    'pi_topup_retry_secret',
  )
  const topups = () =>
    cloud.requests.filter(
      (request) =>
        request.method === 'POST' && request.path === '/billing/topup',
    )
  cloud.reply('POST', '/billing/topup', () => {
    const id = topups().length === 1 ? 'op_topup' : 'op_topup_retry'
    return {
      body: {
        amount_cents: 2500,
        billing_op_id: id,
        status: 'pending',
        topup_id: id,
      },
    }
  })
  await page.addInitScript(() => {
    Object.assign(window, { __e2eStripeHoldNextAction: true })
  })
  await signIn(TOPUP)
  await expect(page.getByText('·· 4242')).toBeVisible()
  await payButton(page).click()

  await expect
    .poll(() => page.evaluate('window.__e2eFakeStripe?.nextActionCalls'))
    .toEqual([{ clientSecret: 'pi_topup_secret' }])
  await expect(page).toHaveURL(/\/v1\/top-up\?/)

  await page.evaluate(
    "window.__e2eFakeStripe.releaseNextAction({ paymentIntent: { status: 'requires_action' } })",
  )
  const completedAt = new Date().toISOString()
  cloud.scenario.operations.op_topup = {
    id: 'op_topup',
    status: 'failed',
    decline_reason: 'authentication_failed',
    retryable: true,
    recovery_action: 'retry',
    started_at: completedAt,
    completed_at: completedAt,
  }
  await expect(
    page.getByText('Payment not completed', { exact: true }),
  ).toBeVisible()
  const receipt = page.getByRole('heading', { name: '5,275 credits added' })
  await expect(receipt).toBeHidden()
  await expect(payButton(page)).toBeEnabled()
  expect(topups()).toHaveLength(1)
  await payButton(page).click()

  await expect
    .poll(() => page.evaluate('window.__e2eFakeStripe?.nextActionCalls'))
    .toEqual([
      { clientSecret: 'pi_topup_secret' },
      { clientSecret: 'pi_topup_retry_secret' },
    ])
  expect(topups()).toHaveLength(2)
  const [first, retry] = topups()
  expect(first.idempotencyKey).toEqual(expect.any(String))
  expect(retry.idempotencyKey).toEqual(expect.any(String))
  expect(retry.idempotencyKey).not.toBe(first.idempotencyKey)
  cloud.scenario.operations.op_topup_retry = {
    ...succeededOperation('op_topup_retry'),
    amount_charged_cents: 2500,
    credits_added: 5275,
  }
  await page.evaluate(
    "window.__e2eFakeStripe.releaseNextAction({ paymentIntent: { status: 'succeeded' } })",
  )

  await expect(receipt).toBeVisible()
  await expect(page).toHaveURL(/\/v1\/top-up\?/)
})

test('394-4991 / 410-5225: credits still landing read Payment received, and a reload once they land is Already completed with no balance', async ({
  page,
  cloud,
  signIn,
}) => {
  cloud.scenario.operations.op_topup = {
    ...succeededOperation('op_topup'),
    amount_charged_cents: 2500,
  }
  await signIn(TOPUP)
  await payButton(page).click()

  await expect(
    page.getByRole('heading', { name: 'Payment received' }),
  ).toBeVisible()
  const receipt = page.getByTestId('checkout-ending-receipt')
  await expect(receipt).toContainText('Payment$25.00')
  await expect(receipt).toContainText('Credits addedAdding…')
  await expect(receipt).not.toContainText('Plan')
  await expect(creditsIcon(page)).toBeHidden()

  cloud.scenario.operations.op_topup = {
    ...cloud.scenario.operations.op_topup,
    credits_added: 5275,
  }
  await page.reload()

  await expect(
    page.getByRole('heading', { name: 'Already completed' }),
  ).toBeVisible()
  await expect(receipt).toContainText('Added+5,275')
  await expect(receipt).toContainText('Amount paid$25.00')
  await expect(creditsIcon(page)).toBeVisible()
  await expect(page.getByText(/balance/i)).toBeHidden()
  await expect(payButton(page)).toBeHidden()
})

test('a workspace the server will not let top up sees Checkout not available', async ({
  page,
  cloud,
  signIn,
}) => {
  const refused = capabilitiesWith({ can_top_up: false })
  cloud.reply('GET', '/billing/capabilities', () => ({
    body: {
      ...refused,
      denied_reasons: { can_top_up: 'not_workspace_owner' },
    },
    headers: { 'x-capability-revision': String(refused.revision) },
  }))
  await signIn(TOPUP)

  await expect(
    page.getByRole('heading', { name: 'Checkout not available' }),
  ).toBeVisible()
  await expect(page.getByTestId('checkout-ending-code')).toHaveText(
    'NOT_WORKSPACE_OWNER',
  )
})

for (const { name, extra } of [
  { name: 'no amount', extra: {} },
  { name: 'an unreadable amount', extra: { amount_cents: '12.50' } },
]) {
  test(`769-15773: a top-up link with ${name} is not valid, and Add credits opens Platform Billing`, async ({
    page,
    cloud,
    signIn,
  }) => {
    await signIn(entryPath('top-up', extra))

    await expect(
      page.getByRole('heading', { name: "This link isn't valid" }),
    ).toBeVisible()
    await expect(
      page.getByText(
        "The amount in your link isn't valid. Nothing has been charged. Choose an amount in your billing settings.",
      ),
    ).toBeVisible()
    await expect(page.getByTestId('checkout-ending-code')).toHaveText(
      'CHECKOUT_LINK_INVALID',
    )
    await expect(
      page.getByRole('link', { name: 'Contact support' }),
    ).toBeVisible()
    expect(
      cloud.requests.some((request) => request.path === '/billing/topup/quote'),
    ).toBe(false)

    await page.getByRole('button', { name: 'Add credits' }).click()

    await expect(page).toHaveURL(
      'https://testplatform.comfy.org/settings/billing?workspace=ws_e2e',
    )
  })
}
