import type {
  CreateTopupCheckoutResponse,
  CreateTopupResponse,
  ErrorResponse,
} from '@comfyorg/ingest-types'
import type { Page } from '@playwright/test'

import type { MockCloud } from './fixtures/cloud'
import { holdNextCloudReply } from './fixtures/cloud'
import { E2E_USER } from './fixtures/env'
import {
  challengeRequiredOperation,
  declinedOperation,
  pendingOperation,
  processingOperation,
  succeededOperation,
} from './fixtures/scenario'
import { installFakeStripe } from './fixtures/stripe'
import { entryPath, expect, test as base } from './fixtures/test'

const test = base.extend<{
  inPage: void
  taxRefusalStatus: 400 | 422
  lateQuote: { path: string; refuse: () => Promise<void> }
}>({
  inPage: [
    async ({ context, cloud }, use) => {
      await installFakeStripe(context)
      cloud.scenario.checkoutUi = 'full_page'
      cloud.scenario.topupQuote = {
        ...cloud.scenario.topupQuote,
        payment_method_configuration_id: 'pmc_e2e_topup',
      }
      cloud.scenario.paymentMethods = [
        ...cloud.scenario.paymentMethods,
        {
          id: 'pm_e2e_mastercard',
          type: 'card',
          brand: 'mastercard',
          last4: '4402',
          is_default: false,
        },
      ]
      cloud.reply('POST', '/billing/topup/interactive', () => ({
        body: {
          amount_cents: 2500,
          billing_op_id: 'op_topup',
          status: 'pending',
          topup_id: 'op_topup',
        },
      }))
      await use(undefined)
    },
    { auto: true },
  ],
  taxRefusalStatus: [422, { option: true }],
  lateQuote: async ({ page, cloud, signIn, taxRefusalStatus }, use) => {
    cloud.scenario.unifiedBillingSettings = true
    cloud.reply('GET', PURCHASE_PATH, () => ({
      status: 503,
      body: {
        code: 'UNAVAILABLE',
        message: 'Unavailable',
      } satisfies ErrorResponse,
    }))
    const firstQuote = await holdNextCloudReply(page, '/billing/topup/quote', {
      status: taxRefusalStatus,
      body: {
        code: 'TOPUP_TAX_CLASSIFICATION_REQUIRED',
        message: 'Tax classification required',
      } satisfies ErrorResponse,
    })
    const path = entryPath('top-up', {
      amount_cents: '2500',
      purchase: 'tpp_e2e',
    })
    await signIn(path)
    await firstQuote.started
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    cloud.reply('GET', PURCHASE_PATH, () => purchase('open'))
    await use({
      path,
      async refuse() {
        const refusal = await firstQuote.release()
        expect(
          refusal?.status(),
          'The original quote must refuse classification',
        ).toBe(taxRefusalStatus)
      },
    })
  },
})

const AUTO_TOP_UP = {
  auto_top_up_threshold_credits: '1000',
  auto_top_up_target_credits: '11550',
  auto_top_up_monthly_budget_cents: '10000',
}

const tab = (page: Page, name: 'Saved' | 'Add new payment') =>
  page.getByRole('tab', { name })

async function payWithMastercard(page: Page) {
  await expect(tab(page, 'Saved')).toHaveAttribute('aria-selected', 'true')
  await expect(tab(page, 'Add new payment')).toBeVisible()
  await page
    .getByRole('combobox', { name: 'Choose a saved payment method' })
    .click()
  await page.getByRole('option', { name: /4402/ }).click()
  await page.getByRole('button', { name: 'Pay', exact: true }).click()
}

const interactiveTopup = (cloud: { requests: readonly { path: string }[] }) =>
  cloud.requests.find(
    (request) => request.path === '/billing/topup/interactive',
  )

test('a Cloud top-up link with auto top-up pays the picked saved card in the page and sends the settings', async ({
  page,
  cloud,
  signIn,
}) => {
  cloud.scenario.unifiedBillingSettings = true
  await signIn(entryPath('top-up', { amount_cents: '2500', ...AUTO_TOP_UP }))

  await expect(page.getByTestId('checkout-auto-top-up-consent')).toContainText(
    'up to $100.00 a month',
  )
  await payWithMastercard(page)

  await expect
    .poll(() => interactiveTopup(cloud))
    .toMatchObject({
      body: {
        amount_cents: 2500,
        saved_payment_method_id: 'pm_e2e_mastercard',
        auto_top_up: {
          threshold_credits: 1000,
          target_credits: 11550,
          monthly_budget_cents: 10000,
        },
      },
    })
  expect(
    cloud.requests.some(
      (request) =>
        request.path === '/billing/topup/checkout' ||
        request.path === '/billing/topup',
    ),
  ).toBe(false)
})

test('a handoff top-up pays in the page on its scoped session', async ({
  page,
  cloud,
}) => {
  cloud.reply('POST', '/auth/handoffs/exchange', () => ({
    body: {
      session_token: 'handoff-scoped-session',
      expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      user: { id: E2E_USER.uid, email: E2E_USER.email },
      workspace: { id: E2E_USER.workspaceId, name: 'Acme', type: 'team' },
      role: 'owner',
    },
  }))
  const query = new URLSearchParams({
    intent: 'top-up',
    amount_cents: '2500',
    ...AUTO_TOP_UP,
  })
  await page.goto(`/handoff?${query}#token=one-time-token`)

  await expect(page.getByTestId('checkout-auto-top-up-consent')).toContainText(
    'up to $100.00 a month',
  )
  await payWithMastercard(page)

  await expect
    .poll(() => interactiveTopup(cloud))
    .toMatchObject({
      authorization: 'Bearer handoff-scoped-session',
      body: {
        saved_payment_method_id: 'pm_e2e_mastercard',
        auto_top_up: { threshold_credits: 1000, target_credits: 11550 },
      },
    })
  expect(
    cloud.requests.some(
      (request) => request.path === '/billing/topup/checkout',
    ),
  ).toBe(false)
})

const PURCHASE_PATH = '/billing/topup/purchases/tpp_e2e'

function purchase(status: string, billingOpId?: string) {
  return {
    body: {
      purchase_id: 'tpp_e2e',
      status,
      amount_cents: 2500,
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      ...(billingOpId === undefined ? {} : { billing_op_id: billingOpId }),
    },
  }
}

const interactiveTopups = (cloud: MockCloud) =>
  cloud.requests.filter(
    (request) => request.path === '/billing/topup/interactive',
  )

test('a paid enrollment with changed terms confirms credits without offering to re-enable', async ({
  page,
  cloud,
  signIn,
}) => {
  cloud.scenario.unifiedBillingSettings = true
  cloud.reply('GET', PURCHASE_PATH, () => ({
    body: {
      ...purchase('paid').body,
      auto_top_up: {
        threshold_credits: 1000,
        target_credits: 11550,
        monthly_budget_cents: 10000,
      },
      effective_monthly_budget_cents: 10000,
      auto_top_up_activation: 'failed',
      auto_top_up_activation_reason: 'consent_changed',
    },
  }))
  await signIn(
    entryPath('top-up', {
      amount_cents: '2500',
      purchase: 'tpp_e2e',
      ...AUTO_TOP_UP,
    }),
  )
  await expect(page.getByTestId('checkout-ending-auto-top-up')).toHaveText(
    /credits were added.*changed during checkout/i,
  )
  await expect(
    page.getByRole('button', { name: 'Turn it on in Billing settings' }),
  ).toHaveCount(0)
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  expect(interactiveTopups(cloud)).toHaveLength(0)
  expect(
    cloud.requests.filter(({ path }) =>
      path.startsWith('/billing/topup/checkout'),
    ),
  ).toHaveLength(0)
})

test('a busy Stripe checkout retries the same purchase until Cloud requires a new purchase', async ({
  page,
  cloud,
  signIn,
}, testInfo) => {
  cloud.scenario.unifiedBillingSettings = true
  cloud.scenario.topupQuote = {
    ...cloud.scenario.topupQuote,
    hosted_checkout_required: true,
  }
  cloud.reply('GET', PURCHASE_PATH, () => purchase('open'))
  const binding = '/billing/topup/checkout/purchase'
  let attempts = 0
  cloud.reply('POST', binding, () => ({
    status: 409,
    body: {
      code:
        ++attempts === 1 ? 'TOPUP_CHECKOUT_BUSY' : 'TOPUP_CHECKOUT_NOT_PAYABLE',
      message: 'Checkout conflict',
    },
  }))
  await signIn(
    entryPath('top-up', { amount_cents: '2500', purchase: 'tpp_e2e' }),
  )

  const checkout = page.getByRole('button', {
    name: 'Continue to Stripe Checkout',
  })
  await expect(
    page.getByRole('region', { name: 'Order summary' }),
  ).toContainText('Total due today$25.00 + tax')
  await expect(checkout).toBeEnabled()
  await page.screenshot({
    path: testInfo.outputPath('hosted-topup.png'),
    fullPage: true,
  })
  await checkout.click()
  await expect.poll(() => attempts).toBe(1)
  await expect(checkout).toBeEnabled()
  await checkout.click()
  await expect(page.getByRole('button', { name: 'Add credits' })).toBeEnabled()
  await expect(checkout).toHaveCount(0)
  const hosted = cloud.requests.filter(({ path }) =>
    path.startsWith('/billing/topup/checkout'),
  )
  expect(hosted).toHaveLength(2)
  for (const request of hosted) {
    expect(request.path).toBe(binding)
    expect(request.body).toMatchObject({
      purchase_id: 'tpp_e2e',
      amount_cents: 2500,
    })
  }
  expect(interactiveTopups(cloud)).toHaveLength(0)
})

for (const device of ['desktop', 'mobile']) {
  test(`${device} confirms fresh hosted enrollment before visiting Stripe`, async ({
    page,
    cloud,
    signIn,
  }, testInfo) => {
    const mobile = device === 'mobile'
    await page.setViewportSize(
      mobile ? { width: 390, height: 1120 } : { width: 1280, height: 800 },
    )
    cloud.scenario.unifiedBillingSettings = true
    cloud.scenario.topupQuote = {
      ...cloud.scenario.topupQuote,
      amount_cents: 2000,
      credits: 4220,
      hosted_checkout_required: true,
    }
    const settings = {
      threshold_credits: 1055,
      target_credits: 5275,
      ...(mobile ? {} : { monthly_budget_cents: 5000 }),
    }
    const binding = '/billing/topup/checkout/purchase'
    const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_enrollment'
    await page.route(checkoutUrl, (route) =>
      route.fulfill({ status: 200, body: 'Simulated checkout' }),
    )
    cloud.reply('GET', PURCHASE_PATH, () => ({
      body: {
        ...purchase('open').body,
        amount_cents: 2000,
        auto_top_up: settings,
        effective_monthly_budget_cents: 5000,
        auto_top_up_save_card: mobile,
        auto_top_up_consent_token: 'test-consent',
      },
    }))
    cloud.reply('POST', binding, () => ({
      body: { checkout_url: checkoutUrl },
    }))
    cloud.reply('GET', '/billing/auto-reload', () => ({
      body: {
        auto_top_up_conflict: false,
        card_expiry: null,
        configured: false,
        cycle_resets_at: null,
        declined_payment_method: null,
        disabled_reason: null,
        enabled: false,
        last_failure_at: null,
        last_failure_reason: null,
        max_monthly_budget_cents: 5000,
        max_reload_credits: 100000,
        min_reload_credits: 1000,
        monthly_budget_cents: null,
        monthly_budget_is_default: true,
        paused_by_budget: false,
        paused_by_budget_remainder: false,
        paused_by_decline: false,
        reload_amount_cents: null,
        reload_credits: null,
        spent_this_cycle_cents: 0,
        status: 'off',
        target_credits: null,
        threshold_credits: null,
      },
    }))
    cloud.reply('POST', '/billing/topup/purchases', () => ({
      status: 201,
      body: {
        ...purchase('open').body,
        amount_cents: 2000,
        auto_top_up: settings,
      },
    }))
    await signIn(
      entryPath('top-up', {
        amount_cents: '2000',
        ...(mobile ? {} : { purchase: 'tpp_e2e' }),
        auto_top_up_threshold_credits: '1055',
        auto_top_up_target_credits: '5275',
        ...(mobile ? {} : { auto_top_up_monthly_budget_cents: '5000' }),
      }),
    )
    if (mobile) {
      const review = page.getByRole('button', {
        name: 'Review auto top-up terms',
      })
      await expect(review).toBeVisible()
      expect(
        cloud.requests.some(({ path }) => path === '/billing/topup/purchases'),
      ).toBe(false)
      await review.click()
      await expect(page).toHaveURL(/purchase=tpp_e2e/)
      expect(
        cloud.requests
          .filter(({ path }) => path === '/billing/topup/purchases')
          .map(({ body }) => body),
      ).toEqual([{ amount_cents: 2000, auto_top_up: settings }])
    }
    const confirm = page.getByRole('checkbox', {
      name: /I authorize automatic charges/,
    })
    const proceed = page.getByRole('button', {
      name: 'Continue to Stripe Checkout',
    })
    await expect(confirm).not.toBeChecked()
    await expect(proceed).toBeDisabled()
    const consent = page.getByTestId('checkout-auto-top-up-consent')
    await expect(consent).toContainText(
      mobile
        ? 'original workspace maximum of $50.00, including tax. Today’s purchase doesn’t count toward that limit.'
        : 'monthly limit is $50.00, including tax. Today’s purchase doesn’t count toward that limit.',
    )
    await expect(consent).toContainText(
      mobile ? 'save the card you pay with' : 'existing default card',
    )
    const summary = page.getByRole('region', { name: 'Order summary' })
    await expect(summary).toContainText('4,220 credits')
    await expect(
      page.getByText(
        "You'll review tax and the final total on Stripe before paying.",
      ),
    ).toBeVisible()
    await expect(summary).toContainText('TaxShown at checkout')
    await expect(summary).toContainText('Total due today$20.00 + tax')
    await expect(page).not.toHaveURL(/test-consent/)
    await page.screenshot({
      path: testInfo.outputPath(`enrollment-${device}.png`),
      fullPage: true,
    })
    await confirm.check()
    await proceed.click()
    await expect(page).toHaveURL(checkoutUrl)
    const hosted = cloud.requests.filter(({ path }) =>
      path.startsWith('/billing/topup/checkout'),
    )
    expect(hosted).toHaveLength(1)
    expect(hosted[0]?.path).toBe(binding)
    expect(hosted[0]?.body).toEqual({
      amount_cents: 2000,
      purchase_id: 'tpp_e2e',
      auto_top_up: settings,
      auto_top_up_consent_token: 'test-consent',
      return_url: new URL('/return/topup', testInfo.project.use.baseURL).href,
    })
    expect(interactiveTopups(cloud)).toHaveLength(0)
  })
}

test('taxed carried-balance recovery shows the monthly limit and sends the same terms with both IDs', async ({
  page,
  cloud,
  signIn,
}) => {
  cloud.scenario.unifiedBillingSettings = true
  cloud.scenario.topupQuote = {
    ...cloud.scenario.topupQuote,
    hosted_checkout_required: true,
  }
  cloud.scenario.operations.op_topup = {
    ...pendingOperation('op_topup'),
    status: 'failed',
    error_message: 'topup_carried_invoice_balance',
    retryable: false,
    topup_checkout_recovery: { amount_cents: 2500, currency: 'usd' },
    topup_purchase_amount: { amount_cents: 2500, currency: 'usd' },
    completed_at: new Date().toISOString(),
  }
  cloud.reply('GET', PURCHASE_PATH, () => purchase('open', 'op_topup'))
  const recovery = '/billing/topup/checkout/recover'
  cloud.reply('POST', recovery, () => ({
    status: 409,
    body: { code: 'TOPUP_CHECKOUT_NOT_PAYABLE', message: 'Purchase ended' },
  }))
  await signIn(
    entryPath('top-up', {
      ...AUTO_TOP_UP,
      auto_top_up_monthly_budget_cents: '5000',
      amount_cents: '2500',
      purchase: 'tpp_e2e',
    }),
  )
  await expect(page.getByTestId('checkout-auto-top-up-consent')).toContainText(
    '$50.00 a month',
  )
  const summary = page.getByRole('region', { name: 'Order summary' })
  await expect(summary).toContainText('TaxShown at checkout')
  await expect(summary).toContainText('Total due today$25.00 + tax')
  await page
    .getByRole('button', { name: 'Continue to Stripe Checkout' })
    .click()
  await expect(page.getByRole('button', { name: 'Add credits' })).toBeEnabled()
  const hosted = cloud.requests.filter(({ path }) =>
    path.startsWith('/billing/topup/checkout'),
  )
  expect(hosted).toHaveLength(1)
  expect(hosted[0]).toMatchObject({
    path: recovery,
    body: {
      purchase_id: 'tpp_e2e',
      expected_billing_op_id: 'op_topup',
      amount_cents: 2500,
      auto_top_up: {
        threshold_credits: 1000,
        target_credits: 11550,
        monthly_budget_cents: 5000,
      },
    },
  })
  expect(interactiveTopups(cloud)).toHaveLength(0)
})

test('a failed interactive Pay never reuses a larger receipt from this tab', async ({
  page,
  cloud,
  signIn,
}) => {
  function issuedTopup(id: string, amount: number): CreateTopupResponse {
    return {
      amount_cents: amount,
      billing_op_id: id,
      status: 'pending',
      topup_id: id,
    }
  }

  cloud.scenario.unifiedBillingSettings = true
  const quote = cloud.scenario.topupQuote
  cloud.scenario.topupQuote = { ...quote, amount_cents: 5000, credits: 10550 }
  cloud.scenario.operations.op_topup = {
    ...succeededOperation('op_topup'),
    amount_charged_cents: 5000,
    credits_added: 10550,
  }
  cloud.reply('POST', '/billing/topup/interactive', () => ({
    body: issuedTopup('op_topup', 5000),
  }))
  await signIn(entryPath('top-up', { amount_cents: '5000' }))
  await payWithMastercard(page)
  const receipt = page.getByTestId('checkout-ending-receipt')
  await expect(receipt).toContainText('Amount paid$50.00')

  cloud.scenario.topupQuote = quote
  cloud.reply('GET', PURCHASE_PATH, () => purchase('open'))
  cloud.reply('POST', '/billing/topup/interactive', () => ({
    status: 503,
    body: {
      code: 'UNAVAILABLE',
      message: 'Unavailable',
    } satisfies ErrorResponse,
  }))
  await page.goto(
    entryPath('top-up', { amount_cents: '2500', purchase: 'tpp_e2e' }),
  )
  await payWithMastercard(page)

  const pay = page.getByRole('button', { name: 'Pay', exact: true })
  await expect
    .poll(() =>
      cloud.requests.filter(
        ({ method, path }) => method === 'GET' && path === PURCHASE_PATH,
      ),
    )
    .toHaveLength(2)
  await expect(pay).toBeEnabled()
  await expect(receipt).toBeHidden()
  const first = interactiveTopups(cloud)[1].body
  expect(first).toMatchObject({ amount_cents: 2500, purchase_id: 'tpp_e2e' })
  expect(idempotencyKeyOf(first)).toBeTruthy()
  cloud.scenario.operations.op_expected = {
    ...succeededOperation('op_expected'),
    amount_charged_cents: 2500,
    credits_added: 5275,
  }
  cloud.reply('POST', '/billing/topup/interactive', () => ({
    body: issuedTopup('op_expected', 2500),
  }))
  await pay.click()

  await expect(receipt).toContainText('Amount paid$25.00')
  await expect(receipt).toContainText('+5,275')
  expect(interactiveTopups(cloud)).toHaveLength(3)
  expect(interactiveTopups(cloud)[2].body).toEqual(first)
})

test.describe('an open purchase with a previous failed attempt', () => {
  test.use({ taxRefusalStatus: 400 })

  test.beforeEach(({ cloud }) => {
    cloud.scenario.unifiedBillingSettings = true
    cloud.scenario.operations.op_old = declinedOperation('op_old')
    cloud.reply('POST', '/billing/topup/interactive', () => ({
      status: 503,
      body: {
        code: 'UNAVAILABLE',
        message: 'Unavailable',
      } satisfies ErrorResponse,
    }))
  })

  test('the same card retries an unanswered Pay under the same key', async ({
    page,
    cloud,
    signIn,
  }) => {
    cloud.reply('GET', PURCHASE_PATH, () => purchase('open', 'op_old'))
    await signIn(
      entryPath('top-up', { amount_cents: '2500', purchase: 'tpp_e2e' }),
    )
    await payWithMastercard(page)
    await expect
      .poll(() =>
        cloud.requests.filter(({ path }) => path === '/billing/ops/op_old'),
      )
      .toHaveLength(2)
    const pay = page.getByRole('button', { name: 'Pay', exact: true })
    await expect(pay).toBeEnabled()
    await pay.click()

    await expect.poll(() => interactiveTopups(cloud)).toHaveLength(2)
    const [first, retry] = interactiveTopups(cloud)
    expect(first.body).toMatchObject({
      amount_cents: 2500,
      purchase_id: 'tpp_e2e',
      saved_payment_method_id: 'pm_e2e_mastercard',
    })
    expect(idempotencyKeyOf(first.body)).toBeTruthy()
    expect(first.idempotencyKey).toBe(idempotencyKeyOf(first.body))
    expect(retry.idempotencyKey).toBe(first.idempotencyKey)
    expect(retry.body).toEqual(first.body)
  })

  test('a late tax refusal recovers the new receipt after an unanswered Pay', async ({
    page,
    cloud,
    lateQuote,
  }) => {
    cloud.reply('GET', PURCHASE_PATH, () => purchase('open', 'op_old'))
    await page.getByRole('button', { name: 'Try again' }).click()
    await payWithMastercard(page)
    await expect
      .poll(() =>
        cloud.requests.filter(({ path }) => path === '/billing/ops/op_old'),
      )
      .toHaveLength(2)
    const pay = page.getByRole('button', { name: 'Pay', exact: true })
    await expect(pay).toBeEnabled()
    cloud.reply('GET', PURCHASE_PATH, () => purchase('paid', 'op_new'))
    cloud.scenario.operations.op_new = {
      ...succeededOperation('op_new'),
      amount_charged_cents: 2500,
      credits_added: 5275,
    }
    await lateQuote.refuse()

    const receipt = page.getByTestId('checkout-ending-receipt')
    await expect(receipt).toContainText('Amount paid$25.00')
    await expect(receipt).toContainText('+5,275')
    await expect(pay).toBeHidden()
    expect(interactiveTopups(cloud)).toHaveLength(1)
  })
})

for (const taxRefusalStatus of [400, 422] as const) {
  test.describe(`lost Pay response and a ${taxRefusalStatus} quote refusal`, () => {
    test.use({ taxRefusalStatus })

    for (const { order, finish } of [
      {
        order: 'before',
        finish: async (
          refuse: () => Promise<void>,
          resume: () => Promise<unknown>,
        ) => {
          await refuse()
          await resume()
        },
      },
      {
        order: 'after',
        finish: async (
          refuse: () => Promise<void>,
          resume: () => Promise<unknown>,
          page: Page,
        ) => {
          await resume()
          await expect(
            page.getByRole('button', { name: 'Pay', exact: true }),
          ).toBeEnabled()
          await refuse()
        },
      },
    ]) {
      test(`shows the paid purchase when the quote arrives ${order} empty workspace recovery`, async ({
        page,
        cloud,
        lateQuote,
      }) => {
        const payment = await holdNextCloudReply(
          page,
          '/billing/topup/interactive',
          {
            status: 503,
            body: {
              code: 'UNAVAILABLE',
              message: 'Unavailable',
            } satisfies ErrorResponse,
          },
        )
        await page.getByRole('button', { name: 'Try again' }).click()
        const pay = page.getByRole('button', { name: 'Pay', exact: true })
        await expect(pay).toBeEnabled()
        await payWithMastercard(page)
        expect((await payment.started).method()).toBe('POST')
        const recovery = await holdNextCloudReply(page, '/billing/status', {
          body: cloud.scenario.status,
        })
        expect((await payment.release())?.status()).toBe(503)
        await recovery.started
        cloud.reply('GET', PURCHASE_PATH, () => purchase('paid', 'op_bound'))
        cloud.scenario.operations.op_bound = {
          ...succeededOperation('op_bound'),
          amount_charged_cents: 2500,
          credits_added: 5275,
        }
        await finish(lateQuote.refuse, recovery.release, page)

        const receipt = page.getByTestId('checkout-ending-receipt')
        await expect(receipt).toContainText('Amount paid$25.00')
        await expect(receipt).toContainText('+5,275')
        await expect(pay).toBeHidden()
        expect(
          interactiveTopups(cloud),
          'No additional payment attempt',
        ).toHaveLength(0)
      })
    }
  })
}

test('a tax refusal during the balance read stops saved-card Pay before its POST', async ({
  page,
  cloud,
  lateQuote,
}) => {
  await page.getByRole('button', { name: 'Try again' }).click()
  const pay = page.getByRole('button', { name: 'Pay', exact: true })
  await expect(pay).toBeEnabled()
  const balance = await holdNextCloudReply(page, '/billing/balance', {
    body: cloud.scenario.balance,
  })
  await payWithMastercard(page)
  await balance.started
  expect(interactiveTopups(cloud)).toHaveLength(0)
  await lateQuote.refuse()
  await balance.release()

  const support = page.getByText(
    /can't determine this workspace's tax category/,
  )
  await expect
    .poll(
      async () =>
        (await support.isVisible()) || interactiveTopups(cloud).length > 0,
    )
    .toBe(true)
  expect(interactiveTopups(cloud)).toHaveLength(0)
  await expect(support).toBeVisible()
  await expect(pay).toBeHidden()
  await expect(page).toHaveURL(lateQuote.path)
})

test('a tax refusal after saved-card Pay was sent still allows its bank check and receipt', async ({
  page,
  cloud,
  lateQuote,
}) => {
  await page.getByRole('button', { name: 'Try again' }).click()
  const submitted = await holdNextCloudReply(
    page,
    '/billing/topup/interactive',
    {
      body: {
        amount_cents: 2500,
        billing_op_id: 'op_topup',
        status: 'pending',
        topup_id: 'op_topup',
      } satisfies CreateTopupResponse,
    },
  )
  await payWithMastercard(page)
  const request = await submitted.started
  expect(request.postDataJSON()).toMatchObject({
    amount_cents: 2500,
    purchase_id: 'tpp_e2e',
    saved_payment_method_id: 'pm_e2e_mastercard',
  })
  await lateQuote.refuse()
  cloud.scenario.operations.op_topup = challengeRequiredOperation(
    'op_topup',
    'pi_topup_secret',
  )
  const response = await submitted.release()
  expect(response?.status()).toBe(200)

  await expect
    .poll(() => page.evaluate('window.__e2eFakeStripe?.nextActionCalls'))
    .toEqual([{ clientSecret: 'pi_topup_secret' }])
  cloud.scenario.operations.op_topup = {
    ...succeededOperation('op_topup'),
    amount_charged_cents: 2500,
    credits_added: 5275,
  }
  await expect(page.getByTestId('checkout-ending-receipt')).toContainText(
    'Amount paid$25.00',
  )
  expect(
    interactiveTopups(cloud),
    'No second Pay after the intercepted POST',
  ).toHaveLength(0)
})

test('a tax refusal during the balance read stops hosted checkout before its POST', async ({
  page,
  cloud,
  lateQuote,
}) => {
  cloud.scenario.topupQuote = {
    ...cloud.scenario.topupQuote,
    hosted_checkout_required: true,
  }
  const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_refused'
  await page.route(checkoutUrl, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<h1>Stripe Checkout</h1>',
    }),
  )
  cloud.reply('POST', '/billing/topup/checkout/purchase', () => ({
    body: {
      checkout_url: checkoutUrl,
      session_id: 'cs_test_refused',
    } satisfies CreateTopupCheckoutResponse,
  }))
  await page.getByRole('button', { name: 'Try again' }).click()
  const checkout = page.getByRole('button', {
    name: 'Continue to Stripe Checkout',
  })
  await expect(checkout).toBeEnabled()
  const balance = await holdNextCloudReply(page, '/billing/balance', {
    body: cloud.scenario.balance,
  })
  await checkout.click()
  await balance.started
  expect(
    cloud.requests.filter((request) => request.path === PURCHASE_PATH),
    'The failed read, retry and hosted preflight must complete before the refusal',
  ).toHaveLength(3)

  await lateQuote.refuse()
  await balance.release()

  const support = page.getByText(
    /can't determine this workspace's tax category/,
  )
  await expect(
    support.or(page.getByRole('heading', { name: 'Stripe Checkout' })),
  ).toBeVisible()
  expect(
    cloud.requests.filter((request) =>
      request.path.startsWith('/billing/topup/checkout'),
    ),
  ).toHaveLength(0)
  await expect(support).toBeVisible()
  await expect(page).toHaveURL(lateQuote.path)
  await expect(checkout).toBeHidden()
})

test('a paid top-up receipt survives a polling tick between two slow reads', async ({
  page,
  cloud,
  signIn,
}) => {
  cloud.scenario.unifiedBillingSettings = true
  cloud.reply('GET', PURCHASE_PATH, () => purchase('processing'))
  await page.clock.install()
  await signIn(
    entryPath('top-up', { amount_cents: '2500', purchase: 'tpp_e2e' }),
  )
  await expect(
    page.getByRole('heading', { name: "We couldn't confirm your payment" }),
  ).toBeVisible()
  const pay = page.getByRole('button', { name: 'Pay', exact: true })
  await expect(pay).toBeHidden()
  cloud.reply('GET', PURCHASE_PATH, () => purchase('paid', 'op_bound'))
  cloud.scenario.operations.op_bound = {
    ...succeededOperation('op_bound'),
    amount_charged_cents: 2716,
    credits_added: 5275,
  }
  const status = await holdNextCloudReply(page, '/billing/status', {
    body: cloud.scenario.status,
  })
  const operation = await holdNextCloudReply(page, '/billing/ops/op_bound', {
    body: cloud.scenario.operations.op_bound,
  })

  await page.clock.fastForward(30_000)
  await status.started
  await page.clock.fastForward(16_000)
  await status.release()
  await operation.started
  await page.clock.fastForward(16_000)
  const response = await operation.release()
  expect(
    response?.status(),
    'The next polling tick must not abort the bound operation',
  ).toBe(200)

  const receipt = page.getByTestId('checkout-ending-receipt')
  await expect(receipt).toContainText('Amount paid$27.16')
  await expect(receipt).toContainText('+5,275')
  await expect(pay).toBeHidden()
  expect(interactiveTopups(cloud)).toHaveLength(0)
})

test('a failed status read with a previous receipt retries the processing purchase', async ({
  page,
  cloud,
  signIn,
}) => {
  cloud.scenario.unifiedBillingSettings = true
  cloud.scenario.operations.op_topup = {
    ...succeededOperation('op_topup'),
    amount_charged_cents: 2500,
    credits_added: 5275,
  }
  await page.clock.install()
  await signIn(entryPath('top-up', { amount_cents: '2500' }))
  await payWithMastercard(page)
  const receipt = page.getByTestId('checkout-ending-receipt')
  await expect(receipt).toContainText('Amount paid$25.00')

  let paid = false
  cloud.reply('GET', PURCHASE_PATH, () =>
    purchase(paid ? 'paid' : 'processing', 'op_expected'),
  )
  let statusReads = 0
  cloud.reply('GET', '/billing/status', () => {
    statusReads += 1
    return statusReads === 1
      ? { status: 503, body: { error: 'unavailable' } }
      : { body: cloud.scenario.status }
  })
  await page.goto(
    entryPath('top-up', { amount_cents: '2500', purchase: 'tpp_e2e' }),
  )
  await expect(
    page.getByRole('heading', { name: "We couldn't confirm your payment" }),
  ).toBeVisible()
  await expect(receipt).toBeHidden()
  await expect(
    page.getByRole('button', { name: 'Pay', exact: true }),
  ).toBeHidden()

  paid = true
  cloud.scenario.operations.op_expected = {
    ...succeededOperation('op_expected'),
    amount_charged_cents: 2716,
    credits_added: 5275,
  }
  await page.clock.fastForward(30_000)
  await expect(receipt).toContainText('Amount paid$27.16')
  expect(interactiveTopups(cloud)).toHaveLength(1)
})

test('a Cloud purchase link pays through its purchase, and a reload while the payment is unresolved follows it and offers no second Pay', async ({
  page,
  cloud,
  signIn,
}) => {
  cloud.scenario.unifiedBillingSettings = true
  let attempt: string | undefined
  cloud.reply('GET', PURCHASE_PATH, () =>
    purchase(attempt === undefined ? 'open' : 'processing', attempt),
  )
  cloud.reply('POST', '/billing/topup/interactive', () => {
    attempt = 'op_topup'
    cloud.scenario.operations.op_topup = processingOperation('op_topup')
    return {
      body: {
        amount_cents: 2500,
        billing_op_id: 'op_topup',
        status: 'pending',
        topup_id: 'op_topup',
      },
    }
  })
  await signIn(
    entryPath('top-up', { amount_cents: '2500', purchase: 'tpp_e2e' }),
  )

  await payWithMastercard(page)
  await expect
    .poll(() => interactiveTopup(cloud))
    .toMatchObject({
      body: {
        purchase_id: 'tpp_e2e',
        saved_payment_method_id: 'pm_e2e_mastercard',
      },
    })

  await page.reload()

  await expect(page.getByRole('status')).toContainText(
    'This payment is already processing',
  )
  await expect(
    page.getByRole('button', { name: 'Pay', exact: true }),
  ).toBeDisabled()
  expect(interactiveTopups(cloud)).toHaveLength(1)
})

for (const { name, reply } of [
  {
    name: 'a newer Continue replaced',
    reply: () => purchase('superseded'),
  },
  {
    name: 'another account opened',
    reply: () => ({
      status: 404,
      body: { code: 'PURCHASE_NOT_FOUND', message: 'purchase not found' },
    }),
  },
]) {
  test(`a Cloud purchase link that ${name} offers no Pay`, async ({
    page,
    cloud,
    signIn,
  }) => {
    cloud.scenario.unifiedBillingSettings = true
    cloud.reply('GET', PURCHASE_PATH, reply)
    await signIn(
      entryPath('top-up', { amount_cents: '2500', purchase: 'tpp_e2e' }),
    )

    await expect(
      page.getByRole('heading', { name: 'Checkout not available' }),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Pay', exact: true }),
    ).toHaveCount(0)
    expect(interactiveTopups(cloud)).toHaveLength(0)
  })
}

for (const { name, query } of [
  { name: 'without auto top-up', query: {} },
  { name: 'with auto top-up', query: AUTO_TOP_UP },
]) {
  test(`a stale Cloud purchase link ${name} on a workspace with no payment configuration refuses, and opens no unbound hosted checkout`, async ({
    page,
    cloud,
    signIn,
  }) => {
    cloud.scenario.unifiedBillingSettings = true
    const { payment_method_configuration_id: _, ...unconfigured } =
      cloud.scenario.topupQuote
    cloud.scenario.topupQuote = unconfigured
    cloud.reply('GET', PURCHASE_PATH, () => purchase('open'))
    await signIn(
      entryPath('top-up', {
        amount_cents: '2500',
        purchase: 'tpp_e2e',
        ...query,
      }),
    )

    await expect(
      page.getByRole('heading', { name: 'Checkout not available' }),
    ).toBeVisible()
    await expect(
      page.getByText(/Start Add credits again in Comfy/),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Pay', exact: true }),
    ).toHaveCount(0)
    expect(
      cloud.requests.filter((request) =>
        request.path.startsWith('/billing/topup/checkout'),
      ),
    ).toHaveLength(0)
    expect(interactiveTopups(cloud)).toHaveLength(0)
  })
}

test('a new card’s bank check returns to its purchase, which the page recovers with operation storage refused, offering no second Pay', async ({
  page,
  cloud,
  signIn,
}) => {
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key.startsWith('comfy:billing:operation'))
        throw new DOMException('refused', 'QuotaExceededError')
      setItem.call(this, key, value)
    }
  })
  cloud.scenario.unifiedBillingSettings = true
  cloud.scenario.paymentMethods = []
  let paid = false
  cloud.reply('GET', PURCHASE_PATH, () =>
    paid ? purchase('paid', 'op_topup') : purchase('open'),
  )
  await signIn(
    entryPath('top-up', { amount_cents: '2500', purchase: 'tpp_e2e' }),
  )

  await page.getByRole('button', { name: 'Pay', exact: true }).click()
  await expect.poll(() => interactiveTopup(cloud)).toBeDefined()
  const sent = interactiveTopup(cloud)
  expect(sent).toMatchObject({
    body: {
      purchase_id: 'tpp_e2e',
      confirmation_token: 'ctok_e2e_fake',
      return_url: expect.stringContaining('purchase=tpp_e2e'),
    },
  })
  const body = cloud.requests.find(
    (request) => request.path === '/billing/topup/interactive',
  )?.body
  const returnUrl =
    typeof body === 'object' && body !== null && 'return_url' in body
      ? String(body.return_url)
      : ''

  paid = true
  cloud.scenario.operations.op_topup = succeededOperation('op_topup')
  await page.goto(returnUrl)

  await expect(
    page.getByRole('heading', { name: 'Already completed' }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Pay', exact: true }),
  ).toHaveCount(0)
  expect(interactiveTopups(cloud)).toHaveLength(1)
})

test('a $25 top-up blocked by a 26-cent invoice carry offers Stripe Checkout at the original price', async ({
  page,
  cloud,
  signIn,
}) => {
  cloud.scenario.unifiedBillingSettings = true
  let attempted = false
  const checkoutUrl =
    'https://checkout.stripe.com/c/pay/cs_test_carried_balance'
  await page.route(checkoutUrl, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Pay $25.00</h1>' }),
  )
  cloud.reply('GET', PURCHASE_PATH, () =>
    purchase('open', attempted ? 'op_topup' : undefined),
  )
  cloud.reply('POST', '/billing/topup/interactive', () => {
    attempted = true
    cloud.scenario.operations.op_topup = {
      ...pendingOperation('op_topup'),
      status: 'failed',
      error_message: 'topup_carried_invoice_balance',
      retryable: false,
      topup_checkout_recovery: { amount_cents: 2500, currency: 'usd' },
      topup_purchase_amount: { amount_cents: 2500, currency: 'usd' },
      completed_at: new Date().toISOString(),
    }
    return {
      body: {
        amount_cents: 2500,
        billing_op_id: 'op_topup',
        status: 'pending',
        topup_id: 'op_topup',
      },
    }
  })
  const recoveryPath = '/billing/topup/checkout/recover'
  let checkoutCreated = false
  cloud.reply('POST', recoveryPath, () => {
    if (!checkoutCreated) {
      checkoutCreated = true
      return {
        status: 503,
        body: { code: 'TOPUP_CHECKOUT_UNAVAILABLE', message: 'retry' },
      }
    }
    return {
      body: {
        checkout_url: checkoutUrl,
        session_id: 'cs_test_carried_balance',
      },
    }
  })
  await signIn(
    entryPath('top-up', { amount_cents: '2500', purchase: 'tpp_e2e' }),
  )
  await payWithMastercard(page)

  const fallback = page.getByRole('button', {
    name: 'Continue to Stripe Checkout',
  })
  await expect(fallback).toBeEnabled()
  await expect(page.getByRole('status')).toContainText('did not charge you')
  await expect(
    page.getByRole('button', { name: 'Pay', exact: true }),
  ).toHaveCount(0)
  expect(
    cloud.requests.filter(({ path }) =>
      path.startsWith('/billing/topup/checkout'),
    ),
  ).toHaveLength(0)

  await fallback.click()
  await expect.poll(() => checkoutCreated).toBe(true)
  await expect(fallback).toBeEnabled()
  await page.reload()
  await expect(fallback).toBeEnabled()
  await fallback.click()
  await expect(page).toHaveURL(checkoutUrl)
  await expect(page.getByRole('heading', { name: 'Pay $25.00' })).toBeVisible()
  const hosted = cloud.requests.filter(({ path }) => path === recoveryPath)
  expect(hosted).toHaveLength(2)
  expect(hosted[0]?.body).toMatchObject({
    amount_cents: 2500,
    purchase_id: 'tpp_e2e',
    expected_billing_op_id: 'op_topup',
  })
  expect(hosted[1]?.body).toEqual(hosted[0]?.body)
  expect(interactiveTopups(cloud)).toHaveLength(1)
})

test('a Pay Cloud ended unpaid under its key says nothing was charged, and the same card pays again under a new key', async ({
  page,
  cloud,
  signIn,
}) => {
  cloud.scenario.unifiedBillingSettings = true
  let answered = 0
  cloud.reply('POST', '/billing/topup/interactive', () => {
    answered += 1
    if (answered === 1)
      return {
        status: 409,
        body: {
          code: 'PREVIOUS_OPERATION_FAILED',
          message: 'previous top-up failed; use a new idempotency key to retry',
        },
      }
    cloud.scenario.operations.op_topup = succeededOperation('op_topup')
    return {
      body: {
        amount_cents: 2500,
        billing_op_id: 'op_topup',
        status: 'pending',
        topup_id: 'op_topup',
      },
    }
  })
  await signIn(entryPath('top-up', { amount_cents: '2500' }))

  await payWithMastercard(page)

  await expect(page.getByRole('alert')).toContainText(
    'Your payment didn’t go through, so nothing was charged. Please try again.',
  )
  const pay = page.getByRole('button', { name: 'Pay', exact: true })
  await expect(pay).toBeEnabled()
  await pay.click()

  await expect.poll(() => interactiveTopups(cloud)).toHaveLength(2)
  const [first, retry] = cloud.requests
    .filter((request) => request.path === '/billing/topup/interactive')
    .map((request) => request.body)
  expect(retry).toMatchObject({ saved_payment_method_id: 'pm_e2e_mastercard' })
  expect(idempotencyKeyOf(retry)).toBeTruthy()
  expect(idempotencyKeyOf(retry)).not.toBe(idempotencyKeyOf(first))
})

function idempotencyKeyOf(body: unknown): string | undefined {
  return typeof body === 'object' && body !== null && 'idempotency_key' in body
    ? String(body.idempotency_key)
    : undefined
}
