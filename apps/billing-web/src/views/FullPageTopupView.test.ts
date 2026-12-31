import type {
  AutoReloadSettings,
  AutoTopUpReader,
  BillingOperationReceipt,
  BillingOperationState,
  BillingResult,
  FailedBillingOperation,
  PendingBillingOperation,
  SavedPaymentMethod,
  SucceededBillingOperation,
  TopupPurchaseResult,
  TopupPurchaseState,
  TopupQuoteResult,
  TopupResult,
} from '@comfyorg/account-core/billing'
import {
  OPERATION_POLL_BUDGET,
  OPERATION_POLL_TIMING,
  readBillingErrorCode,
} from '@comfyorg/account-core/billing'
import type { AccountCredential } from '@comfyorg/account-core/session'
import { BILLING_CLIENT_KEY } from '@comfyorg/account-ui/billing'
import { parseBillingEntry } from '@comfyorg/billing-contract'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { assert } from 'vitest'
import type { VNode } from 'vue'
import { nextTick } from 'vue'

import { provideWebSessionCloudRead } from '@/config/checkoutUi'
import { recordBillingEntry } from '@/entry/billingEntry'
import { createBillingI18n } from '@/i18n'
import { AUTO_TOP_UP_SETTINGS_KEY } from '@/session/autoTopUpSettings'
import type {
  FakeBillingClient,
  FakeBillingClientOptions,
} from '@/test/fakeBillingClient'
import {
  challengedPendingOperation,
  createFakeBillingClient,
  failedOperation,
  hostedPendingOperation,
  pendingOperation,
  succeededOperation,
  unresolvedOperation,
} from '@/test/fakeBillingClient'
import { trackedBillingEvents } from '@/test/trackedBillingEvents'
import FullPageTopupView from '@/views/FullPageTopupView.vue'

vi.mock<unknown>(import('@/config/env'), () => ({
  BILLING_WEB_ENV: 'test',
  CLOUD_BASE_URL: 'https://testcloud.comfy.org',
  PLATFORM_BASE_URL: 'https://testplatform.comfy.org',
}))

const stripeKey = vi.hoisted(() => ({
  read: (): Promise<string | undefined> => Promise.resolve('pk_test_example'),
}))

vi.mock(import('@/config/stripeKey'), async () => {
  const { ref } = await import('vue')
  return {
    awaitBillingWebStripeKey: () => stripeKey.read(),
    useBillingWebStripeKey: () => ref('pk_test_example'),
  }
})

const form = vi.hoisted(() => ({
  mounts: 0,
  payOnce: undefined as boolean | undefined,
  savesCardOffSession: (): boolean | undefined => undefined,
  configuration: undefined as string | undefined,
  emit: (() => {}) as (event: string, ...payload: unknown[]) => void,
}))

vi.mock<unknown>(import('@comfyorg/account-ui/billing/stripe'), async () => {
  const { h } = await import('vue')
  return {
    StripePaymentForm: {
      name: 'StripePaymentForm',
      props: {
        canSubmit: { type: Boolean, default: true },
        isLoading: { type: Boolean, default: false },
        payOnce: { type: Boolean, default: false },
        savesCardOffSession: { type: Boolean, default: false },
        paymentMethodConfigurationId: { type: String, default: '' },
      },
      emits: ['confirm', 'phase'],
      setup(
        props: {
          canSubmit: boolean
          isLoading: boolean
          payOnce: boolean
          savesCardOffSession: boolean
          paymentMethodConfigurationId: string
        },
        {
          emit,
          slots,
        }: {
          emit: (event: string, ...payload: unknown[]) => void
          slots: { submit?: (slotProps: Record<string, unknown>) => VNode[] }
        },
      ) {
        form.mounts += 1
        form.emit = emit
        form.payOnce = props.payOnce
        form.savesCardOffSession = () => props.savesCardOffSession
        form.configuration = props.paymentMethodConfigurationId
        return () =>
          h(
            'div',
            slots.submit?.({
              disabled: !props.canSubmit,
              loading: props.isLoading,
            }),
          )
      },
    },
  }
})

vi.mock(import('@/session/stripeChallengePort'), () => ({
  createDeferredStripeChallengePort: () => ({
    handleNextAction: async () => ({}),
    leavesPage: async () => false,
  }),
}))

vi.mock(import('@/entry/workspaceBinding'), () => ({
  boundWorkspaceId: () => undefined,
  bindEntryWorkspace: () => false,
}))

const SESSION: AccountCredential = {
  token: 'jwt-1',
  permissions: [],
  expiresAt: Date.now() + 3_600_000,
  uid: 'uid-1',
  workspace: { id: 'ws-team', name: 'Acme Team', type: 'team' },
  role: 'owner',
}

vi.mock(import('@/session/billingWebSession'), async () => {
  const { computed } = await import('vue')
  return {
    useBillingWebSession: () => ({
      phase: computed(() => 'authenticated' as const),
      user: computed(() => null),
      session: computed(() => SESSION),
      failure: computed(() => undefined),
    }),
  }
})

const TOPUP_PATH =
  '/v1/top-up?product=comfyui&return_to=comfyui_workspace&amount_cents=2500'

const QUOTED: TopupQuoteResult = {
  status: 'ok',
  value: {
    amountCents: 2500,
    credits: 5275,
    expiresAt: '2027-09-30T12:00:00.000Z',
  },
}

function renderTopup(
  options: FakeBillingClientOptions = {},
  path = TOPUP_PATH,
  arrange: (fake: FakeBillingClient) => void = () => {},
  settingsReader?: AutoTopUpReader,
) {
  recordBillingEntry(parseBillingEntry(path))
  const fake = createFakeBillingClient({
    capabilities: { can_top_up: true },
    topupQuote: QUOTED,
    ...options,
  })
  arrange(fake)
  render(FullPageTopupView, {
    global: {
      plugins: [createBillingI18n()],
      provide: {
        [BILLING_CLIENT_KEY]: fake.client,
        ...(settingsReader && { [AUTO_TOP_UP_SETTINGS_KEY]: settingsReader }),
      },
    },
  })
  return fake
}

function settledTopup(
  receipt: BillingOperationReceipt,
): SucceededBillingOperation {
  return {
    ...succeededOperation('op_topup'),
    phase: 'succeeded',
    kind: 'topup',
    receipt,
  }
}

const payButton = () => screen.getByRole('button', { name: 'Pay' })

const ABOVE_LIMIT_COPY =
  "This amount is above your workspace's top-up limit. Nothing has been charged. Choose a smaller amount, or contact support to raise your limit."

const ABOVE_LIMIT_SERVER_REFUSAL = {
  status: 'error',
  code: 'INVALID_AMOUNT',
  details: { reason: 'above_max' },
  httpStatus: 400,
  serverCode: readBillingErrorCode({
    code: 'INVALID_AMOUNT',
    message: "Amount is above this workspace's top-up limit.",
  }),
  serverMessage: "Amount is above this workspace's top-up limit.",
} as const

let featureReader = 0

function serveFeatures(read: () => Promise<Response | undefined>) {
  const uid = `uid-features-${++featureReader}`
  provideWebSessionCloudRead(() => ({ uid, read }))
}

const unifiedBillingSettings = (on: boolean) => async () =>
  new Response(JSON.stringify({ unified_billing_settings: on }))

beforeEach(() => {
  serveFeatures(unifiedBillingSettings(true))
})

afterEach(() => {
  sessionStorage.clear()
  stripeKey.read = () => Promise.resolve('pk_test_example')
})

describe('FullPageTopupView', () => {
  it('reviews tax at Stripe Checkout and keeps the top-up amount before tax', async () => {
    const fake = renderTopup({
      topupQuote: {
        status: 'ok',
        value: { ...QUOTED.value, hostedCheckoutRequired: true },
      },
    })
    const url = 'https://checkout.stripe.com/c/pay/cs_test_tax'
    const hosted = vi
      .spyOn(fake.client.topup, 'createHostedTopupCheckout')
      .mockResolvedValue({ status: 'ok', url })
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    const next = await screen.findByRole('button', {
      name: 'Continue to Stripe Checkout',
    })
    const summary = screen.getByRole('region', { name: 'Order summary' })
    expect(summary).toHaveTextContent('5,275 credits')
    expect(summary).toHaveTextContent('Credits$25.00')
    expect(summary).toHaveTextContent('TaxShown at checkout')
    expect(summary).toHaveTextContent('Total due today$25.00 + tax')
    expect(
      screen.queryByRole('button', { name: 'Pay' }),
    ).not.toBeInTheDocument()
    await userEvent.click(next)
    expect(hosted).toHaveBeenCalledExactlyOnceWith({
      amountCents: 2500,
      returnUrl: expect.any(String),
      signal: expect.any(AbortSignal),
    })
    expect(assign).toHaveBeenCalledWith(url)
  })

  it('reports the back arrow and goes back to the product', async () => {
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    const sent = trackedBillingEvents()
    renderTopup()
    await screen.findByText('Add credits · Acme Team')

    await userEvent.click(screen.getByRole('button', { name: 'Back' }))

    expect(assign).toHaveBeenCalledExactlyOnceWith(
      'https://testcloud.comfy.org/?workspace=ws-team',
    )
    expect(sent()).toStrictEqual([
      {
        operation: 'web_return',
        stage: 'clicked',
        outcome: 'pending',
        control: 'back',
      },
    ])
  })

  it('265-4362: quotes the link amount and leads with the credits the server quotes, with no promo entry', async () => {
    const fake = renderTopup()

    expect(
      await screen.findByText('Add credits · Acme Team'),
    ).toBeInTheDocument()
    const summary = screen.getByRole('region', { name: 'Order summary' })
    expect(summary).toHaveTextContent('5,275 credits')
    expect(summary).toHaveTextContent('Credits$25.00')
    expect(summary).toHaveTextContent('Expire September 30, 2027')
    expect(summary).toHaveTextContent('Total due today$25.00')
    expect(
      screen.queryByRole('button', { name: 'Add promo code' }),
    ).not.toBeInTheDocument()
    expect(fake.quoteTopup).toHaveBeenCalledWith({ amountCents: 2500 })
    expect(payButton()).toBeEnabled()
  })

  it('names the default card the top-up charges, with no card form or picker', async () => {
    const fake = renderTopup({
      paymentMethods: {
        status: 'ok',
        value: [
          {
            id: 'pm_visa',
            type: 'card',
            brand: 'visa',
            last4: '3184',
            is_default: true,
          },
          {
            id: 'pm_mc',
            type: 'card',
            brand: 'mastercard',
            last4: '4402',
            is_default: false,
          },
        ],
      },
    })
    await screen.findByText('Add credits · Acme Team')

    expect(
      screen.getByRole('heading', { name: 'Payment method' }),
    ).toBeInTheDocument()
    expect(screen.getByText('visa')).toBeInTheDocument()
    expect(screen.getByText('·· 3184')).toBeInTheDocument()
    expect(screen.queryByText('·· 4402')).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()

    await userEvent.click(payButton())

    expect(fake.createTopupCheckout).toHaveBeenCalledOnce()
  })

  it('opens a payable top-up while the saved-methods read is still out, and names no card yet', async () => {
    const fake = renderTopup({}, TOPUP_PATH, (fake) =>
      fake.readPaymentMethods.mockImplementation(() => new Promise(() => {})),
    )
    await screen.findByText('Add credits · Acme Team')

    expect(payButton()).toBeEnabled()
    expect(
      screen.queryByRole('heading', { name: 'Payment method' }),
    ).not.toBeInTheDocument()

    await userEvent.click(payButton())

    expect(fake.createTopupCheckout).toHaveBeenCalledOnce()
  })

  it('names no card after a failed read, even one an earlier read cached', async () => {
    renderTopup({
      paymentMethods: { status: 'error', code: 'REQUEST_FAILED' },
      cachedPaymentMethods: [
        {
          id: 'pm_visa',
          type: 'card',
          brand: 'visa',
          last4: '3184',
          is_default: true,
        },
      ],
    })
    await screen.findByText('Add credits · Acme Team')

    expect(payButton()).toBeEnabled()
    expect(screen.queryByText('·· 3184')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Payment method' }),
    ).not.toBeInTheDocument()
  })

  it('77-3783: a Pay that goes through counts the credits the server added', async () => {
    const settled = settledTopup({
      amountChargedCents: 2500,
      creditsAdded: 5275,
    })
    const fake = renderTopup({
      topup: { status: 'ok', operation: settled, creditsReconciled: true },
    })
    await screen.findByText('Add credits · Acme Team')

    await userEvent.click(payButton())

    expect(
      await screen.findByRole('heading', { name: '5,275 credits added' }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('checkout-ending-receipt')).toHaveTextContent(
      'Added+5,275Amount paid$25.00',
    )
    expect(fake.createTopupCheckout).toHaveBeenCalledOnce()
  })

  it('charges only once the Stripe key is known, so the bank check can run on this page', async () => {
    let releaseKey: (key: string) => void = () => {}
    stripeKey.read = () =>
      new Promise((resolve) => {
        releaseKey = resolve
      })
    const fake = renderTopup({
      topup: {
        status: 'ok',
        operation: settledTopup({ amountChargedCents: 2500 }),
        creditsReconciled: true,
      },
    })
    await screen.findByText('Add credits · Acme Team')

    await userEvent.click(payButton())

    expect(fake.createTopupCheckout).not.toHaveBeenCalled()
    releaseKey('pk_test_example')
    await vi.waitFor(() =>
      expect(fake.createTopupCheckout).toHaveBeenCalledOnce(),
    )
  })

  it('keeps the form with the decline card when the bank refuses the charge', async () => {
    renderTopup({
      topup: {
        status: 'declined',
        operation: {
          ...failedOperation('insufficient_funds', 'op_topup'),
          phase: 'failed',
          declineReason: 'insufficient_funds',
          retryable: true,
        },
      },
    })
    await screen.findByText('Add credits · Acme Team')

    await userEvent.click(payButton())

    expect(await screen.findByText('Payment declined')).toBeInTheDocument()
    expect(payButton()).toBeInTheDocument()
  })

  it('is Checkout not available when the server refuses a top-up for this workspace', async () => {
    renderTopup({
      capabilities: { can_top_up: false },
      denials: { can_top_up: 'not_workspace_owner' },
    })

    expect(
      await screen.findByRole('heading', { name: 'Checkout not available' }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('checkout-ending-code')).toHaveTextContent(
      'NOT_WORKSPACE_OWNER',
    )
  })

  it('cannot load a quote the server will not give, and says so without a form', async () => {
    renderTopup({ topupQuote: { status: 'error', code: 'NOT_AVAILABLE' } })

    expect(
      await screen.findByRole('heading', {
        name: "Couldn't load your checkout",
      }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('checkout-ending-code')).toHaveTextContent(
      'NOT_AVAILABLE',
    )
  })

  it('ends an above-limit quote with guidance to choose a smaller amount', async () => {
    const user = userEvent.setup()
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    const fake = renderTopup({
      topupQuote: ABOVE_LIMIT_SERVER_REFUSAL,
    })

    expect(
      await screen.findByRole('heading', { name: 'Amount above limit' }),
    ).toBeVisible()
    expect(screen.getByText(ABOVE_LIMIT_COPY)).toBeVisible()
    expect(screen.getByTestId('checkout-ending-code')).toHaveTextContent(
      'INVALID_AMOUNT',
    )
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Pay' })).toBeNull()
    expect(fake.createTopupCheckout).not.toHaveBeenCalled()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Add credits' }))

    expect(assign).toHaveBeenCalledWith(
      'https://testplatform.comfy.org/settings/billing?workspace=ws-team',
    )
  })

  it.for<{ name: string; result: TopupQuoteResult }>([
    {
      name: 'below-minimum',
      result: { status: 'error', code: 'INVALID_AMOUNT' },
    },
    {
      name: 'part-dollar',
      result: {
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 400,
        serverCode: readBillingErrorCode({
          code: 'INVALID_AMOUNT',
          message: 'Amount must be whole dollars.',
        }),
        serverMessage: 'Amount must be whole dollars.',
      },
    },
  ])('keeps the existing $name quote failure', async ({ result }) => {
    renderTopup({ topupQuote: result })

    expect(
      await screen.findByRole('heading', {
        name: "Couldn't load your checkout",
      }),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
    expect(screen.queryByText(ABOVE_LIMIT_COPY)).toBeNull()
  })

  it.for([
    { name: 'no amount', query: '' },
    { name: 'an unreadable amount', query: '&amount_cents=12.50' },
  ])(
    '769-15773: a top-up link with $name is not valid and sends the customer to add credits on Platform Billing',
    async ({ query }) => {
      const assign = vi
        .spyOn(window.location, 'assign')
        .mockImplementation(() => {})
      const fake = renderTopup(
        {},
        `/v1/top-up?product=comfyui&return_to=comfyui_workspace${query}`,
      )

      expect(
        await screen.findByRole('heading', { name: "This link isn't valid" }),
      ).toBeInTheDocument()
      expect(
        screen.getByText(
          "The amount in your link isn't valid. Nothing has been charged. Choose an amount in your billing settings.",
        ),
      ).toBeInTheDocument()
      expect(screen.getByTestId('checkout-ending-code')).toHaveTextContent(
        'CHECKOUT_LINK_INVALID',
      )
      expect(
        screen.getByRole('link', { name: 'Contact support' }),
      ).toBeInTheDocument()
      expect(fake.quoteTopup).not.toHaveBeenCalled()

      await userEvent.click(screen.getByRole('button', { name: 'Add credits' }))

      expect(assign).toHaveBeenCalledWith(
        'https://testplatform.comfy.org/settings/billing?workspace=ws-team',
      )
    },
  )

  it('410-5225: a revisit after the top-up went through is Already completed, never a second form', async () => {
    renderTopup({
      recover: {
        status: 'ok',
        value: settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
      },
    })

    expect(
      await screen.findByRole('heading', { name: 'Already completed' }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('checkout-ending-receipt')).toHaveTextContent(
      'Added+5,275Amount paid$25.00',
    )
    expect(
      screen.queryByRole('button', { name: 'Pay' }),
    ).not.toBeInTheDocument()
  })
})

const PAYS_ONCE: TopupQuoteResult = {
  status: 'ok',
  value: {
    amountCents: 2500,
    credits: 5275,
    expiresAt: '2027-09-30T12:00:00.000Z',
    paymentMethodConfigurationId: 'pmc_topup',
  },
}

const HOSTED_QUOTE: TopupQuoteResult = {
  status: 'ok',
  value: { ...PAYS_ONCE.value, hostedCheckoutRequired: true },
}

const VISA: SavedPaymentMethod = {
  id: 'pm_visa',
  type: 'card',
  brand: 'visa',
  last4: '3184',
  is_default: false,
}

const MASTERCARD: SavedPaymentMethod = {
  id: 'pm_mc',
  type: 'card',
  brand: 'mastercard',
  last4: '4402',
  is_default: false,
}

const ALIPAY: SavedPaymentMethod = {
  id: 'pm_alipay',
  type: 'alipay',
  is_default: true,
}

const tab = (name: 'Saved' | 'Add new payment') =>
  screen.getByRole('tab', { name })

const savedPicker = () =>
  screen.getByRole('combobox', { name: 'Choose a saved payment method' })

const SUCCEEDED: TopupResult = {
  status: 'ok',
  operation: settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
  creditsReconciled: true,
}

const NO_ANSWER: TopupResult = {
  status: 'error',
  code: 'REQUEST_FAILED',
  httpStatus: 503,
}

const PREVIOUS_ATTEMPT_FAILED: TopupResult = {
  status: 'error',
  code: 'CONFLICT',
  httpStatus: 409,
  serverCode: readBillingErrorCode({
    code: 'PREVIOUS_OPERATION_FAILED',
    message: 'previous top-up failed; use a new idempotency key to retry',
  }),
  serverMessage: 'previous top-up failed; use a new idempotency key to retry',
}

const PREVIOUS_ATTEMPT_FAILED_COPY =
  'Your payment didn’t go through, so nothing was charged. Please try again.'

const topupInFlight = (
  facts: Partial<
    Pick<PendingBillingOperation, 'authenticationState' | 'serverPhase'>
  >,
): PendingBillingOperation => ({
  ...pendingOperation('op_topup'),
  kind: 'topup',
  ...facts,
})

function readyCardForm() {
  form.emit('phase', { phase: 'payment_element_ready', element: 'payment' })
}

describe('FullPageTopupView paying once', () => {
  beforeEach(() => {
    form.mounts = 0
  })

  it.for<{ name: string; result: TopupResult; copy: string }>([
    {
      name: 'above-limit',
      result: ABOVE_LIMIT_SERVER_REFUSAL,
      copy: ABOVE_LIMIT_COPY,
    },
    {
      name: 'below-minimum',
      result: { status: 'error', code: 'INVALID_AMOUNT' },
      copy: 'Something went wrong. Please try again.',
    },
    {
      name: 'part-dollar',
      result: {
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 400,
        serverCode: readBillingErrorCode({
          code: 'INVALID_AMOUNT',
          message: 'Amount must be whole dollars.',
        }),
        serverMessage: 'Amount must be whole dollars.',
      },
      copy: 'Amount must be whole dollars.',
    },
  ])('shows the $name Pay refusal inline', async ({ result, copy }) => {
    const user = userEvent.setup()
    renderTopup({
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [VISA] },
      topup: result,
    })
    await screen.findByText('Add credits · Acme Team')

    await user.click(payButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(copy)
    expect(payButton()).toBeEnabled()
    expect(screen.queryByTestId('checkout-ending')).toBeNull()
  })

  it('pays with the saved card the customer picks, though none is the invoice default, and offers only cards', async () => {
    const fake = renderTopup({
      topupQuote: PAYS_ONCE,
      topup: SUCCEEDED,
      paymentMethods: { status: 'ok', value: [ALIPAY, VISA, MASTERCARD] },
    })
    await screen.findByText('Add credits · Acme Team')

    expect(tab('Saved')).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(savedPicker())
    expect(
      screen.queryByRole('option', { name: /Alipay/ }),
    ).not.toBeInTheDocument()
    await userEvent.click(await screen.findByRole('option', { name: /4402/ }))
    await userEvent.click(payButton())

    await waitFor(() =>
      expect(fake.createInteractiveTopup).toHaveBeenCalledOnce(),
    )
    const [request] = fake.createInteractiveTopup.mock.calls[0]
    expect(request).toMatchObject({
      amountCents: 2500,
      payment: { savedPaymentMethodId: 'pm_mc' },
    })
    expect(request.payment).not.toHaveProperty('confirmationToken')
    expect(fake.createTopupCheckout).not.toHaveBeenCalled()
    expect(
      await screen.findByRole('heading', { name: '5,275 credits added' }),
    ).toBeInTheDocument()
  })

  it('pays once with a new card on the quoted configuration and comes back to the same workspace and amount', async () => {
    const fake = renderTopup({
      topupQuote: PAYS_ONCE,
      topup: SUCCEEDED,
      paymentMethods: { status: 'ok', value: [] },
    })
    await screen.findByText('Add credits · Acme Team')
    readyCardForm()

    expect(form.payOnce).toBe(true)
    expect(form.configuration).toBe('pmc_topup')
    form.emit('confirm', 'ctoken_1', 'card')

    await waitFor(() =>
      expect(fake.createInteractiveTopup).toHaveBeenCalledOnce(),
    )
    const { payment } = fake.createInteractiveTopup.mock.calls[0][0]
    expect(payment).not.toHaveProperty('savedPaymentMethodId')
    expect(payment).toMatchObject({ confirmationToken: 'ctoken_1' })
    assert('returnUrl' in payment)
    const back = new URL(payment.returnUrl)
    expect(back.pathname).toBe('/v1/top-up')
    expect(back.searchParams.get('amount_cents')).toBe('2500')
    expect(back.searchParams.get('workspace')).toBe('ws-team')
    expect(fake.createTopupCheckout).not.toHaveBeenCalled()
  })

  it('sends nothing for a new method that is not a card, and says a card is needed', async () => {
    const fake = renderTopup({
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [] },
    })
    await screen.findByText('Add credits · Acme Team')
    readyCardForm()

    form.emit('confirm', 'ctoken_alipay', 'alipay')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Credits can only be paid for with a card.',
    )
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    expect(fake.createTopupCheckout).not.toHaveBeenCalled()
  })

  it('resends the same purchase under the same key until the server answers it, then starts a new one', async () => {
    const fake = renderTopup({
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [VISA, MASTERCARD] },
    })
    fake.createInteractiveTopup
      .mockResolvedValueOnce(NO_ANSWER)
      .mockResolvedValueOnce({
        status: 'declined',
        operation: {
          ...failedOperation('card_declined', 'op_topup'),
          phase: 'failed',
          declineReason: 'card_declined',
          retryable: true,
        },
      })
      .mockResolvedValueOnce(SUCCEEDED)
    await screen.findByText('Add credits · Acme Team')

    await userEvent.click(payButton())
    await waitFor(() => expect(payButton()).toBeEnabled())
    await userEvent.click(payButton())
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Payment declined'),
    )
    await userEvent.click(savedPicker())
    await userEvent.click(await screen.findByRole('option', { name: /4402/ }))
    await userEvent.click(payButton())

    await waitFor(() =>
      expect(fake.createInteractiveTopup).toHaveBeenCalledTimes(3),
    )
    const [first, unresolved, fresh] =
      fake.createInteractiveTopup.mock.calls.map(([request]) => request)
    expect(unresolved.idempotencyKey).toBe(first.idempotencyKey)
    expect(unresolved.payment).toStrictEqual(first.payment)
    expect(fresh.idempotencyKey).not.toBe(first.idempotencyKey)
    expect(fresh.payment).toStrictEqual({ savedPaymentMethodId: 'pm_mc' })
  })

  it('says nothing was charged when the server ended the attempt unpaid, and the same card pays again under a new key', async () => {
    const fake = renderTopup({
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [VISA] },
    })
    fake.createInteractiveTopup
      .mockResolvedValueOnce(PREVIOUS_ATTEMPT_FAILED)
      .mockResolvedValueOnce(SUCCEEDED)
    await screen.findByText('Add credits · Acme Team')

    await userEvent.click(payButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      PREVIOUS_ATTEMPT_FAILED_COPY,
    )
    expect(payButton()).toBeEnabled()
    expect(fake.recover).not.toHaveBeenCalledWith(
      expect.objectContaining({ operation: expect.anything() }),
    )
    await userEvent.click(payButton())

    await waitFor(() =>
      expect(fake.createInteractiveTopup).toHaveBeenCalledTimes(2),
    )
    const [first, next] = fake.createInteractiveTopup.mock.calls.map(
      ([request]) => request,
    )
    expect(next.payment).toStrictEqual(first.payment)
    expect(next.idempotencyKey).not.toBe(first.idempotencyKey)
  })

  it.for<{ name: string; answer: TopupResult }>([
    { name: 'a 503', answer: NO_ANSWER },
    {
      name: 'no response',
      answer: { status: 'error', code: 'REQUEST_FAILED' },
    },
    {
      name: 'a 429',
      answer: { status: 'error', code: 'REQUEST_FAILED', httpStatus: 429 },
    },
    {
      name: 'a 409',
      answer: { status: 'error', code: 'CONFLICT', httpStatus: 409 },
    },
  ])(
    'keeps the page locked with no card while it re-reads a Pay that got $name, so no other card can be chosen',
    async ({ answer }) => {
      const fake = renderTopup({
        topupQuote: PAYS_ONCE,
        paymentMethods: { status: 'ok', value: [VISA, MASTERCARD] },
      })
      fake.createInteractiveTopup.mockResolvedValueOnce(answer)
      await screen.findByText('Add credits · Acme Team')
      fake.recover.mockImplementation(() => new Promise(() => {}))

      await userEvent.click(payButton())

      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: 'Back' }),
        ).not.toBeInTheDocument(),
      )
      expect(payButton()).toBeDisabled()
      expect(payButton()).toHaveAttribute('aria-busy', 'true')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('link', { name: 'Contact support' }),
      ).not.toBeInTheDocument()
      expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
    },
  )

  it('goes back to the form with the card still typed in when the re-read finds nothing charged, and Pay resends it under the same key', async () => {
    const fake = renderTopup({
      topupQuote: PAYS_ONCE,
      topup: SUCCEEDED,
      paymentMethods: { status: 'ok', value: [] },
    })
    fake.createInteractiveTopup.mockResolvedValueOnce(NO_ANSWER)
    await screen.findByText('Add credits · Acme Team')
    readyCardForm()
    const recoversBefore = fake.recover.mock.calls.length

    form.emit('confirm', 'ctoken_1', 'card')
    await waitFor(() =>
      expect(fake.recover.mock.calls.length).toBeGreaterThan(recoversBefore),
    )
    await waitFor(() => expect(payButton()).toBeEnabled())

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(form.mounts).toBe(1)
    form.emit('confirm', 'ctoken_2', 'card')

    expect(
      await screen.findByRole('heading', { name: '5,275 credits added' }),
    ).toBeInTheDocument()
    const [first, resent] = fake.createInteractiveTopup.mock.calls.map(
      ([request]) => request,
    )
    expect(resent).toStrictEqual(first)
  })

  it('offers carried-balance checkout when a timed-out payment later fails', async () => {
    const { fake, purchase } = renderPurchase(purchaseRead('open'))
    purchase.read = purchaseRead('open', 'op_topup')
    fake.createInteractiveTopup.mockResolvedValueOnce({
      status: 'unsettled',
      operation: {
        ...pendingOperation('op_topup'),
        kind: 'topup',
        phase: 'timed_out',
      },
    })
    await screen.findByText('Add credits · Acme Team')
    fake.recover.mockResolvedValue({
      status: 'ok',
      value: {
        ...pendingOperation('op_topup'),
        kind: 'topup',
        phase: 'failed',
        declineReason: 'generic',
        retryable: false,
        hostedCheckoutAmountCents: 2500,
      },
    })

    await userEvent.click(payButton())

    expect(
      await screen.findByRole('button', {
        name: 'Continue to Stripe Checkout',
      }),
    ).toBeEnabled()
    expect(fake.recover).toHaveBeenCalledWith({
      includeSettled: true,
      operation: { id: 'op_topup', kind: 'topup' },
      signal: expect.any(AbortSignal),
    })
  })

  it('keeps an unconfirmed purchase on its key when recovery only finds an earlier settled operation', async () => {
    const fake = renderTopup({
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [VISA, MASTERCARD] },
    })
    fake.createInteractiveTopup
      .mockResolvedValueOnce(NO_ANSWER)
      .mockResolvedValueOnce(SUCCEEDED)
    await screen.findByText('Add credits · Acme Team')
    fake.recover.mockResolvedValue({
      status: 'ok',
      value: failedOperation('card_declined', 'op_earlier'),
    })

    await userEvent.click(payButton())
    await waitFor(() => expect(payButton()).toBeEnabled())

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await userEvent.click(payButton())
    await waitFor(() =>
      expect(fake.createInteractiveTopup).toHaveBeenCalledTimes(2),
    )
    const [first, resent] = fake.createInteractiveTopup.mock.calls.map(
      ([request]) => request,
    )
    expect(resent).toStrictEqual(first)
  })

  it.for<{
    name: string
    found: () => BillingResult<BillingOperationState | undefined>
    heading: string
    code?: string
  }>([
    {
      name: 'went through is Success',
      found: () => ({
        status: 'ok',
        value: settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
      }),
      heading: "You're all set",
    },
    {
      name: 'the bank is still settling is Payment in progress',
      found: () => ({
        status: 'ok',
        value: topupInFlight({
          authenticationState: 'processing',
          serverPhase: 'in_progress',
        }),
      }),
      heading: 'Payment in progress',
      code: 'op_topup',
    },
    {
      name: 'the server parked for a human is We couldn’t confirm your payment',
      found: () => ({
        status: 'ok',
        value: {
          ...unresolvedOperation('reconciliation_needed', 'op_topup'),
          kind: 'topup',
        },
      }),
      heading: "We couldn't confirm your payment",
      code: 'op_topup',
    },
    {
      name: 'cannot be read is We couldn’t confirm your payment',
      found: () => ({ status: 'error', code: 'REQUEST_FAILED' }),
      heading: "We couldn't confirm your payment",
    },
  ])(
    'an unanswered Pay whose re-read $name, with no form',
    async ({ found, heading, code }) => {
      const fake = renderTopup({
        topupQuote: PAYS_ONCE,
        paymentMethods: { status: 'ok', value: [VISA] },
      })
      fake.createInteractiveTopup.mockResolvedValueOnce(NO_ANSWER)
      await screen.findByText('Add credits · Acme Team')
      fake.recover.mockImplementation(async () => found())

      await userEvent.click(payButton())

      expect(
        await screen.findByRole('heading', { name: heading }),
      ).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Pay' }),
      ).not.toBeInTheDocument()
      if (code === undefined)
        expect(
          screen.queryByTestId('checkout-ending-code'),
        ).not.toBeInTheDocument()
      else
        expect(screen.getByTestId('checkout-ending-code')).toHaveTextContent(
          code,
        )
      expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
    },
  )

  it('342-4767: an unanswered Pay whose charge is still processing says it cannot be canceled, then lands on Success', async () => {
    const fake = renderTopup({
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [VISA] },
    })
    fake.createInteractiveTopup.mockResolvedValueOnce(NO_ANSWER)
    await screen.findByText('Add credits · Acme Team')
    fake.recover.mockResolvedValue({
      status: 'ok',
      value: topupInFlight({ authenticationState: 'processing' }),
    })

    await userEvent.click(payButton())

    expect(
      await screen.findByText(
        "This payment is already processing and can't be canceled.",
      ),
    ).toBeInTheDocument()
    expect(payButton()).toBeDisabled()
    expect(
      screen.queryByRole('link', { name: 'Contact support' }),
    ).not.toBeInTheDocument()

    fake.publishOperation(
      settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
    )

    expect(
      await screen.findByRole('heading', { name: "You're all set" }),
    ).toBeInTheDocument()
    expect(screen.getByText('+5,275')).toBeInTheDocument()
    expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
  })

  it('a rate-limited Pay that charged nothing shows the couldn’t-be-processed card and keeps its key', async () => {
    const fake = renderTopup({
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [VISA] },
    })
    fake.createInteractiveTopup
      .mockResolvedValueOnce({
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 429,
      })
      .mockResolvedValueOnce(SUCCEEDED)
    await screen.findByText('Add credits · Acme Team')
    const recoversBefore = fake.recover.mock.calls.length

    await userEvent.click(payButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Payment couldn't be processed",
    )
    expect(fake.recover.mock.calls.length).toBeGreaterThan(recoversBefore)
    expect(
      screen.queryByRole('link', { name: 'Contact support' }),
    ).not.toBeInTheDocument()
    await userEvent.click(payButton())
    await waitFor(() =>
      expect(fake.createInteractiveTopup).toHaveBeenCalledTimes(2),
    )
    const [first, resent] = fake.createInteractiveTopup.mock.calls.map(
      ([request]) => request,
    )
    expect(resent).toStrictEqual(first)
  })

  it.for([
    {
      code: 'TOPUP_RATE_LIMITED',
      httpStatus: 429,
      message:
        'Too many top-ups in a short time. Try again later or contact support.',
    },
    {
      code: 'TOPUP_PURCHASES_PAUSED',
      httpStatus: 403,
      message:
        'Credit purchases are paused right now. Try again later or contact support.',
    },
  ])(
    'a Pay the server refuses with $code shows its sentence and the next Pay is a new purchase',
    async ({ code, httpStatus, message }) => {
      const fake = renderTopup({
        topupQuote: PAYS_ONCE,
        paymentMethods: { status: 'ok', value: [VISA] },
      })
      fake.createInteractiveTopup
        .mockResolvedValueOnce({
          status: 'error',
          code: httpStatus === 403 ? 'ACCESS_DENIED' : 'REQUEST_FAILED',
          httpStatus,
          serverCode: readBillingErrorCode({ code, message }),
          serverMessage: message,
        })
        .mockResolvedValueOnce(SUCCEEDED)
      await screen.findByText('Add credits · Acme Team')
      const recoversBefore = fake.recover.mock.calls.length

      await userEvent.click(payButton())

      expect(await screen.findByRole('alert')).toHaveTextContent(message)
      expect(fake.recover.mock.calls.length).toBe(recoversBefore)
      await userEvent.click(payButton())
      await waitFor(() =>
        expect(fake.createInteractiveTopup).toHaveBeenCalledTimes(2),
      )
      const [first, next] = fake.createInteractiveTopup.mock.calls.map(
        ([request]) => request,
      )
      expect(next).not.toStrictEqual(first)
    },
  )

  it('a Pay refused before sending because purchases are paused says so, not that the account cannot manage billing', async () => {
    const fake = renderTopup({
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [VISA] },
    })
    fake.createInteractiveTopup.mockResolvedValueOnce({
      status: 'error',
      code: 'ACCESS_DENIED',
      denial: 'topup_purchases_paused',
    })
    await screen.findByText('Add credits · Acme Team')

    await userEvent.click(payButton())

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("Buying credits isn't available right now")
    expect(alert).not.toHaveTextContent(
      "This account can't manage billing for that workspace.",
    )
  })

  it('a Pay blocked by a pending operation follows that operation, never a retry card', async () => {
    const fake = renderTopup({
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [VISA] },
    })
    fake.createInteractiveTopup.mockResolvedValueOnce({
      status: 'error',
      code: 'CONFLICT',
      httpStatus: 409,
    })
    await screen.findByText('Add credits · Acme Team')
    fake.recover.mockResolvedValue({
      status: 'ok',
      value: topupInFlight({ authenticationState: 'processing' }),
    })

    await userEvent.click(payButton())

    expect(await screen.findByTestId('checkout-waiting')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(payButton()).toBeDisabled()
    expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
  })

  it('keeps the Payment not verified card on the same form while the lifecycle goes on reading the refused challenge as pending', async () => {
    const fake = renderTopup({
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [VISA] },
    })
    fake.createInteractiveTopup.mockImplementation(() => new Promise(() => {}))
    await screen.findByText('Add credits · Acme Team')
    const refused: PendingBillingOperation = {
      ...topupInFlight({ authenticationState: 'failed_retryable' }),
      awaitedHere: true,
      challenge: { clientSecret: 'cs', status: 'failed' },
    }

    await userEvent.click(payButton())
    fake.publishOperation(refused)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Payment not verified',
    )
    const mounts = form.mounts

    fake.publishOperation({ ...refused, observedAt: refused.observedAt + 1 })
    fake.publishOperation({ ...refused, observedAt: refused.observedAt + 2 })

    await new Promise((resolve) => setTimeout(resolve))

    expect(screen.getByRole('alert')).toHaveTextContent('Payment not verified')
    expect(form.mounts).toBe(mounts)
    expect(fake.quoteTopup).toHaveBeenCalledOnce()
  })

  it('keeps an unanswered purchase on its key when the pending operation recovery found is declined, since nothing ties that operation to this Pay', async () => {
    const fake = renderTopup({
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [VISA] },
    })
    fake.createInteractiveTopup
      .mockResolvedValueOnce(NO_ANSWER)
      .mockResolvedValueOnce(SUCCEEDED)
    await screen.findByText('Add credits · Acme Team')
    fake.recover.mockResolvedValueOnce({
      status: 'ok',
      value: topupInFlight({ authenticationState: 'processing' }),
    })

    await userEvent.click(payButton())
    await screen.findByText(
      "This payment is already processing and can't be canceled.",
    )
    fake.recover.mockResolvedValue({ status: 'ok', value: undefined })
    fake.publishOperation({
      ...failedOperation('card_declined', 'op_topup'),
      kind: 'topup',
    })

    await waitFor(() => expect(payButton()).toBeEnabled())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await userEvent.click(payButton())
    await waitFor(() =>
      expect(fake.createInteractiveTopup).toHaveBeenCalledTimes(2),
    )
    const [first, resent] = fake.createInteractiveTopup.mock.calls.map(
      ([request]) => request,
    )
    expect(resent).toStrictEqual(first)
  })

  it.for([1, 2])(
    'a return from the bank check (%i loads) follows the operation already under way and pays nothing again',
    async (loads) => {
      const fakes = Array.from({ length: loads }, () =>
        renderTopup({
          topupQuote: PAYS_ONCE,
          paymentMethods: { status: 'ok', value: [VISA] },
          recover: {
            status: 'ok',
            value: { ...pendingOperation('op_topup'), kind: 'topup' },
          },
        }),
      )

      expect(
        (await screen.findAllByTestId('checkout-waiting')).length,
      ).toBeGreaterThan(0)
      expect(
        fakes.map((fake) => ({
          recovered: fake.recover.mock.calls.length > 0,
          paidInteractively: fake.createInteractiveTopup.mock.calls.length,
          openedCheckout: fake.createTopupCheckout.mock.calls.length,
        })),
      ).toStrictEqual(
        fakes.map(() => ({
          recovered: true,
          paidInteractively: 0,
          openedCheckout: 0,
        })),
      )
    },
  )

  it('keeps charging the method on file when the quote names no payment configuration', async () => {
    const fake = renderTopup({
      topup: SUCCEEDED,
      paymentMethods: { status: 'ok', value: [{ ...VISA, is_default: true }] },
    })
    await screen.findByText('Add credits · Acme Team')

    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
    expect(form.mounts).toBe(0)
    await userEvent.click(payButton())

    await waitFor(() => expect(fake.createTopupCheckout).toHaveBeenCalledOnce())
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it.for<{ name: string; read: () => Promise<Response | undefined> }>([
    {
      name: 'unified_billing_settings is off',
      read: unifiedBillingSettings(false),
    },
    {
      name: 'the flag read fails',
      read: () => Promise.reject(new TypeError('Failed to fetch')),
    },
    {
      name: 'the flag read answers a server error',
      read: async () =>
        new Response(JSON.stringify({ unified_billing_settings: true }), {
          status: 500,
        }),
    },
  ])(
    'charges the method on file for a paying-once quote when $name',
    async ({ read }) => {
      serveFeatures(read)
      const fake = renderTopup({
        topupQuote: PAYS_ONCE,
        topup: SUCCEEDED,
        paymentMethods: {
          status: 'ok',
          value: [{ ...VISA, is_default: true }],
        },
      })
      await screen.findByText('Add credits · Acme Team')

      expect(screen.queryByRole('tab')).not.toBeInTheDocument()
      expect(form.mounts).toBe(0)
      await userEvent.click(payButton())

      await waitFor(() =>
        expect(fake.createTopupCheckout).toHaveBeenCalledOnce(),
      )
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )
})

const PURCHASE_PATH = `${TOPUP_PATH}&purchase=tpp_1`
const AUTO_TOP_UP_PATH = `${TOPUP_PATH}&auto_top_up_threshold_credits=1055&auto_top_up_target_credits=11605`

const purchaseRead = (
  status:
    | 'open'
    | 'processing'
    | 'paid'
    | 'reconciliation_needed'
    | 'superseded'
    | 'expired',
  billingOpId?: string,
): TopupPurchaseResult => ({
  status: 'ok',
  value: {
    purchaseId: 'tpp_1',
    amountCents: 2500,
    status,
    ...(billingOpId === undefined ? {} : { billingOpId }),
  },
})

const purchaseRefused = (
  code: string,
  httpStatus: number,
): TopupPurchaseResult => ({
  status: 'error',
  code: 'REQUEST_FAILED',
  httpStatus,
  serverCode: readBillingErrorCode({ code, message: 'refused' }),
})

const hostedRefusal = (code: string) =>
  ({
    status: 'error',
    code: 'CONFLICT',
    httpStatus: 409,
    serverCode: readBillingErrorCode({ code, message: 'refused' }),
  }) as const

function renderPurchase(
  initial: TopupPurchaseResult,
  options: FakeBillingClientOptions = {},
  path = PURCHASE_PATH,
  settingsReader?: AutoTopUpReader,
) {
  const purchase = { read: initial }
  const readTopupPurchase = vi.fn<
    FakeBillingClient['client']['topup']['readTopupPurchase']
  >(async () => purchase.read)
  const fake = renderTopup(
    {
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [VISA, MASTERCARD] },
      ...options,
    },
    path,
    (built) => {
      built.client.topup.readTopupPurchase = readTopupPurchase
    },
    settingsReader,
  )
  return { fake, purchase, readTopupPurchase }
}

describe('FullPageTopupView when the workspace tax category is unknown', () => {
  const refusal = {
    status: 'error',
    code: 'REQUEST_FAILED',
    httpStatus: 400,
    serverCode: readBillingErrorCode({
      code: 'TOPUP_TAX_CLASSIFICATION_REQUIRED',
      message: 'Tax classification required',
    }),
  } as const

  async function expectSupportOnly() {
    expect(
      await screen.findByText(
        "We can't determine this workspace's tax category. Contact support to add credits.",
      ),
    ).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'Contact support' }),
    ).toHaveAttribute(
      'href',
      expect.stringContaining('TOPUP_TAX_CLASSIFICATION_REQUIRED'),
    )
    expect(
      screen.queryByRole('button', {
        name: /Pay|Try again|Continue to Stripe|Review auto top-up/,
      }),
    ).toBeNull()
  }

  it('stops a refused quote before offering any payment path', async () => {
    const fake = renderTopup({ topupQuote: refusal })
    const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')

    await expectSupportOnly()
    expect(fake.quoteTopup).toHaveBeenCalledOnce()
    expect(hosted).not.toHaveBeenCalled()
    expect(fake.createTopupCheckout).not.toHaveBeenCalled()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it('ends an unbound hosted request without redirecting or offering another Pay', async () => {
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    const fake = renderTopup({ topupQuote: HOSTED_QUOTE })
    const hosted = vi
      .spyOn(fake.client.topup, 'createHostedTopupCheckout')
      .mockResolvedValue({
        ...refusal,
        serverMessage: 'Tax classification required',
      })

    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Continue to Stripe Checkout',
      }),
    )

    await expectSupportOnly()
    expect(hosted).toHaveBeenCalledOnce()
    expect(assign).not.toHaveBeenCalled()
  })

  it('stops enrollment if the purchase cannot be opened', async () => {
    const replace = vi
      .spyOn(window.location, 'replace')
      .mockImplementation(() => {})
    const { fake, createHostedTopupCheckout } = renderAutoTopUp(
      AUTO_TOP_UP_PATH,
      undefined,
      HOSTED_QUOTE,
    )
    const open = vi
      .spyOn(fake.client.topup, 'createTopupPurchase')
      .mockResolvedValue(refusal)

    await userEvent.click(
      await screen.findByRole('button', { name: 'Review auto top-up terms' }),
    )

    await expectSupportOnly()
    expect(open).toHaveBeenCalledOnce()
    expect(createHostedTopupCheckout).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  const refusedPurchaseStates = [
    {
      state: 'open',
      heading: 'Checkout not available',
      reference: 'TOPUP_TAX_CLASSIFICATION_REQUIRED',
    },
    {
      state: 'expired',
      heading: 'Checkout not available',
      reference: 'TOPUP_TAX_CLASSIFICATION_REQUIRED',
    },
    {
      state: 'superseded',
      heading: 'Checkout not available',
      reference: 'TOPUP_TAX_CLASSIFICATION_REQUIRED',
    },
    {
      state: 'reconciliation_needed',
      heading: 'Payment received',
      reference: 'tpp_1',
    },
    {
      state: 'processing',
      heading: "We couldn't confirm your payment",
      reference: undefined,
    },
    { state: 'paid', heading: 'Already completed', reference: undefined },
  ] as const

  it.for(refusedPurchaseStates)(
    'follows the bound purchase when the hosted refusal arrives with it $state',
    async ({ state, heading, reference }) => {
      const { fake, purchase } = renderPurchase(purchaseRead('open'), {
        topupQuote: HOSTED_QUOTE,
      })
      const hosted = vi
        .spyOn(fake.client.topup, 'createHostedTopupCheckout')
        .mockImplementation(async () => {
          purchase.read = purchaseRead(state)
          return refusal
        })

      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Continue to Stripe Checkout',
        }),
      )

      expect(
        await screen.findByRole('heading', { name: heading }),
      ).toBeVisible()
      expect(
        screen.queryByTestId('checkout-ending-code')?.textContent.trim(),
      ).toBe(reference)
      expect(hosted).toHaveBeenCalledOnce()
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  it.for(['expired', 'superseded'] as const)(
    'directs an already %s purchase to support when the quote is refused',
    async (state) => {
      renderPurchase(purchaseRead(state), { topupQuote: refusal })

      await expectSupportOnly()
    },
  )

  it('shows tax guidance when the purchase read requested a restart before the quote settled', async () => {
    const { fake } = renderPurchase(
      purchaseRead('open'),
      { topupQuote: refusal },
      `${TOPUP_PATH}&purchase=tpp_another`,
    )

    await expectSupportOnly()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  const unrelatedReceipt = settledTopup({
    amountChargedCents: 5000,
    creditsAdded: 10550,
  })

  it.for([
    { source: 'another tab', receipt: unrelatedReceipt },
    { source: 'this tab', receipt: { ...unrelatedReceipt, awaitedHere: true } },
  ] as const)(
    'ignores an unrelated receipt from $source when the initial quote is refused',
    async ({ receipt }) => {
      renderPurchase(purchaseRead('open'), {
        topupQuote: refusal,
        recover: { status: 'ok', value: receipt },
      })

      await expectSupportOnly()
      expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
    },
  )

  it.for([
    {
      source: 'recovery',
      replay: (fake: FakeBillingClient) =>
        fake.recover.mockResolvedValue({
          status: 'ok',
          value: unrelatedReceipt,
        }),
    },
    {
      source: 'subscription',
      replay: (fake: FakeBillingClient) =>
        fake.publishOperation(unrelatedReceipt),
    },
  ])(
    'ignores an unrelated receipt after a refused checkout via $source',
    async ({ replay }) => {
      const { fake, readTopupPurchase } = renderPurchase(purchaseRead('open'), {
        topupQuote: HOSTED_QUOTE,
      })
      const hosted = vi
        .spyOn(fake.client.topup, 'createHostedTopupCheckout')
        .mockImplementation(async () => {
          readTopupPurchase.mockImplementationOnce(async () => {
            replay(fake)
            return purchaseRead('open')
          })
          return refusal
        })

      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Continue to Stripe Checkout',
        }),
      )

      await expectSupportOnly()
      expect(hosted).toHaveBeenCalledOnce()
      expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
    },
  )

  function deferred<T>() {
    let resolve: (result: T) => void = () => {}
    const promise = new Promise<T>((settle) => {
      resolve = settle
    })
    return { promise, resolve }
  }

  function renderWithPendingQuote(
    options: FakeBillingClientOptions,
    initial = purchaseRead('open'),
  ) {
    const firstQuote = deferred<TopupQuoteResult>()
    const read = vi
      .fn<FakeBillingClient['client']['topup']['readTopupPurchase']>()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue(purchaseRead('open'))
    const fake = renderTopup(options, PURCHASE_PATH, (built) => {
      built.quoteTopup.mockReturnValueOnce(firstQuote.promise)
      built.client.topup.readTopupPurchase = read
    })
    return { fake, firstQuote, read }
  }

  function watchWorkspacePayment() {
    const pending = topupInFlight({
      authenticationState: 'processing',
      serverPhase: 'in_progress',
    })
    return renderWithPendingQuote({
      recover: { status: 'ok', value: pending },
    })
  }

  it.for([
    { source: 'another tab', receipt: unrelatedReceipt },
    { source: 'this tab', receipt: { ...unrelatedReceipt, awaitedHere: true } },
  ] as const)(
    'never presents the workspace receipt from $source when it arrives before a refusal',
    async ({ receipt }) => {
      const { fake, firstQuote, read } = watchWorkspacePayment()
      await screen.findByRole('heading', { name: 'Payment in progress' })
      const confirming = deferred<TopupPurchaseResult>()
      read.mockReturnValueOnce(confirming.promise)
      fake.recover.mockResolvedValue({ status: 'ok', value: receipt })

      fake.publishOperation(receipt)
      await nextTick()
      expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Pay' })).toBeNull()
      firstQuote.resolve(refusal)
      confirming.resolve(purchaseRead('open'))

      await expectSupportOnly()
      expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
    },
  )

  it('ignores another workspace payment while a quote refusal waits for a superseded read', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { fake, firstQuote } = renderWithPendingQuote({})
    const earlier = deferred<BillingResult<BillingOperationState | undefined>>()
    const current = deferred<BillingResult<BillingOperationState | undefined>>()
    fake.recover
      .mockReturnValueOnce(earlier.promise)
      .mockReturnValueOnce(current.promise)
    await vi.advanceTimersByTimeAsync(0)
    fake.publishOperation(
      topupInFlight({
        authenticationState: 'processing',
        serverPhase: 'in_progress',
      }),
    )
    await screen.findByRole('heading', { name: 'Payment in progress' })
    firstQuote.resolve(refusal)
    await vi.advanceTimersByTimeAsync(0)
    fake.publishOperation(unrelatedReceipt)
    await vi.advanceTimersByTimeAsync(0)
    earlier.resolve({ status: 'error', code: 'SUPERSEDED' })
    await vi.advanceTimersByTimeAsync(0)
    current.resolve({
      status: 'ok',
      value: {
        ...topupInFlight({ authenticationState: 'succeeded' }),
        id: 'op_other',
      },
    })
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    await expectSupportOnly()
  })

  it('closes a fresh quote when the initial refusal arrives after the open purchase was rechecked', async () => {
    const { fake, firstQuote } = watchWorkspacePayment()
    await screen.findByRole('heading', { name: 'Payment in progress' })
    fake.recover.mockResolvedValue({ status: 'ok', value: unrelatedReceipt })
    fake.quoteTopup.mockResolvedValue(HOSTED_QUOTE)
    fake.publishOperation(unrelatedReceipt)

    expect(
      await screen.findByRole('button', {
        name: 'Continue to Stripe Checkout',
      }),
    ).toBeEnabled()
    expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
    firstQuote.resolve(refusal)

    await expectSupportOnly()
    expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
  })

  it('shows the confirmed purchase receipt when a different payment settled first', async () => {
    const { fake, firstQuote, read } = watchWorkspacePayment()
    await screen.findByRole('heading', { name: 'Payment in progress' })
    const expected = {
      ...settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
      id: 'op_paid',
    }
    read.mockResolvedValue(purchaseRead('paid', expected.id))
    fake.recover.mockResolvedValue({ status: 'ok', value: expected })

    fake.publishOperation(unrelatedReceipt)
    await nextTick()
    expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
    firstQuote.resolve(refusal)

    expect(
      await screen.findByTestId('checkout-ending-receipt'),
    ).toHaveTextContent('$25.00')
  })

  it('stays retryable after a 503 despite a same-tab success from another purchase', async () => {
    const { fake } = renderPurchase(purchaseRead('open'), {
      recover: {
        status: 'ok',
        value: { ...unrelatedReceipt, awaitedHere: true },
      },
    })
    fake.createInteractiveTopup
      .mockResolvedValueOnce(NO_ANSWER)
      .mockResolvedValueOnce({
        ...SUCCEEDED,
        operation: {
          ...settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
          id: 'op_expected',
        },
      })
    await waitFor(() => expect(payButton()).toBeEnabled())

    await userEvent.click(payButton())
    await waitFor(() => expect(payButton()).toBeEnabled())
    expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
    await userEvent.click(payButton())

    expect(
      await screen.findByTestId('checkout-ending-receipt'),
    ).toHaveTextContent('$25.00')
    const [first, retry] = fake.createInteractiveTopup.mock.calls
    expect(retry).toStrictEqual(first)
  })

  it.for([
    unrelatedReceipt,
    { ...failedOperation('card_declined', 'op_topup'), kind: 'topup' },
  ] as const)(
    'leaves an unbound wait when a quote refuses and the workspace payment $phase',
    async (operation) => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const { fake, firstQuote } = watchWorkspacePayment()
      await screen.findByRole('heading', { name: 'Payment in progress' })

      firstQuote.resolve(refusal)
      await vi.advanceTimersByTimeAsync(0)
      fake.publishOperation(operation)

      await expectSupportOnly()
      expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
    },
  )

  it('rechecks an unbound wait when the purchase read after a refused quote fails', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { firstQuote, read } = watchWorkspacePayment()
    await screen.findByRole('heading', { name: 'Payment in progress' })
    read.mockResolvedValueOnce({
      status: 'error',
      code: 'REQUEST_FAILED',
      httpStatus: 503,
    })

    firstQuote.resolve(refusal)
    await screen.findByRole('heading', {
      name: "We couldn't confirm your payment",
    })
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)

    await expectSupportOnly()
  })

  it.for([
    {
      order: 'a refusal',
      start: ({ firstQuote }: ReturnType<typeof watchWorkspacePayment>) =>
        firstQuote.resolve(refusal),
    },
    {
      order: 'an unrelated settlement',
      start: ({ fake }: ReturnType<typeof watchWorkspacePayment>) =>
        fake.publishOperation(unrelatedReceipt),
    },
  ])(
    'follows only the newly bound payment when $order ends the unbound wait',
    async ({ start }) => {
      const scenario = watchWorkspacePayment()
      const { fake, firstQuote, read } = scenario
      await screen.findByRole('heading', { name: 'Payment in progress' })
      const bound = {
        ...topupInFlight({
          authenticationState: 'processing',
          serverPhase: 'in_progress',
        }),
        id: 'op_bound',
      }
      read.mockResolvedValue(purchaseRead('processing', bound.id))
      fake.recover.mockResolvedValue({ status: 'ok', value: bound })

      start(scenario)
      await waitFor(() =>
        expect(fake.recover).toHaveBeenCalledWith({
          includeSettled: true,
          operation: { kind: 'topup', id: bound.id },
          signal: expect.any(AbortSignal),
        }),
      )
      firstQuote.resolve(refusal)
      fake.publishOperation(unrelatedReceipt)
      await nextTick()
      expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
      fake.publishOperation({
        ...settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
        id: bound.id,
      })

      expect(
        await screen.findByTestId('checkout-ending-receipt'),
      ).toHaveTextContent('$25.00')
    },
  )

  async function retryWhileQuotePending(
    topupQuote: TopupQuoteResult,
    previousFailure?: BillingOperationState,
  ) {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const scenario = renderWithPendingQuote(
      { topupQuote, paymentMethods: { status: 'ok', value: [VISA] } },
      { status: 'error', code: 'REQUEST_FAILED', httpStatus: 503 },
    )
    if (previousFailure) {
      scenario.read.mockResolvedValue(purchaseRead('open', previousFailure.id))
      scenario.fake.recover.mockResolvedValueOnce({
        status: 'ok',
        value: previousFailure,
      })
    }
    await userEvent.click(
      await screen.findByRole('button', { name: 'Try again' }),
    )
    return scenario
  }

  async function submitWhileQuotePending() {
    const { fake, firstQuote } = await retryWhileQuotePending(PAYS_ONCE)
    const submitted = deferred<TopupResult>()
    fake.createInteractiveTopup.mockReturnValueOnce(submitted.promise)
    await waitFor(() => expect(payButton()).toBeEnabled())
    const previous = {
      ...challengedPendingOperation('cs_earlier', 'op_earlier'),
      kind: 'topup',
      authenticationState: 'requires_action',
      awaitedHere: true,
    } as const
    vi.spyOn(fake.client.lifecycle, 'getSnapshot').mockReturnValueOnce([
      previous,
    ])
    await userEvent.click(payButton())
    expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
    return { fake, firstQuote, submitted, previous }
  }

  const submittedChallenge = {
    ...challengedPendingOperation('cs_pay', 'op_submitted'),
    kind: 'topup',
    authenticationState: 'requires_action',
    awaitedHere: true,
  } as const

  function delayWorkspaceRecovery(fake: FakeBillingClient) {
    const slowRecovery = deferred<void>()
    fake.recover.mockImplementationOnce(async (options) => {
      await slowRecovery.promise
      if (options?.signal?.aborted)
        return { status: 'error', code: 'SUPERSEDED' }
      const earlier = { ...submittedChallenge, id: 'op_earlier' }
      fake.publishOperation(earlier)
      return { status: 'ok', value: earlier }
    })
    return slowRecovery.resolve
  }

  it('cancels a slower workspace recovery before Pay can adopt its earlier challenge', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { fake, firstQuote } = renderWithPendingQuote(
      {
        topupQuote: PAYS_ONCE,
        paymentMethods: { status: 'ok', value: [VISA] },
      },
      purchaseRead('processing'),
    )
    await screen.findByRole('heading', {
      name: "We couldn't confirm your payment",
    })
    const resumeRecovery = delayWorkspaceRecovery(fake)
    await vi.advanceTimersByTimeAsync(2 * OPERATION_POLL_TIMING.parkedMs)
    const submitted = deferred<TopupResult>()
    fake.createInteractiveTopup.mockReturnValueOnce(submitted.promise)
    await waitFor(() => expect(payButton()).toBeEnabled())
    await userEvent.click(payButton())
    expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()

    firstQuote.resolve(refusal)
    await vi.advanceTimersByTimeAsync(0)
    resumeRecovery()
    await vi.advanceTimersByTimeAsync(0)
    fake.publishOperation(submittedChallenge)
    await nextTick()

    expect(fake.reportChallengeStarted).toHaveBeenCalledExactlyOnceWith(
      'op_submitted',
    )
    submitted.resolve(SUCCEEDED)
  })

  it('cancels the interactive preflight before posting Pay when the first quote refuses', async () => {
    const { fake, firstQuote } = await retryWhileQuotePending(PAYS_ONCE)
    const preflight = deferred<void>()
    const post = vi.fn(() => SUCCEEDED)
    fake.createInteractiveTopup.mockImplementationOnce(async ({ signal }) => {
      await preflight.promise
      if (signal?.aborted) return { status: 'error', code: 'SUPERSEDED' }
      return post()
    })
    await waitFor(() => expect(payButton()).toBeEnabled())
    await userEvent.click(payButton())
    expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
    const { signal } = fake.createInteractiveTopup.mock.calls[0][0]
    expect(signal?.aborted).toBe(false)

    firstQuote.resolve(refusal)
    await vi.advanceTimersByTimeAsync(0)
    expect(signal?.aborted).toBe(true)
    preflight.resolve()

    await expectSupportOnly()
    expect(post).not.toHaveBeenCalled()
  })

  it('authenticates a submitted payment despite a late quote refusal', async () => {
    const { fake, firstQuote, submitted, previous } =
      await submitWhileQuotePending()
    firstQuote.resolve(refusal)
    await vi.advanceTimersByTimeAsync(0)
    fake.publishOperation(previous)
    fake.publishOperation({ ...unrelatedReceipt, awaitedHere: true })
    await nextTick()
    expect(fake.reportChallengeStarted).not.toHaveBeenCalled()
    expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
    fake.publishOperation(submittedChallenge)
    await nextTick()

    expect(fake.reportChallengeStarted).toHaveBeenCalledExactlyOnceWith(
      'op_submitted',
    )
    fake.publishOperation(unrelatedReceipt)
    await nextTick()
    expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
    const operation = {
      ...settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
      id: 'op_submitted',
    }
    fake.publishOperation(operation)
    submitted.resolve({ status: 'ok', operation, creditsReconciled: true })
    expect(
      await screen.findByTestId('checkout-ending-receipt'),
    ).toHaveTextContent('$25.00')
    expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
  })

  it('keeps a declined submitted payment blocked after a late quote refusal', async () => {
    const { fake, firstQuote, submitted } = await submitWhileQuotePending()
    fake.publishOperation(submittedChallenge)
    await nextTick()
    expect(fake.reportChallengeStarted).toHaveBeenCalledExactlyOnceWith(
      'op_submitted',
    )
    firstQuote.resolve(refusal)
    await vi.advanceTimersByTimeAsync(0)
    const operation = {
      ...failedOperation('card_declined', 'op_submitted'),
      kind: 'topup',
    } as const
    fake.publishOperation(operation)
    submitted.resolve({ status: 'declined', operation })

    await expectSupportOnly()
    expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
  })

  async function refuseDuringPayRecovery(
    workspaceOperation: BillingOperationState | undefined,
    recheck: TopupPurchaseResult,
    bound?: BillingOperationState,
    previousFailure?: BillingOperationState,
  ) {
    const { fake, firstQuote, read } = await retryWhileQuotePending(
      PAYS_ONCE,
      previousFailure,
    )
    await waitFor(() => expect(payButton()).toBeEnabled())
    fake.createInteractiveTopup.mockResolvedValueOnce(NO_ANSWER)
    const earlier = deferred<Awaited<ReturnType<typeof fake.recover>>>()
    const recoverWorkspace = vi.fn(() => earlier.promise)
    fake.recover.mockImplementationOnce(recoverWorkspace)
    await userEvent.click(payButton())
    await waitFor(() => expect(recoverWorkspace).toHaveBeenCalledOnce())

    read.mockResolvedValue(recheck)
    fake.recover.mockImplementation(async (options) => ({
      status: 'ok',
      value: options?.operation?.id === bound?.id ? bound : undefined,
    }))
    firstQuote.resolve(refusal)
    await vi.advanceTimersByTimeAsync(0)
    earlier.resolve({ status: 'ok', value: workspaceOperation })
    await vi.advanceTimersByTimeAsync(0)
    return fake
  }

  const previousFailure = {
    ...failedOperation('card_declined', 'op_old'),
    kind: 'topup',
  } as const
  const workspaceRecoveries = [
    { source: 'an unrelated receipt', operation: unrelatedReceipt },
    { source: 'no operation', operation: undefined },
    {
      source: 'the purchase’s previous failure',
      operation: previousFailure,
      previous: previousFailure,
    },
  ]

  it.for(workspaceRecoveries)(
    'shows support when a quote refuses while recovery returns $source and the purchase stays open',
    async ({ operation, previous }) => {
      const fake = await refuseDuringPayRecovery(
        operation,
        purchaseRead('open'),
        undefined,
        previous,
      )

      await expectSupportOnly()
      expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
      expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
    },
  )

  const paidAfterRetry = {
    ...settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
    id: 'op_bound',
  }

  async function recoverUnansweredPay(
    operation?: BillingOperationState,
    previous?: BillingOperationState,
  ) {
    const scenario = await retryWhileQuotePending(PAYS_ONCE, previous)
    const { fake } = scenario
    await waitFor(() => expect(payButton()).toBeEnabled())
    fake.createInteractiveTopup.mockResolvedValueOnce(NO_ANSWER)
    fake.recover.mockResolvedValueOnce({ status: 'ok', value: operation })
    await userEvent.click(payButton())
    await vi.advanceTimersByTimeAsync(0)
    return scenario
  }

  const unrelatedFailure = {
    ...failedOperation('card_declined', 'op_earlier'),
    kind: 'topup',
  } as const

  it.for([
    {
      source: 'an unrelated failure',
      operation: unrelatedFailure,
      previous: undefined,
    },
    {
      source: 'the purchase’s previous failure',
      operation: previousFailure,
      previous: previousFailure,
    },
  ])(
    'keeps the unanswered purchase key when recovery returns $source',
    async ({ operation, previous }) => {
      const { fake } = await recoverUnansweredPay(operation, previous)
      await waitFor(() => expect(payButton()).toBeEnabled())
      fake.createInteractiveTopup.mockResolvedValueOnce(SUCCEEDED)

      await userEvent.click(payButton())

      expect(fake.createInteractiveTopup).toHaveBeenCalledTimes(2)
      const [first, retry] = fake.createInteractiveTopup.mock.calls
      expect(retry).toStrictEqual(first)
    },
  )

  it.for([
    ...workspaceRecoveries,
    {
      source: 'an unrelated failure',
      operation: unrelatedFailure,
      previous: undefined,
    },
  ])(
    'finds a paid purchase when a quote refuses after recovery returned $source',
    async ({ operation, previous }) => {
      const { fake, firstQuote, read } = await recoverUnansweredPay(
        operation,
        previous,
      )
      await waitFor(() => expect(payButton()).toBeEnabled())
      read.mockResolvedValue(purchaseRead('paid', paidAfterRetry.id))
      fake.recover.mockImplementation(async (options) => ({
        status: 'ok',
        value:
          options?.operation?.id === paidAfterRetry.id
            ? paidAfterRetry
            : unrelatedReceipt,
      }))

      firstQuote.resolve(refusal)

      const receipt = await screen.findByTestId('checkout-ending-receipt')
      expect(receipt).toHaveTextContent('$25.00')
      expect(receipt).toHaveTextContent('+5,275')
      expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
    },
  )

  it('follows the processing purchase when an unrelated payment settles before the late quote refuses', async () => {
    const pending = topupInFlight({
      authenticationState: 'processing',
      serverPhase: 'in_progress',
    })
    const { fake, firstQuote, read } = await recoverUnansweredPay(pending)
    await screen.findByRole('heading', { name: 'Payment in progress' })
    fake.publishOperation(unrelatedReceipt)
    await waitFor(() => expect(payButton()).toBeEnabled())
    read.mockResolvedValue(purchaseRead('processing', paidAfterRetry.id))
    fake.recover.mockResolvedValue({
      status: 'ok',
      value: { ...pending, id: paidAfterRetry.id },
    })

    firstQuote.resolve(refusal)
    await screen.findByRole('heading', { name: 'Payment in progress' })
    expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
    fake.publishOperation(paidAfterRetry)

    expect(
      await screen.findByTestId('checkout-ending-receipt'),
    ).toHaveTextContent('$25.00')
    expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
  })

  it.for(workspaceRecoveries)(
    'shows only the newly bound receipt when a quote refuses while recovery returns $source',
    async ({ operation, previous }) => {
      const fake = await refuseDuringPayRecovery(
        operation,
        purchaseRead('paid', paidAfterRetry.id),
        paidAfterRetry,
        previous,
      )

      const receipt = await screen.findByTestId('checkout-ending-receipt')
      expect(receipt).toHaveTextContent('$25.00')
      expect(receipt).toHaveTextContent('+5,275')
      expect(screen.queryByText(/workspace's tax category/)).toBeNull()
      expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
    },
  )

  it.for(workspaceRecoveries)(
    'keeps watching a newly bound payment when a quote refuses while recovery returns $source',
    async ({ operation, previous }) => {
      const fake = await refuseDuringPayRecovery(
        operation,
        purchaseRead('processing', paidAfterRetry.id),
        {
          ...topupInFlight({
            authenticationState: 'processing',
            serverPhase: 'in_progress',
          }),
          id: paidAfterRetry.id,
        },
        previous,
      )
      await screen.findByRole('heading', { name: 'Payment in progress' })
      expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
      expect(screen.queryByText(/workspace's tax category/)).toBeNull()

      fake.publishOperation(paidAfterRetry)

      expect(
        await screen.findByTestId('checkout-ending-receipt'),
      ).toHaveTextContent('$25.00')
      expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
    },
  )

  it.for(refusedPurchaseStates)(
    'does not send the $state purchase when the first quote refuses during hosted preflight',
    async ({ state, heading, reference }) => {
      const { fake, firstQuote, read } =
        await retryWhileQuotePending(HOSTED_QUOTE)
      const preflight = deferred<TopupPurchaseResult>()
      const hosted = vi
        .spyOn(fake.client.topup, 'createHostedTopupCheckout')
        .mockResolvedValue(refusal)
      const checkout = await screen.findByRole('button', {
        name: 'Continue to Stripe Checkout',
      })
      read.mockReturnValueOnce(preflight.promise)
      await userEvent.click(checkout)
      expect(checkout).toBeDisabled()
      expect(hosted).not.toHaveBeenCalled()

      firstQuote.resolve(refusal)
      await vi.advanceTimersByTimeAsync(0)
      preflight.resolve(purchaseRead(state))

      expect(
        await screen.findByRole('heading', { name: heading }),
      ).toBeVisible()
      expect(
        screen.queryByTestId('checkout-ending-code')?.textContent.trim(),
      ).toBe(reference)
      expect(hosted).not.toHaveBeenCalled()
    },
  )

  it('ignores a late hosted success after the first quote stops checkout', async () => {
    const { fake, firstQuote } = await retryWhileQuotePending(HOSTED_QUOTE)
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
    const pending = deferred<Awaited<ReturnType<typeof hosted>>>()
    hosted.mockReturnValueOnce(pending.promise)
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Continue to Stripe Checkout',
      }),
    )
    expect(hosted).toHaveBeenCalledOnce()
    const { signal } = hosted.mock.calls[0][0]
    expect(signal?.aborted).toBe(false)

    firstQuote.resolve(refusal)
    await expectSupportOnly()
    expect(signal?.aborted).toBe(true)
    pending.resolve({
      status: 'ok',
      url: 'https://checkout.stripe.com/c/pay/cs_late',
    })
    await vi.advanceTimersByTimeAsync(0)

    expect(assign).not.toHaveBeenCalled()
    await expectSupportOnly()
  })

  it('keeps tax guidance when a refused hosted checkout re-reads a different purchase', async () => {
    const { fake, purchase } = renderPurchase(purchaseRead('open'), {
      topupQuote: HOSTED_QUOTE,
    })
    const hosted = vi
      .spyOn(fake.client.topup, 'createHostedTopupCheckout')
      .mockImplementation(async () => {
        purchase.read = {
          status: 'ok',
          value: { purchaseId: 'tpp_other', amountCents: 2500, status: 'open' },
        }
        return refusal
      })

    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Continue to Stripe Checkout',
      }),
    )

    await expectSupportOnly()
    expect(hosted).toHaveBeenCalledOnce()
  })

  it('keeps a missing purchase distinct from expired or superseded purchases', async () => {
    renderPurchase(purchaseRefused('PURCHASE_NOT_FOUND', 404), {
      topupQuote: refusal,
    })

    expect(await screen.findByTestId('checkout-ending-code')).toHaveTextContent(
      'PURCHASE_NOT_FOUND',
    )
    expect(screen.queryByText(/workspace's tax category/)).toBeNull()
  })

  it.for([
    { state: 'processing', heading: "We couldn't confirm your payment" },
    { state: 'paid', heading: 'Already completed' },
  ] as const)(
    'keeps the $state purchase visible despite a refused quote',
    async ({ state, heading }) => {
      const { fake } = renderPurchase(purchaseRead(state), {
        topupQuote: refusal,
      })

      expect(
        await screen.findByRole('heading', { name: heading }),
      ).toBeVisible()
      expect(fake.quoteTopup).toHaveBeenCalledOnce()
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  const boundAttempts = [
    {
      state: 'paid',
      operation: settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
      heading: 'Already completed',
    },
    {
      state: 'processing',
      operation: topupInFlight({
        authenticationState: 'processing',
        serverPhase: 'in_progress',
      }),
      heading: 'Payment in progress',
    },
  ] as const

  it.for(boundAttempts)(
    'follows the bound $state operation after a hosted tax refusal',
    async ({ state, operation, heading }) => {
      const { fake, purchase } = renderPurchase(purchaseRead('open'), {
        topupQuote: HOSTED_QUOTE,
      })
      const hosted = vi
        .spyOn(fake.client.topup, 'createHostedTopupCheckout')
        .mockImplementation(async () => {
          purchase.read = purchaseRead(state, operation.id)
          fake.recover.mockImplementation(async (options) => ({
            status: 'ok',
            value:
              options?.operation?.id === operation.id ? operation : undefined,
          }))
          return refusal
        })

      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Continue to Stripe Checkout',
        }),
      )

      expect(
        await screen.findByRole('heading', { name: heading }),
      ).toBeVisible()
      expect(screen.queryByText(/workspace's tax category/)).toBeNull()
      expect(hosted).toHaveBeenCalledOnce()
    },
  )

  it.for(boundAttempts)(
    'recovers a $state purchase before displaying a remembered refusal on retry',
    async ({ state, operation, heading }) => {
      const { fake, purchase } = renderPurchase(
        { status: 'error', code: 'REQUEST_FAILED', httpStatus: 503 },
        { topupQuote: refusal, recover: { status: 'ok', value: operation } },
      )
      const retry = await screen.findByRole('button', { name: 'Try again' })
      purchase.read = purchaseRead(state, operation.id)

      await userEvent.click(retry)

      expect(
        await screen.findByRole('heading', { name: heading }),
      ).toBeVisible()
      expect(screen.queryByText(/workspace's tax category/)).toBeNull()
      expect(screen.queryByRole('button', { name: 'Pay' })).toBeNull()
      expect(fake.quoteTopup).toHaveBeenCalledOnce()
    },
  )

  it('stops an idle Pay when the first quote refuses after a recovered payment fails', async () => {
    const pending = topupInFlight({
      authenticationState: 'processing',
      serverPhase: 'in_progress',
    })
    let answer!: (result: TopupQuoteResult) => void
    const firstQuote = new Promise<TopupQuoteResult>((resolve) => {
      answer = resolve
    })
    const fake = renderTopup(
      { recover: { status: 'ok', value: pending } },
      TOPUP_PATH,
      (client) => client.quoteTopup.mockReturnValueOnce(firstQuote),
    )
    await screen.findByRole('heading', { name: 'Payment in progress' })
    fake.publishOperation({
      ...pending,
      phase: 'failed',
      declineReason: 'generic',
      retryable: false,
    })
    await waitFor(() => expect(payButton()).toBeEnabled())
    expect(fake.quoteTopup).toHaveBeenCalledTimes(2)

    answer(refusal)

    await expectSupportOnly()
    expect(fake.createTopupCheckout).not.toHaveBeenCalled()
  })

  it('keeps a refusal after a competing payment returns to open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { fake, purchase } = renderPurchase(purchaseRead('open'), {
      topupQuote: HOSTED_QUOTE,
    })
    const hosted = vi
      .spyOn(fake.client.topup, 'createHostedTopupCheckout')
      .mockImplementation(async () => {
        purchase.read = purchaseRead('processing')
        return refusal
      })
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Continue to Stripe Checkout',
      }),
    )
    await screen.findByRole('heading', {
      name: "We couldn't confirm your payment",
    })

    purchase.read = purchaseRead('open')
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)

    expect(fake.quoteTopup).toHaveBeenCalledOnce()
    await expectSupportOnly()
    expect(hosted).toHaveBeenCalledOnce()
  })
})

describe('FullPageTopupView confirming hosted enrollment', () => {
  const settings = {
    threshold_credits: 1055,
    target_credits: 5275,
    monthly_budget_cents: 5000,
  }
  const noLimitPath = `${PURCHASE_PATH}&auto_top_up_threshold_credits=1055&auto_top_up_target_credits=5275`
  const path = `${noLimitPath}&auto_top_up_monthly_budget_cents=5000`
  const offer = (
    changes: Partial<TopupPurchaseState> = {},
  ): TopupPurchaseResult => ({
    status: 'ok',
    value: {
      status: 'open',
      amountCents: 2500,
      purchaseId: 'tpp_1',
      autoTopUp: settings,
      autoTopUpConsentToken: 'consent-v1',
      autoTopUpSaveCard: false,
      effectiveMonthlyBudgetCents: 5000,
      ...changes,
    },
  })
  const confirm = () =>
    screen.findByRole('checkbox', { name: /I authorize automatic charges/ })
  const checkout = () =>
    screen.getByRole('button', { name: 'Continue to Stripe Checkout' })

  it('requires a new purchase when a hosted consent offer conflicts with the quote', async () => {
    form.mounts = 0
    const { fake } = renderPurchase(offer(), { topupQuote: PAYS_ONCE }, path)
    const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
    await screen.findByRole('heading', { name: 'Checkout not available' })
    expect(form.mounts).toBe(0)
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(hosted).not.toHaveBeenCalled()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it('requires a new purchase before showing a card form after tax rollback', async () => {
    form.mounts = 0
    const { fake } = renderPurchase(
      offer({
        autoTopUp: { threshold_credits: 1055, target_credits: 5275 },
        autoTopUpConsentToken: undefined,
        autoTopUpSaveCard: undefined,
      }),
      { topupQuote: PAYS_ONCE, paymentMethods: { status: 'ok', value: [] } },
      noLimitPath,
      autoTopUpReader(),
    )
    await screen.findByRole('heading', { name: 'Checkout not available' })
    expect(screen.getByText(/Start Add credits again in Comfy/)).toBeVisible()
    expect(form.mounts).toBe(0)
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it('requires explicit consent and repeats the confirmed terms on a retry', async () => {
    const { fake } = renderPurchase(offer(), { topupQuote: HOSTED_QUOTE }, path)
    const hosted = vi
      .spyOn(fake.client.topup, 'createHostedTopupCheckout')
      .mockResolvedValueOnce({ status: 'error', code: 'REQUEST_FAILED' })
      .mockResolvedValue(hostedRefusal('TOPUP_CHECKOUT_NOT_PAYABLE'))
    const checkbox = await confirm()
    expect(checkbox).not.toBeChecked()
    expect(checkbox).toHaveAccessibleDescription(
      /1,055 credits.*5,275 credits.*existing default card.*monthly limit is \$50\.00, including tax\. Today’s purchase doesn’t count toward that limit\. Turn off auto top-up anytime in Billing/,
    )
    expect(checkout()).toBeDisabled()
    await userEvent.click(checkbox)
    await userEvent.click(checkbox)
    expect(checkout()).toBeDisabled()
    expect(hosted).not.toHaveBeenCalled()
    await userEvent.click(checkbox)
    await userEvent.click(checkout())
    await screen.findByRole('alert')
    await userEvent.click(checkout())
    await screen.findByRole('button', { name: 'Add credits' })
    const request = {
      amountCents: 2500,
      returnUrl: `${window.location.origin}/return/topup`,
      signal: expect.any(AbortSignal),
      purchaseId: 'tpp_1',
      autoTopUp: settings,
      autoTopUpConsentToken: 'consent-v1',
    }
    expect(hosted.mock.calls).toStrictEqual([[request], [request]])
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it.for([
    { name: 'absent', budget: {} },
    { name: 'null', budget: { monthly_budget_cents: null } },
  ])(
    'uses the frozen default cap when the owner budget is $name',
    async ({ budget }) => {
      vi.spyOn(window.location, 'assign').mockImplementation(() => {})
      const reader = autoTopUpReader()
      const { createHostedTopupCheckout } = renderAutoTopUp(
        noLimitPath,
        undefined,
        HOSTED_QUOTE,
        offer({
          autoTopUp: {
            threshold_credits: 1055,
            target_credits: 5275,
            ...budget,
          },
          effectiveMonthlyBudgetCents: 7500,
          autoTopUpSaveCard: true,
        }),
        reader,
      )
      const checkbox = await confirm()
      expect(checkbox).not.toBeChecked()
      expect(checkbox).toHaveAccessibleDescription(
        /save the card you pay with as your default.*workspace maximum of \$75\.00, including tax\. Today’s purchase doesn’t count toward that limit\./,
      )
      await userEvent.click(checkbox)
      await userEvent.click(checkout())
      expect(reader.read).not.toHaveBeenCalled()
      expect(
        createHostedTopupCheckout.mock.calls[0][0].autoTopUp,
      ).toStrictEqual({
        threshold_credits: 1055,
        target_credits: 5275,
      })
    },
  )

  it.for([
    { name: 'missing gate', changes: { autoTopUpConsentToken: undefined } },
    { name: 'missing card policy', changes: { autoTopUpSaveCard: undefined } },
    {
      name: 'missing cap',
      changes: { effectiveMonthlyBudgetCents: undefined },
    },
    { name: 'different cap', changes: { effectiveMonthlyBudgetCents: 6000 } },
    { name: 'dropped terms', changes: { autoTopUp: undefined } },
    {
      name: 'different threshold',
      changes: { autoTopUp: { ...settings, threshold_credits: 1000 } },
    },
    {
      name: 'different target',
      changes: { autoTopUp: { ...settings, target_credits: 5000 } },
    },
    {
      name: 'different budget',
      changes: { autoTopUp: { ...settings, monthly_budget_cents: 6000 } },
    },
    { name: 'changed amount', changes: { amountCents: 2000 } },
    { name: 'terms removed from link', changes: {}, link: PURCHASE_PATH },
  ])('blocks a fresh enrollment with $name', async ({ changes, link }) => {
    const { fake } = renderPurchase(
      offer(changes),
      { topupQuote: HOSTED_QUOTE },
      link ?? path,
    )
    const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
    await screen.findByRole('heading', { name: 'Checkout not available' })
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(hosted).not.toHaveBeenCalled()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it.for([
    { name: 'token', changes: { autoTopUpConsentToken: 'changed' } },
    { name: 'gate', changes: { autoTopUpConsentToken: undefined } },
    { name: 'card policy', changes: { autoTopUpSaveCard: true } },
    { name: 'purchase ID', changes: { purchaseId: 'other' } },
    { name: 'budget', changes: { effectiveMonthlyBudgetCents: 4500 } },
    { name: 'settings', changes: { autoTopUp: undefined } },
  ])(
    'blocks the handoff when the $name changes after consent',
    async ({ changes }) => {
      const { fake, purchase } = renderPurchase(
        offer(),
        { topupQuote: HOSTED_QUOTE },
        path,
      )
      const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
      await userEvent.click(await confirm())
      purchase.read = offer(changes)
      await userEvent.click(checkout())
      await screen.findByRole('heading', { name: 'Checkout not available' })
      expect(hosted).not.toHaveBeenCalled()
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  it('explains changed consent without asking the buyer to turn auto top-up back on', async () => {
    renderPurchase(
      offer({
        status: 'paid',
        autoTopUpActivation: 'failed',
        autoTopUpActivationReason: 'consent_changed',
      }),
      { topupQuote: HOSTED_QUOTE },
      path,
    )
    expect(
      await screen.findByText(
        /credits were added.*didn't turn on auto top-up because the settings, card, or spending limit changed/i,
      ),
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Turn it on in Billing settings' }),
    ).toBeNull()
    expect(screen.queryByText(/auto top-up couldn't be turned on/)).toBeNull()
  })

  it('finds a late receipt after activation settles without an operation ID', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { purchase, fake, readTopupPurchase } = renderPurchase(
      offer({ status: 'paid', autoTopUpActivation: 'pending' }),
      { topupQuote: HOSTED_QUOTE },
      path,
    )
    await screen.findByText(/Turning on auto top-up/)
    purchase.read = offer({ status: 'paid', autoTopUpActivation: 'failed' })
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(screen.getByTestId('checkout-ending-auto-top-up')).toHaveTextContent(
      /couldn't be turned on/,
    )
    const receipt = settledTopup({
      amountChargedCents: 2716,
      creditsAdded: 5275,
    })
    purchase.read = offer({ status: 'paid', billingOpId: receipt.id })
    fake.recover.mockResolvedValue({ status: 'ok', value: receipt })
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(screen.getByTestId('checkout-ending-receipt')).toHaveTextContent(
      'Added+5,275Amount paid$27.16',
    )
    expect(screen.getByTestId('checkout-ending-auto-top-up')).toHaveTextContent(
      /couldn't be turned on/,
    )
    const reads = readTopupPurchase.mock.calls.length
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(readTopupPurchase).toHaveBeenCalledTimes(reads)
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it.for([undefined, 'pending'] as const)(
    'respects changed consent on the bound operation when purchase activation is %s',
    async (autoTopUpActivation) => {
      const receipt = settledTopup({
        amountChargedCents: 2500,
        creditsAdded: 5275,
        autoTopUpActivation: 'failed',
        autoTopUpActivationReason: 'consent_changed',
      })
      renderPurchase(
        offer({ status: 'paid', billingOpId: receipt.id, autoTopUpActivation }),
        { topupQuote: HOSTED_QUOTE, recover: { status: 'ok', value: receipt } },
        path,
      )
      const note = await screen.findByText(
        /credits were added.*changed during checkout/i,
      )
      expect(screen.getByRole('status')).toContainElement(note)
      expect(
        screen.queryByRole('button', {
          name: 'Turn it on in Billing settings',
        }),
      ).toBeNull()
    },
  )

  it('keeps checking activation after a slow read and reports a delayed failure', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const pending = offer({ status: 'paid', autoTopUpActivation: 'pending' })
    const { readTopupPurchase, purchase } = renderPurchase(
      pending,
      { topupQuote: HOSTED_QUOTE },
      path,
    )
    await screen.findByText(/Turning on auto top-up/)
    let finish!: (result: TopupPurchaseResult) => void
    readTopupPurchase.mockReturnValueOnce(
      new Promise<TopupPurchaseResult>((resolve) => {
        finish = resolve
      }),
    )
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_BUDGET.defaultMs)
    purchase.read = offer({ status: 'paid', autoTopUpActivation: 'failed' })
    finish(pending)
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(
      screen.getByText(/credits were added.*auto top-up couldn't be turned on/),
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Turn it on in Billing settings' }),
    ).toBeVisible()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('stops showing pending activation when the paid purchase omits the status', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { readTopupPurchase, purchase } = renderPurchase(
      offer({ status: 'paid', autoTopUpActivation: 'pending' }),
      { topupQuote: HOSTED_QUOTE },
      path,
    )
    await screen.findByText(/Turning on auto top-up/)
    purchase.read = offer({ status: 'paid' })
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(screen.queryByTestId('checkout-ending-auto-top-up')).toBeNull()
    expect(
      screen.getByRole('heading', { name: 'Already completed' }),
    ).toBeVisible()
    const reads = readTopupPurchase.mock.calls.length
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(readTopupPurchase).toHaveBeenCalledTimes(reads)
  })

  it('keeps a failed enrollment visible as the paid operation receipt catches up', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { purchase, fake } = renderPurchase(
      offer({
        status: 'paid',
        billingOpId: 'op_topup',
        autoTopUpActivation: 'pending',
      }),
      {
        topupQuote: HOSTED_QUOTE,
        recover: { status: 'error', code: 'REQUEST_FAILED' },
      },
      path,
    )
    await screen.findByText(/Turning on auto top-up/)
    purchase.read = offer({
      status: 'paid',
      billingOpId: 'op_topup',
      autoTopUpActivation: 'failed',
    })
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(
      screen.getByText(/credits were added.*auto top-up couldn't be turned on/),
    ).toBeVisible()
    fake.recover.mockResolvedValue({
      status: 'ok',
      value: settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
    })
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(screen.getByTestId('checkout-ending-receipt')).toHaveTextContent(
      'Added+5,275Amount paid$25.00',
    )
    expect(
      screen.getByText(/credits were added.*auto top-up couldn't be turned on/),
    ).toBeVisible()
  })

  it.for(['pending', 'on', 'failed', undefined] as const)(
    'shows the bound receipt when another tab paid with enrollment %s',
    async (autoTopUpActivation) => {
      const { fake, purchase, readTopupPurchase } = renderPurchase(
        offer(),
        { topupQuote: HOSTED_QUOTE },
        path,
      )
      const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
      await userEvent.click(await confirm())
      const receipt = settledTopup({
        amountChargedCents: 2716,
        creditsAdded: 5275,
      })
      purchase.read = offer({
        status: 'paid',
        billingOpId: receipt.id,
        autoTopUpActivation,
        autoTopUpConsentToken: undefined,
      })
      fake.recover.mockImplementation(async (options) => ({
        status: 'ok',
        value: options?.operation?.id === receipt.id ? receipt : undefined,
      }))
      readTopupPurchase.mockResolvedValueOnce(purchase.read)
      purchase.read = purchaseRefused('PURCHASE_NOT_FOUND', 404)
      await userEvent.click(checkout())
      fake.publishOperation({
        ...settledTopup({ amountChargedCents: 9999, creditsAdded: 22222 }),
        id: 'op_unrelated',
        awaitedHere: true,
      })
      await nextTick()
      expect(screen.queryByText(/99\.99|22,222/)).toBeNull()
      expect(screen.getByTestId('checkout-ending-receipt')).toHaveTextContent(
        'Added+5,275Amount paid$27.16',
      )
      if (autoTopUpActivation === 'pending')
        expect(screen.getByText(/Turning on auto top-up/)).toBeVisible()
      if (autoTopUpActivation === 'failed')
        expect(
          screen.getByText(/auto top-up couldn't be turned on/),
        ).toBeVisible()
      if (autoTopUpActivation === 'on' || autoTopUpActivation === undefined)
        expect(screen.queryByTestId('checkout-ending-auto-top-up')).toBeNull()
      expect(hosted).not.toHaveBeenCalled()
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  it('holds the paid result on a failed activation reread and stops polling after the budget', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { fake, purchase, readTopupPurchase } = renderPurchase(
      offer(),
      { topupQuote: HOSTED_QUOTE },
      path,
    )
    const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
    await userEvent.click(await confirm())
    purchase.read = offer({
      status: 'paid',
      billingOpId: 'op_topup',
      autoTopUpActivation: 'pending',
      autoTopUpConsentToken: undefined,
    })
    await userEvent.click(checkout())
    await screen.findByRole('heading', { name: 'Already completed' })
    purchase.read = purchaseRefused('PURCHASE_NOT_FOUND', 404)
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_BUDGET.defaultMs)
    const reads = readTopupPurchase.mock.calls.length
    expect(reads).toBeGreaterThan(2)
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(readTopupPurchase).toHaveBeenCalledTimes(reads)
    expect(screen.getByTestId('checkout-ending-auto-top-up')).toHaveTextContent(
      /couldn't confirm.*check.*Billing/i,
    )
    expect(screen.queryByText(/Turning on auto top-up/)).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Turn it on in Billing settings' }),
    ).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add credits' })).toBeNull()
    expect(hosted).not.toHaveBeenCalled()
  })

  it.for([undefined, 'on', 'failed'] as const)(
    'keeps the settled receipt when purchase reads time out with operation activation %s',
    async (autoTopUpActivation) => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const receipt = settledTopup({
        amountChargedCents: 2716,
        creditsAdded: 5275,
        autoTopUpActivation,
      })
      const { purchase, fake, readTopupPurchase } = renderPurchase(
        offer({
          status: 'processing',
          billingOpId: receipt.id,
          autoTopUpConsentToken: undefined,
          autoTopUpSaveCard: undefined,
        }),
        { topupQuote: HOSTED_QUOTE, recover: { status: 'ok', value: receipt } },
        path,
      )
      await screen.findByRole('heading', { name: 'Already completed' })
      purchase.read = purchaseRefused('TOPUP_PURCHASE_UNAVAILABLE', 503)
      await vi.advanceTimersByTimeAsync(OPERATION_POLL_BUDGET.defaultMs)
      const reads = readTopupPurchase.mock.calls.length
      await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
      expect(readTopupPurchase).toHaveBeenCalledTimes(reads)
      expect(screen.getByTestId('checkout-ending-receipt')).toHaveTextContent(
        'Added+5,275Amount paid$27.16',
      )
      if (autoTopUpActivation === undefined)
        expect(
          screen.getByTestId('checkout-ending-auto-top-up'),
        ).toHaveTextContent(/couldn't confirm.*check.*Billing/i)
      else if (autoTopUpActivation === 'failed')
        expect(
          screen.getByTestId('checkout-ending-auto-top-up'),
        ).toHaveTextContent(/couldn't be turned on/)
      else
        expect(screen.queryByTestId('checkout-ending-auto-top-up')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Add credits' })).toBeNull()
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  it('follows enrollment after the operation settles ahead of its purchase', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { purchase, fake } = renderPurchase(
      offer({
        status: 'processing',
        billingOpId: 'op_topup',
        autoTopUpConsentToken: undefined,
        autoTopUpSaveCard: undefined,
      }),
      {
        topupQuote: HOSTED_QUOTE,
        recover: {
          status: 'ok',
          value: settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
        },
      },
      path,
    )
    await screen.findByRole('heading', { name: 'Already completed' })
    purchase.read = offer({
      status: 'paid',
      billingOpId: 'op_topup',
      autoTopUpConsentToken: undefined,
      autoTopUpActivation: 'pending',
    })
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(screen.getByText(/Turning on auto top-up/)).toBeVisible()
    purchase.read = offer({
      status: 'paid',
      billingOpId: 'op_topup',
      autoTopUpConsentToken: undefined,
      autoTopUpActivation: 'failed',
    })
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(
      screen.getByText(/credits were added.*auto top-up couldn't be turned on/),
    ).toBeVisible()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it.for([5000, undefined])(
    'hides live settings while enrollment is processing with a saved limit of %s',
    async (effectiveMonthlyBudgetCents) => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const pending = topupInFlight({
        authenticationState: 'processing',
        serverPhase: 'in_progress',
      })
      const reader = autoTopUpReader()
      renderPurchase(
        offer({
          status: 'processing',
          billingOpId: pending.id,
          effectiveMonthlyBudgetCents,
          autoTopUp: { threshold_credits: 1055, target_credits: 5275 },
          autoTopUpConsentToken: undefined,
          autoTopUpSaveCard: undefined,
        }),
        { topupQuote: HOSTED_QUOTE, recover: { status: 'ok', value: pending } },
        noLimitPath,
        reader,
      )
      await screen.findByRole('heading', { name: 'Payment in progress' })
      await vi.advanceTimersByTimeAsync(0)
      expect(screen.queryByTestId('checkout-auto-top-up')).toBeNull()
      expect(reader.read).not.toHaveBeenCalled()
    },
  )

  it('keeps a paid purchase closed across delayed settlement and failed enrollment', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { fake, purchase } = renderPurchase(
      purchaseRead('processing'),
      { topupQuote: HOSTED_QUOTE },
      path,
    )
    const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
    await screen.findByRole('heading', {
      name: "We couldn't confirm your payment",
    })
    purchase.read = offer({
      status: 'paid',
      autoTopUpActivation: 'pending',
      autoTopUpConsentToken: undefined,
    })
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(screen.getByText(/Turning on auto top-up/)).toBeVisible()
    purchase.read = offer({
      status: 'paid',
      billingOpId: 'op_topup',
      autoTopUpActivation: 'failed',
      autoTopUpConsentToken: undefined,
    })
    const receipt = settledTopup({
      amountChargedCents: 2716,
      creditsAdded: 5275,
    })
    fake.recover.mockImplementation(async (options) => ({
      status: 'ok',
      value: options?.operation?.id === receipt.id ? receipt : undefined,
    }))
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(screen.getByTestId('checkout-ending-receipt')).toHaveTextContent(
      'Added+5,275Amount paid$27.16',
    )
    expect(
      screen.getByText(/credits were added.*auto top-up couldn't be turned on/),
    ).toBeVisible()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(hosted).not.toHaveBeenCalled()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })
})

describe('FullPageTopupView paying a Cloud purchase', () => {
  beforeEach(() => {
    form.mounts = 0
  })

  const enrollmentPath = `${AUTO_TOP_UP_PATH}&auto_top_up_monthly_budget_cents=5000&purchase=tpp_1`
  const carriedBalance: FailedBillingOperation = {
    ...topupInFlight({}),
    phase: 'failed',
    declineReason: 'generic',
    retryable: false,
    hostedCheckoutAmountCents: 2500,
  }

  it.for([
    {
      name: 'an earlier failed attempt without recovery',
      path: PURCHASE_PATH,
      operation: { ...carriedBalance, hostedCheckoutAmountCents: undefined },
    },
    { name: 'auto top-up enrollment', path: enrollmentPath },
  ])(
    'refuses unsupported tax checkout for a Cloud purchase with $name',
    async ({ path, operation }) => {
      const { fake } = renderPurchase(
        purchaseRead('open', operation?.id),
        {
          topupQuote: HOSTED_QUOTE,
          ...(operation ? { recover: { status: 'ok', value: operation } } : {}),
        },
        path,
      )
      const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')

      expect(
        await screen.findByRole('heading', { name: 'Checkout not available' }),
      ).toBeVisible()
      expect(screen.getByTestId('checkout-ending-code')).toHaveTextContent(
        'PURCHASE_NOT_PAYABLE_HERE',
      )
      expect(
        screen.queryByRole('button', { name: 'Continue to Stripe Checkout' }),
      ).not.toBeInTheDocument()
      expect(hosted).not.toHaveBeenCalled()
      expect(fake.createTopupCheckout).not.toHaveBeenCalled()
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  function renderFailedDirectAttempt(initial: TopupPurchaseResult) {
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    const { fake, purchase } = renderPurchase(initial, {
      topupQuote: HOSTED_QUOTE,
    })
    fake.recover.mockImplementation(async (options) => ({
      status: 'ok',
      value:
        options?.operation?.id === carriedBalance.id
          ? { ...carriedBalance, hostedCheckoutAmountCents: undefined }
          : undefined,
    }))
    const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
    return { fake, purchase, hosted, assign }
  }

  async function expectNewPurchaseLink({
    fake,
    hosted,
    assign,
  }: ReturnType<typeof renderFailedDirectAttempt>) {
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add credits' }),
    )

    expect(assign).toHaveBeenCalledExactlyOnceWith(
      'https://testplatform.comfy.org/settings/billing?workspace=ws-team',
    )
    expect(hosted).not.toHaveBeenCalled()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    expect(fake.createTopupCheckout).not.toHaveBeenCalled()
  }

  it('offers a new purchase in the billed workspace after a direct payment failure', async () => {
    const view = renderFailedDirectAttempt(
      purchaseRead('open', carriedBalance.id),
    )
    await expectNewPurchaseLink(view)
  })

  it('stops the Stripe handoff when another tab has attempted direct payment', async () => {
    const view = renderFailedDirectAttempt(purchaseRead('open'))
    const { purchase } = view
    const checkout = await screen.findByRole('button', {
      name: 'Continue to Stripe Checkout',
    })
    purchase.read = purchaseRead('open', carriedBalance.id)
    await userEvent.click(checkout)
    await expectNewPurchaseLink(view)
  })

  it.for([
    { status: 'paid', heading: 'Already completed', code: undefined },
    {
      status: 'expired',
      heading: 'Checkout not available',
      code: 'PURCHASE_EXPIRED',
    },
    {
      status: 'superseded',
      heading: 'Checkout not available',
      code: 'PURCHASE_SUPERSEDED',
    },
    {
      status: 'reconciliation_needed',
      heading: 'Payment received',
      code: 'tpp_1',
    },
  ] as const)(
    'ends polling when a hosted purchase becomes $status without an operation',
    async ({ status, heading, code }) => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const { fake, purchase, readTopupPurchase } = renderPurchase(
        purchaseRead('processing'),
        {
          topupQuote: HOSTED_QUOTE,
        },
      )
      const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
      await screen.findByRole('heading', {
        name: "We couldn't confirm your payment",
      })
      purchase.read = purchaseRead(status)
      await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)

      expect(screen.getByRole('heading', { name: heading })).toBeVisible()
      expect(
        screen.queryByTestId('checkout-ending-code')?.textContent.trim(),
      ).toBe(code)
      expect(
        screen.queryByRole('button', { name: 'Continue to Stripe Checkout' }),
      ).toBeNull()
      await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
      await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
      expect(readTopupPurchase).toHaveBeenCalledTimes(status === 'paid' ? 3 : 2)
      expect(fake.quoteTopup).toHaveBeenCalledOnce()
      expect(fake.recover).not.toHaveBeenCalled()
      expect(hosted).not.toHaveBeenCalled()
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  it.for([
    { operation: undefined, reference: 'tpp_1' },
    { operation: 'op_failed_grant', reference: 'op_failed_grant' },
  ])(
    'directs a payment awaiting reconciliation to support with $reference and no new payment',
    async ({ operation, reference }) => {
      const { fake } = renderPurchase(
        purchaseRead('reconciliation_needed', operation),
        {
          topupQuote: HOSTED_QUOTE,
        },
      )
      const support = await screen.findByRole('link', {
        name: 'Contact support',
      })
      expect(screen.getByText(/contact support.*credits/i)).toBeVisible()
      expect(support).toHaveAttribute(
        'href',
        expect.stringContaining(reference),
      )
      expect(
        screen.queryByRole('button', {
          name: /add credits|pay|continue|try again/i,
        }),
      ).toBeNull()
      expect(fake.recover).not.toHaveBeenCalled()
    },
  )

  it('refuses an expired purchase found during the final Stripe handoff check', async () => {
    const { fake, purchase } = renderPurchase(purchaseRead('open'), {
      topupQuote: HOSTED_QUOTE,
    })
    const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
    const checkout = await screen.findByRole('button', {
      name: 'Continue to Stripe Checkout',
    })
    purchase.read = purchaseRead('expired')
    await userEvent.click(checkout)

    expect(await screen.findByTestId('checkout-ending-code')).toHaveTextContent(
      'PURCHASE_EXPIRED',
    )
    expect(checkout).not.toBeInTheDocument()
    expect(hosted).not.toHaveBeenCalled()
  })

  it.for([
    { status: 'processing', heading: "We couldn't confirm your payment" },
    { status: 'paid', heading: 'Already completed' },
  ] as const)(
    'ignores another receipt while a $status purchase has no operation ID',
    async ({ status, heading }) => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const { fake, purchase } = renderPurchase(purchaseRead(status), {
        topupQuote: HOSTED_QUOTE,
      })
      await screen.findByRole('heading', { name: heading })
      fake.publishOperation({
        ...settledTopup({
          amountChargedCents: 9999,
          creditsAdded: 22222,
          autoTopUpActivation: 'failed',
        }),
        id: 'op_unrelated',
        awaitedHere: true,
      })
      await nextTick()
      expect(screen.getByRole('heading', { name: heading })).toBeVisible()
      expect(screen.queryByTestId('checkout-ending-auto-top-up')).toBeNull()
      expect(screen.queryByText(/99\.99|22,222/)).toBeNull()
      expect(screen.queryByRole('button', { name: /pay|continue/i })).toBeNull()

      const receipt = settledTopup({
        amountChargedCents: 2500,
        creditsAdded: 5275,
        autoTopUpActivation: 'failed',
      })
      purchase.read = purchaseRead('paid', receipt.id)
      fake.recover.mockImplementation(async (options) => ({
        status: 'ok',
        value: options?.operation?.id === receipt.id ? receipt : undefined,
      }))
      await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
      expect(screen.getByTestId('checkout-ending-auto-top-up')).toBeVisible()
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  it('retries only the paid receipt and shows the auto top-up outcome without reopening payment', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { fake, purchase } = renderPurchase(
      purchaseRead('paid', 'op_topup'),
      {
        topupQuote: HOSTED_QUOTE,
        recover: { status: 'error', code: 'REQUEST_FAILED' },
      },
    )
    const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
    await screen.findByRole('heading', { name: 'Already completed' })
    purchase.read = purchaseRead('open')
    const receipt = settledTopup({
      amountChargedCents: 2500,
      creditsAdded: 5275,
      autoTopUpActivation: 'failed',
    })
    fake.publishOperation({ ...receipt, id: 'op_unrelated' })
    await nextTick()
    expect(screen.queryByTestId('checkout-ending-auto-top-up')).toBeNull()
    fake.recover.mockImplementation(async (options) => ({
      status: 'ok',
      value: options?.operation?.id === receipt.id ? receipt : undefined,
    }))
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(screen.getByTestId('checkout-ending-auto-top-up')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /pay|continue to stripe/i }),
    ).toBeNull()
    expect(hosted).not.toHaveBeenCalled()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it('stops retrying a missing paid receipt without reopening payment', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { fake, readTopupPurchase } = renderPurchase(
      purchaseRead('paid', 'op_topup'),
      {
        topupQuote: HOSTED_QUOTE,
        recover: { status: 'error', code: 'REQUEST_FAILED' },
      },
    )
    await screen.findByRole('heading', { name: 'Already completed' })
    const retries = Math.ceil(
      OPERATION_POLL_BUDGET.defaultMs / OPERATION_POLL_TIMING.parkedMs,
    )
    await vi.advanceTimersByTimeAsync(
      (retries + 3) * OPERATION_POLL_TIMING.parkedMs,
    )
    expect(fake.recover).toHaveBeenCalledTimes(1 + retries)
    expect(readTopupPurchase).toHaveBeenCalledOnce()
    expect(
      screen.getByRole('heading', { name: 'Already completed' }),
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /pay|continue to stripe/i }),
    ).toBeNull()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it('honors a paid purchase when its receipt cannot be recovered', async () => {
    const { fake } = renderPurchase(purchaseRead('paid', 'op_topup'), {
      topupQuote: HOSTED_QUOTE,
      recover: { status: 'error', code: 'REQUEST_FAILED' },
    })
    await screen.findByRole('heading', { name: 'Already completed' })
    expect(
      screen.queryByRole('button', {
        name: /add credits|pay|continue|try again/i,
      }),
    ).toBeNull()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it.for([
    { latest: 'open', heading: 'Checkout not available' },
    { latest: 'paid', heading: 'Already completed' },
    { latest: 'reconciliation_needed', heading: 'Payment received' },
    { latest: 'processing', heading: "We couldn't confirm your payment" },
  ] as const)(
    'checks for $latest after Stripe checkout refuses the purchase key',
    async ({ latest, heading }) => {
      const { fake, purchase } = renderPurchase(purchaseRead('open'), {
        topupQuote: HOSTED_QUOTE,
      })
      const hosted = vi
        .spyOn(fake.client.topup, 'createHostedTopupCheckout')
        .mockImplementation(async () => {
          purchase.read = purchaseRead(latest)
          return hostedRefusal('TOPUP_CHECKOUT_NOT_PAYABLE')
        })
      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Continue to Stripe Checkout',
        }),
      )
      expect(
        await screen.findByRole('heading', { name: heading }),
      ).toBeVisible()
      expect(
        screen.queryByRole('button', { name: 'Continue to Stripe Checkout' }),
      ).toBeNull()
      const restart = screen.queryByRole('button', { name: 'Add credits' })
      if (latest === 'open') expect(restart).toBeEnabled()
      else expect(restart).toBeNull()
      expect(hosted).toHaveBeenCalledOnce()
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  const verification: PendingBillingOperation = {
    ...hostedPendingOperation('https://pay.test/verify', 'op_topup'),
    kind: 'topup',
    authenticationState: 'requires_action',
  }

  async function refusedDuringProcessing(operation?: BillingOperationState) {
    const { fake, purchase } = renderPurchase(purchaseRead('open'), {
      topupQuote: HOSTED_QUOTE,
    })
    const hosted = vi
      .spyOn(fake.client.topup, 'createHostedTopupCheckout')
      .mockImplementation(async () => {
        purchase.read = purchaseRead('processing', verification.id)
        fake.recover.mockImplementation(async () => {
          if (operation) fake.publishOperation(operation)
          return { status: 'ok', value: operation }
        })
        return hostedRefusal('TOPUP_CHECKOUT_NOT_PAYABLE')
      })
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Continue to Stripe Checkout',
      }),
    )
    return { fake, hosted, purchase }
  }

  it('follows only the bound verification after a definitive refusal', async () => {
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    const { fake, hosted } = await refusedDuringProcessing(verification)
    expect(fake.recover).toHaveBeenLastCalledWith({
      operation: { id: verification.id, kind: 'topup' },
      includeSettled: true,
      signal: expect.any(AbortSignal),
    })
    const verify = await screen.findByRole('button', {
      name: 'Complete verification',
    })
    fake.publishOperation({
      ...verification,
      id: 'op_other',
      actionUrl: 'https://pay.test/other',
    })
    await nextTick()
    expect(assign).not.toHaveBeenCalled()
    await userEvent.click(verify)
    expect(assign).toHaveBeenCalledExactlyOnceWith(verification.actionUrl)
    fake.publishOperation(
      topupInFlight({
        authenticationState: 'processing',
        serverPhase: 'in_progress',
      }),
    )
    await screen.findByRole('heading', { name: 'Payment in progress' })
    fake.publishOperation({
      ...settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
      awaitedHere: true,
    })
    await screen.findByRole('heading', { name: '5,275 credits added' })
    expect(hosted).toHaveBeenCalledOnce()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it('keeps capture closed when the followed attempt fails after a definitive refusal', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { fake, hosted, purchase } =
      await refusedDuringProcessing(verification)
    await screen.findByRole('button', { name: 'Complete verification' })
    fake.publishOperation(carriedBalance)
    await screen.findByRole('heading', {
      name: "We couldn't confirm your payment",
    })
    expect(
      screen.queryByRole('button', { name: /pay|continue|verification/i }),
    ).toBeNull()
    purchase.read = purchaseRead('open', verification.id)
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    fake.publishOperation(verification)
    await nextTick()
    expect(screen.getByRole('button', { name: 'Add credits' })).toBeEnabled()
    expect(hosted).toHaveBeenCalledOnce()
    expect(fake.quoteTopup).toHaveBeenCalledOnce()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it('ignores an unrelated recovered payment after a definitive refusal', async () => {
    const { fake, hosted } = await refusedDuringProcessing({
      ...settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
      id: 'op_other',
    })
    await screen.findByRole('heading', {
      name: "We couldn't confirm your payment",
    })
    fake.publishOperation(verification)
    await screen.findByRole('button', { name: 'Complete verification' })
    expect(hosted).toHaveBeenCalledOnce()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it.for(['processing', 'open', 'paid', 'reconciliation_needed'] as const)(
    'preserves the receipt when an in-flight purchase read returns %s after settlement',
    async (status) => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const { fake, hosted } = await refusedDuringProcessing()
      await screen.findByRole('heading', {
        name: "We couldn't confirm your payment",
      })
      let resolveRead!: (read: TopupPurchaseResult) => void
      vi.mocked(fake.client.topup.readTopupPurchase).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRead = resolve
          }),
      )
      await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
      expect(resolveRead).toBeDefined()
      fake.publishOperation({
        ...settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
        awaitedHere: true,
      })
      await nextTick()
      const receipt = { name: '5,275 credits added' }
      expect(screen.getByRole('heading', receipt)).toBeVisible()

      resolveRead(
        purchaseRead(status, status === 'open' ? verification.id : undefined),
      )
      await vi.advanceTimersByTimeAsync(0)

      expect(screen.getByRole('heading', receipt)).toBeVisible()
      expect(hosted).toHaveBeenCalledOnce()
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  it('keeps the original purchase for a retry after a busy response', async () => {
    const { fake } = renderPurchase(purchaseRead('open'), {
      topupQuote: HOSTED_QUOTE,
    })
    const hosted = vi
      .spyOn(fake.client.topup, 'createHostedTopupCheckout')
      .mockResolvedValueOnce(hostedRefusal('TOPUP_CHECKOUT_BUSY'))
      .mockResolvedValue(hostedRefusal('TOPUP_CHECKOUT_NOT_PAYABLE'))
    const checkout = await screen.findByRole('button', {
      name: 'Continue to Stripe Checkout',
    })
    await userEvent.click(checkout)
    await waitFor(() => expect(checkout).toBeEnabled())
    await userEvent.click(checkout)
    expect(
      await screen.findByRole('button', { name: 'Add credits' }),
    ).toBeEnabled()
    const request = {
      amountCents: 2500,
      returnUrl: expect.any(String),
      signal: expect.any(AbortSignal),
      purchaseId: 'tpp_1',
    }
    expect(hosted.mock.calls).toEqual([[request], [request]])
  })

  it('keeps the refused key closed if a later poll reports the purchase open again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { fake, purchase } = renderPurchase(purchaseRead('open'), {
      topupQuote: HOSTED_QUOTE,
    })
    vi.spyOn(fake.client.topup, 'createHostedTopupCheckout').mockImplementation(
      async () => {
        purchase.read = { status: 'error', code: 'REQUEST_FAILED' }
        return hostedRefusal('TOPUP_CHECKOUT_NOT_PAYABLE')
      },
    )
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Continue to Stripe Checkout',
      }),
    )
    await screen.findByRole('heading', {
      name: "We couldn't confirm your payment",
    })
    fake.publishOperation(carriedBalance)
    await nextTick()
    expect(
      screen.getByRole('heading', { name: "We couldn't confirm your payment" }),
    ).toBeVisible()
    purchase.read = purchaseRead('open')
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
    expect(screen.getByRole('button', { name: 'Add credits' })).toBeEnabled()
    expect(
      screen.queryByRole('button', { name: 'Continue to Stripe Checkout' }),
    ).toBeNull()
  })

  const frozenPurchase: TopupPurchaseResult = {
    status: 'ok',
    value: {
      status: 'open',
      purchaseId: 'tpp_1',
      billingOpId: carriedBalance.id,
      amountCents: 2500,
      effectiveMonthlyBudgetCents: 7500,
      autoTopUp: { threshold_credits: 1055, target_credits: 11605 },
    },
  }

  it.for([
    {
      name: 'a different top-up',
      operation: { ...carriedBalance, id: 'op_other' },
    },
    {
      name: 'a subscription',
      operation: { ...carriedBalance, kind: 'subscription' as const },
    },
  ])(
    'refuses a frozen purchase when recovery returns $name',
    async ({ operation }) => {
      const { fake } = renderPurchase(
        frozenPurchase,
        { topupQuote: PAYS_ONCE, recover: { status: 'ok', value: operation } },
        `${AUTO_TOP_UP_PATH}&purchase=tpp_1`,
        autoTopUpReader(),
      )
      await screen.findByRole('heading', { name: 'Checkout not available' })
      expect(
        screen.queryByRole('button', { name: 'Continue to Stripe Checkout' }),
      ).toBeNull()
      expect(form.mounts).toBe(0)
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  it.for([
    { path: 'hosted tax', topupQuote: HOSTED_QUOTE },
    { path: 'in-page', topupQuote: PAYS_ONCE },
  ])(
    'preserves the frozen cap during $path carried-balance recovery without sending an owner limit',
    async ({ topupQuote }) => {
      const reader = autoTopUpReader()
      const { fake } = renderPurchase(
        frozenPurchase,
        {
          topupQuote,
          recover: { status: 'ok', value: carriedBalance },
        },
        `${AUTO_TOP_UP_PATH}&purchase=tpp_1`,
        reader,
      )
      const hosted = vi
        .spyOn(fake.client.topup, 'createHostedTopupCheckout')
        .mockResolvedValue(hostedRefusal('TOPUP_CHECKOUT_NOT_PAYABLE'))
      const checkout = await screen.findByRole('button', {
        name: 'Continue to Stripe Checkout',
      })
      expect(
        screen.getByTestId('checkout-auto-top-up-consent'),
      ).toHaveTextContent('$75.00 a month')
      expect(reader.read).not.toHaveBeenCalled()
      await userEvent.click(checkout)
      expect(hosted.mock.calls[0][0].autoTopUp).toStrictEqual({
        threshold_credits: 1055,
        target_credits: 11605,
      })
      expect(hosted.mock.calls[0][0].carriedBalance).toStrictEqual({
        purchaseId: 'tpp_1',
        expectedBillingOpId: carriedBalance.id,
      })
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  it.for([
    { path: 'in-page', topupQuote: PAYS_ONCE },
    { path: 'hosted tax', topupQuote: HOSTED_QUOTE },
  ])(
    'shows the chosen auto top-up limit during $path carried-balance recovery',
    async ({ topupQuote }) => {
      const { fake } = renderPurchase(
        purchaseRead('open', carriedBalance.id),
        {
          topupQuote,
          recover: { status: 'ok', value: carriedBalance },
          paymentMethods: {
            status: 'ok',
            value: [{ ...VISA, is_default: true }],
          },
        },
        enrollmentPath,
      )
      const hosted = vi
        .spyOn(fake.client.topup, 'createHostedTopupCheckout')
        .mockResolvedValue(hostedRefusal('TOPUP_CHECKOUT_NOT_PAYABLE'))
      const checkout = await screen.findByRole('button', {
        name: 'Continue to Stripe Checkout',
      })
      expect(
        screen.getByTestId('checkout-auto-top-up-consent'),
      ).toHaveTextContent(
        'Top-ups are charged to your default card, Visa ···· 3184, up to $50.00 a month.',
      )
      expect(screen.getByTestId('checkout-auto-top-up')).toHaveTextContent(
        'When your balance drops below 1,055 credits, we buy enough to bring it back to 11,605 credits.',
      )
      expect(hosted).not.toHaveBeenCalled()
      await userEvent.click(checkout)
      expect(hosted).toHaveBeenCalledExactlyOnceWith({
        amountCents: 2500,
        returnUrl: expect.any(String),
        carriedBalance: {
          purchaseId: 'tpp_1',
          expectedBillingOpId: 'op_topup',
        },
        autoTopUp: {
          threshold_credits: 1055,
          target_credits: 11605,
          monthly_budget_cents: 5000,
        },
      })
      expect(
        await screen.findByRole('button', { name: 'Add credits' }),
      ).toBeEnabled()
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  it('requires a new confirmation if a stale quote omitted the hosted requirement', async () => {
    const { fake } = renderPurchase(purchaseRead('open'))
    fake.createInteractiveTopup.mockResolvedValueOnce({
      status: 'error',
      code: 'CONFLICT',
      httpStatus: 409,
      serverCode: readBillingErrorCode({
        code: 'HOSTED_CHECKOUT_REQUIRED',
        message: 'Use Stripe Checkout',
      }),
    })
    const hosted = vi
      .spyOn(fake.client.topup, 'createHostedTopupCheckout')
      .mockResolvedValue({ status: 'error', code: 'NOT_AVAILABLE' })
    await screen.findByText('Add credits · Acme Team')
    await userEvent.click(payButton())
    const checkout = await screen.findByRole('button', {
      name: 'Continue to Stripe Checkout',
    })
    expect(hosted).not.toHaveBeenCalled()
    const summary = screen.getByRole('region', { name: 'Order summary' })
    expect(summary).toHaveTextContent('TaxShown at checkout')
    expect(summary).toHaveTextContent('Total due today$25.00 + tax')

    await userEvent.click(checkout)
    expect(hosted).toHaveBeenCalledExactlyOnceWith({
      amountCents: 2500,
      returnUrl: expect.any(String),
      signal: expect.any(AbortSignal),
      purchaseId: 'tpp_1',
    })
    expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
    expect(fake.createTopupCheckout).not.toHaveBeenCalled()
  })

  it('retries the same purchase after a lost tax checkout response', async () => {
    const { fake } = renderPurchase(purchaseRead('open'), {
      topupQuote: HOSTED_QUOTE,
    })
    const url = 'https://checkout.stripe.com/c/pay/cs_manual'
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    const hosted = vi
      .spyOn(fake.client.topup, 'createHostedTopupCheckout')
      .mockResolvedValueOnce({ status: 'error', code: 'REQUEST_FAILED' })
      .mockResolvedValue({ status: 'ok', url })
    const checkout = await screen.findByRole('button', {
      name: 'Continue to Stripe Checkout',
    })
    await userEvent.click(checkout)
    expect(assign).not.toHaveBeenCalled()
    await userEvent.click(checkout)

    const request = {
      amountCents: 2500,
      returnUrl: `${window.location.origin}/return/topup`,
      signal: expect.any(AbortSignal),
      purchaseId: 'tpp_1',
    }
    expect(hosted.mock.calls).toEqual([[request], [request]])
    expect(assign).toHaveBeenCalledExactlyOnceWith(url)
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it('stops a second tab when hosted payment is processing without an operation', async () => {
    const { fake, purchase } = renderPurchase(purchaseRead('open'), {
      topupQuote: HOSTED_QUOTE,
    })
    const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
    const checkout = await screen.findByRole('button', {
      name: 'Continue to Stripe Checkout',
    })
    purchase.read = purchaseRead('processing')
    await userEvent.click(checkout)
    await waitFor(() => expect(checkout).not.toBeInTheDocument())
    expect(hosted).not.toHaveBeenCalled()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it('keeps tax checkout bound to the carried balance on reload and retry', async () => {
    const { fake, purchase } = renderPurchase(
      purchaseRead('open', carriedBalance.id),
      {
        topupQuote: HOSTED_QUOTE,
        recover: { status: 'ok', value: carriedBalance },
      },
    )
    const hosted = vi
      .spyOn(fake.client.topup, 'createHostedTopupCheckout')
      .mockResolvedValueOnce({ status: 'error', code: 'REQUEST_FAILED' })
      .mockResolvedValue({ status: 'error', code: 'CONFLICT' })
    const checkout = await screen.findByRole('button', {
      name: 'Continue to Stripe Checkout',
    })

    await userEvent.click(checkout)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Payment couldn't be processed",
    )
    purchase.read = purchaseRead('paid', 'op_newer')
    fake.recover.mockResolvedValue({
      status: 'ok',
      value: succeededOperation('op_newer'),
    })
    await userEvent.click(checkout)

    await waitFor(() => expect(checkout).not.toBeInTheDocument())
    const request = {
      amountCents: 2500,
      returnUrl: `${window.location.origin}/return/topup`,
      carriedBalance: { purchaseId: 'tpp_1', expectedBillingOpId: 'op_topup' },
    }
    expect(hosted.mock.calls).toEqual([[request], [request]])
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it.for([
    { name: 'omitted', quote: PAYS_ONCE },
    {
      name: 'false',
      quote: {
        status: 'ok',
        value: { ...PAYS_ONCE.value, hostedCheckoutRequired: false },
      } satisfies TopupQuoteResult,
    },
  ])(
    'pays through the original purchase when the hosted requirement is $name',
    async ({ quote }) => {
      const { fake } = renderPurchase(purchaseRead('open'), {
        topupQuote: quote,
        topup: SUCCEEDED,
      })
      await screen.findByText('Add credits · Acme Team')

      await userEvent.click(payButton())

      await waitFor(() =>
        expect(fake.createInteractiveTopup).toHaveBeenCalledOnce(),
      )
      expect(fake.createInteractiveTopup.mock.calls[0][0]).toMatchObject({
        purchaseId: 'tpp_1',
        payment: { savedPaymentMethodId: 'pm_visa' },
      })
    },
  )

  it('offers the original amount after a carried balance and lets the customer retry a lost checkout response', async () => {
    const operation: FailedBillingOperation = {
      ...pendingOperation('op_topup'),
      phase: 'failed',
      declineReason: 'generic',
      retryable: false,
      hostedCheckoutAmountCents: 2500,
    }
    const { fake } = renderPurchase(purchaseRead('open'), {
      topup: { status: 'declined', operation },
    })
    const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_carry'
    const hosted = vi
      .spyOn(fake.client.topup, 'createHostedTopupCheckout')
      .mockResolvedValue({ status: 'ok', url: checkoutUrl })
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    await screen.findByText('Add credits · Acme Team')
    await userEvent.click(payButton())

    const fallback = await screen.findByRole('button', {
      name: 'Continue to Stripe Checkout',
    })
    expect(hosted).not.toHaveBeenCalled()
    hosted.mockResolvedValueOnce({
      status: 'error',
      code: 'REQUEST_FAILED',
    })

    await userEvent.click(fallback)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Payment couldn't be processed",
    )
    expect(hosted).toHaveBeenCalledOnce()

    await userEvent.click(fallback)
    await waitFor(() => expect(assign).toHaveBeenCalledWith(checkoutUrl))
    const request = {
      amountCents: 2500,
      returnUrl: `${window.location.origin}/return/topup`,
      carriedBalance: { purchaseId: 'tpp_1', expectedBillingOpId: 'op_topup' },
    }
    expect(hosted.mock.calls).toEqual([[request], [request]])
    expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
  })

  it('keeps following the known payment after a purchase read fails', async () => {
    const pending = topupInFlight({
      authenticationState: 'processing',
      serverPhase: 'in_progress',
    })
    const { fake, purchase } = renderPurchase(
      purchaseRead('processing', pending.id),
      { recover: { status: 'ok', value: pending } },
    )
    await screen.findByRole('heading', { name: 'Payment in progress' })
    purchase.read = { status: 'error', code: 'REQUEST_FAILED' }
    fake.publishOperation({ ...pending, phase: 'timed_out' })
    await screen.findByRole('heading', {
      name: "We couldn't confirm your payment",
    })

    const receipt = settledTopup({
      amountChargedCents: 2716,
      creditsAdded: 5275,
    })
    fake.publishOperation({ ...receipt, id: 'op_other' })
    await nextTick()
    expect(screen.queryByTestId('checkout-ending-receipt')).toBeNull()
    fake.publishOperation({ ...receipt, id: pending.id, awaitedHere: true })
    expect(
      await screen.findByTestId('checkout-ending-receipt'),
    ).toHaveTextContent('Amount paid$27.16')
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it.for([
    {
      reason: 'another top-up',
      value: { ...topupInFlight({}), id: 'op_other' },
    },
    {
      reason: 'a subscription',
      value: { ...topupInFlight({}), kind: 'subscription' },
    },
    { reason: 'no operation', value: undefined },
  ] as const)(
    'rechecks a processing purchase when recovery returns $reason',
    async ({ value }) => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const receipt = settledTopup({
        amountChargedCents: 2716,
        creditsAdded: 5275,
      })
      const { fake, purchase } = renderPurchase(
        purchaseRead('processing', receipt.id),
        {
          recover: { status: 'ok', value },
        },
      )
      await screen.findByRole('heading', {
        name: "We couldn't confirm your payment",
      })
      expect(
        screen.queryByRole('button', { name: /pay|continue to stripe/i }),
      ).toBeNull()
      purchase.read = purchaseRead('paid', receipt.id)
      fake.recover.mockResolvedValue({ status: 'ok', value: receipt })
      await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)
      expect(screen.getByTestId('checkout-ending-receipt')).toHaveTextContent(
        'Amount paid$27.16',
      )
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  it('follows only the operation named by a processing purchase', async () => {
    const pending = topupInFlight({
      authenticationState: 'processing',
      serverPhase: 'in_progress',
    })
    const { fake } = renderPurchase(purchaseRead('processing', pending.id), {
      recover: { status: 'ok', value: pending },
    })
    await screen.findByRole('heading', { name: 'Payment in progress' })
    fake.publishOperation({
      ...settledTopup({ amountChargedCents: 9999, creditsAdded: 22222 }),
      id: 'op_unrelated',
    })
    await nextTick()
    expect(
      screen.getByRole('heading', { name: 'Payment in progress' }),
    ).toBeVisible()
    fake.publishOperation({
      ...settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
      id: pending.id,
      awaitedHere: true,
    })
    await screen.findByRole('heading', { name: '5,275 credits added' })
  })

  it('offers hosted recovery when the purchase followed on reload later fails', async () => {
    const pending = topupInFlight({
      authenticationState: 'processing',
      serverPhase: 'in_progress',
    })
    const { fake } = renderPurchase(purchaseRead('processing', pending.id), {
      recover: { status: 'ok', value: pending },
    })
    const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
    await screen.findByRole('heading', { name: 'Payment in progress' })
    expect(fake.recover).toHaveBeenCalledWith({
      includeSettled: true,
      operation: { id: pending.id, kind: 'topup' },
      signal: expect.any(AbortSignal),
    })

    const failed: FailedBillingOperation = {
      ...pending,
      phase: 'failed',
      declineReason: 'generic',
      retryable: false,
      hostedCheckoutAmountCents: 2500,
    }
    fake.publishOperation({
      ...failed,
      id: 'op_other_purchase',
      hostedCheckoutAmountCents: 1000,
    })
    await nextTick()
    expect(
      screen.queryByRole('button', { name: 'Continue to Stripe Checkout' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Checkout not available' }),
    ).not.toBeInTheDocument()

    fake.publishOperation(failed)

    expect(
      await screen.findByRole('button', {
        name: 'Continue to Stripe Checkout',
      }),
    ).toBeEnabled()
    expect(
      screen.queryByRole('button', { name: 'Pay' }),
    ).not.toBeInTheDocument()
    expect(hosted).not.toHaveBeenCalled()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it.for([
    {
      mismatch: 'link',
      path: PURCHASE_PATH.replace('amount_cents=2500', 'amount_cents=1000'),
    },
    { mismatch: 'quote', path: PURCHASE_PATH },
  ])(
    'refuses recovery when the $mismatch amount differs from the original purchase',
    async ({ path }) => {
      const operation: FailedBillingOperation = {
        ...topupInFlight({}),
        phase: 'failed',
        declineReason: 'generic',
        retryable: false,
        hostedCheckoutAmountCents: 2500,
      }
      const { fake } = renderPurchase(
        purchaseRead('open', operation.id),
        {
          recover: { status: 'ok', value: operation },
          topupQuote: {
            status: 'ok',
            value: { ...PAYS_ONCE.value, amountCents: 1000, credits: 2110 },
          },
        },
        path,
      )
      const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')

      expect(
        await screen.findByRole('heading', { name: 'Checkout not available' }),
      ).toBeVisible()
      expect(screen.getByTestId('checkout-ending-code')).toHaveTextContent(
        'PURCHASE_NOT_PAYABLE_HERE',
      )
      expect(
        screen.queryByRole('button', { name: 'Continue to Stripe Checkout' }),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Pay' }),
      ).not.toBeInTheDocument()
      expect(hosted).not.toHaveBeenCalled()
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  it('does not open hosted checkout if another tab paid the purchase', async () => {
    const operation: FailedBillingOperation = {
      ...pendingOperation('op_topup'),
      phase: 'failed',
      declineReason: 'generic',
      retryable: false,
      hostedCheckoutAmountCents: 2500,
    }
    const { fake, purchase } = renderPurchase(purchaseRead('open'), {
      topup: { status: 'declined', operation },
    })
    const hosted = vi
      .spyOn(fake.client.topup, 'createHostedTopupCheckout')
      .mockResolvedValue({ status: 'error', code: 'CONFLICT' })
    await screen.findByText('Add credits · Acme Team')
    await userEvent.click(payButton())

    const fallback = await screen.findByRole('button', {
      name: 'Continue to Stripe Checkout',
    })
    purchase.read = purchaseRead('paid', 'op_newer')
    fake.recover.mockResolvedValue({
      status: 'ok',
      value: succeededOperation('op_newer'),
    })
    await userEvent.click(fallback)

    await waitFor(() => expect(fallback).not.toBeInTheDocument())
    expect(hosted).toHaveBeenCalledWith(
      expect.objectContaining({
        carriedBalance: {
          purchaseId: 'tpp_1',
          expectedBillingOpId: 'op_topup',
        },
      }),
    )
  })

  it.for<{ name: string; read: TopupPurchaseResult; heading: string }>([
    {
      name: 'a newer Continue replaced it',
      read: purchaseRead('superseded'),
      heading: 'Checkout not available',
    },
    {
      name: 'it expired',
      read: purchaseRead('expired'),
      heading: 'Checkout not available',
    },
    {
      name: 'it belongs to the account signed in before',
      read: purchaseRefused('PURCHASE_NOT_FOUND', 404),
      heading: 'Checkout not available',
    },
    {
      name: 'it cannot be read, so money may still be moving',
      read: { status: 'error', code: 'REQUEST_FAILED', httpStatus: 503 },
      heading: "Couldn't load your checkout",
    },
  ])('offers no Pay on arrival when $name', async ({ read, heading }) => {
    const { fake } = renderPurchase(read)

    expect(await screen.findByRole('heading', { name: heading })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Pay' })).toBeNull()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    expect(fake.recover).not.toHaveBeenCalled()
  })

  it.for([
    {
      name: 'a reload after the purchase was paid, though the page kept no pointer',
      read: purchaseRead('paid', 'op_topup'),
      heading: 'Already completed',
    },
    {
      name: 'a hosted checkout reload after the purchase was paid',
      read: purchaseRead('paid', 'op_topup'),
      heading: 'Already completed',
      hostedCheckout: true,
    },
    {
      name: 'a reload while its attempt is still unresolved',
      read: purchaseRead('processing', 'op_topup'),
      heading: 'Payment in progress',
    },
  ])(
    'follows the purchase’s own attempt on $name, and resends nothing',
    async ({ read, heading, hostedCheckout = false }) => {
      const operation =
        heading === 'Already completed'
          ? settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 })
          : topupInFlight({
              authenticationState: 'processing',
              serverPhase: 'in_progress',
            })
      const { fake } = renderPurchase(read, {
        topupQuote: hostedCheckout ? HOSTED_QUOTE : PAYS_ONCE,
        recover: { status: 'ok', value: operation },
      })
      const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')

      expect(
        await screen.findByRole('heading', { name: heading }),
      ).toBeVisible()
      expect(fake.recover).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: { id: 'op_topup', kind: 'topup' },
        }),
      )
      expect(hosted).not.toHaveBeenCalled()
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  it('after an unanswered Pay, a Pay with another card that Cloud refuses for the unresolved attempt follows that attempt instead of charging', async () => {
    const { fake, purchase } = renderPurchase(purchaseRead('open'))
    fake.createInteractiveTopup
      .mockResolvedValueOnce(NO_ANSWER)
      .mockResolvedValueOnce({
        status: 'error',
        code: 'CONFLICT',
        httpStatus: 409,
        serverCode: readBillingErrorCode({
          code: 'PURCHASE_ATTEMPT_IN_PROGRESS',
          message: 'refused',
        }),
      })
    await screen.findByText('Add credits · Acme Team')
    await userEvent.click(payButton())
    await waitFor(() => expect(payButton()).toBeEnabled())
    purchase.read = purchaseRead('processing', 'op_topup')
    fake.recover.mockResolvedValue({
      status: 'ok',
      value: topupInFlight({
        authenticationState: 'processing',
        serverPhase: 'in_progress',
      }),
    })

    await userEvent.click(savedPicker())
    await userEvent.click(await screen.findByRole('option', { name: /4402/ }))
    await userEvent.click(payButton())

    expect(
      await screen.findByRole('heading', { name: 'Payment in progress' }),
    ).toBeVisible()
    expect(fake.createInteractiveTopup).toHaveBeenCalledTimes(2)
    expect(fake.recover).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: { id: 'op_topup', kind: 'topup' } }),
    )
  })

  it('keeps the new key if recovery repeats a decline seen on this page', async () => {
    const { fake, purchase } = renderPurchase(purchaseRead('open'))
    const declined = {
      ...failedOperation('card_declined', 'op_declined'),
      kind: 'topup',
      phase: 'failed',
      declineReason: 'card_declined',
      retryable: true,
    } as const
    fake.createInteractiveTopup
      .mockResolvedValueOnce({ status: 'declined', operation: declined })
      .mockResolvedValueOnce(NO_ANSWER)
      .mockResolvedValueOnce(SUCCEEDED)
    await screen.findByText('Add credits · Acme Team')
    await userEvent.click(payButton())
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Payment declined'),
    )
    purchase.read = purchaseRead('open', declined.id)
    fake.recover.mockResolvedValue({ status: 'ok', value: declined })

    await userEvent.click(payButton())
    await waitFor(() => expect(payButton()).toBeEnabled())
    await userEvent.click(payButton())

    expect(fake.createInteractiveTopup).toHaveBeenCalledTimes(3)
    const [first, second, retry] = fake.createInteractiveTopup.mock.calls
    expect(second[0].idempotencyKey).not.toBe(first[0].idempotencyKey)
    expect(retry).toStrictEqual(second)
  })

  it.for([undefined, 'op_old'])(
    'starts a new key after recovery finds a newly failed operation, previously %s',
    async (previous) => {
      const { fake, purchase } = renderPurchase(purchaseRead('open', previous))
      fake.createInteractiveTopup
        .mockResolvedValueOnce(NO_ANSWER)
        .mockResolvedValueOnce(SUCCEEDED)
      await screen.findByText('Add credits · Acme Team')
      purchase.read = purchaseRead('open', 'op_topup')
      fake.recover.mockResolvedValue({
        status: 'ok',
        value: {
          ...failedOperation('card_declined', 'op_topup'),
          kind: 'topup',
          phase: 'failed',
          declineReason: 'card_declined',
          retryable: true,
        },
      })

      await userEvent.click(payButton())
      await waitFor(() => expect(payButton()).toBeEnabled())
      await userEvent.click(payButton())

      await waitFor(() =>
        expect(fake.createInteractiveTopup).toHaveBeenCalledTimes(2),
      )
      const [first, next] = fake.createInteractiveTopup.mock.calls.map(
        ([request]) => request,
      )
      expect(next.payment).toStrictEqual(first.payment)
      expect(next.idempotencyKey).not.toBe(first.idempotencyKey)
    },
  )

  it('says nothing was charged when Cloud ended the purchase’s attempt unpaid, and the same card pays again under a new key', async () => {
    const { fake } = renderPurchase(purchaseRead('open'))
    fake.createInteractiveTopup
      .mockResolvedValueOnce(PREVIOUS_ATTEMPT_FAILED)
      .mockResolvedValueOnce(SUCCEEDED)
    await screen.findByText('Add credits · Acme Team')

    await userEvent.click(payButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      PREVIOUS_ATTEMPT_FAILED_COPY,
    )
    expect(payButton()).toBeEnabled()
    await userEvent.click(payButton())

    await waitFor(() =>
      expect(fake.createInteractiveTopup).toHaveBeenCalledTimes(2),
    )
    const [first, next] = fake.createInteractiveTopup.mock.calls.map(
      ([request]) => request,
    )
    expect(next.purchaseId).toBe('tpp_1')
    expect(next.payment).toStrictEqual(first.payment)
    expect(next.idempotencyKey).not.toBe(first.idempotencyKey)
  })

  it.for<{
    name: string
    latest: TopupPurchaseResult
    recovered: BillingOperationState
    heading: string
  }>([
    {
      name: 'paid in another tab',
      latest: purchaseRead('paid', 'op_paid'),
      recovered: {
        ...settledTopup({ amountChargedCents: 2500, creditsAdded: 5275 }),
        id: 'op_paid',
      },
      heading: 'Already completed',
    },
    {
      name: 'still processing in another tab',
      latest: purchaseRead('processing', 'op_paid'),
      recovered: {
        ...topupInFlight({
          authenticationState: 'processing',
          serverPhase: 'in_progress',
        }),
        id: 'op_paid',
      },
      heading: 'Payment in progress',
    },
  ])(
    'follows a purchase $name when a replayed key answers PREVIOUS_OPERATION_FAILED, and offers no Pay',
    async ({ latest, recovered, heading }) => {
      const { fake, purchase } = renderPurchase(purchaseRead('open'))
      fake.createInteractiveTopup
        .mockResolvedValueOnce(NO_ANSWER)
        .mockResolvedValueOnce(PREVIOUS_ATTEMPT_FAILED)
      await screen.findByText('Add credits · Acme Team')
      await userEvent.click(payButton())
      await waitFor(() => expect(payButton()).toBeEnabled())
      purchase.read = latest
      fake.recover.mockResolvedValue({ status: 'ok', value: recovered })

      await userEvent.click(payButton())

      expect(
        await screen.findByRole('heading', { name: heading }),
      ).toBeVisible()
      expect(
        screen.queryByText(PREVIOUS_ATTEMPT_FAILED_COPY),
      ).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Pay' })).toBeNull()
      expect(fake.createInteractiveTopup).toHaveBeenCalledTimes(2)
    },
  )

  it('says nothing was charged when the purchase re-read finds the failed operation this Pay left, and the same card pays again under a new key', async () => {
    const { fake, purchase } = renderPurchase(purchaseRead('open'))
    fake.createInteractiveTopup
      .mockResolvedValueOnce(PREVIOUS_ATTEMPT_FAILED)
      .mockResolvedValueOnce(SUCCEEDED)
    await screen.findByText('Add credits · Acme Team')
    purchase.read = purchaseRead('open', 'op_topup')
    fake.recover.mockResolvedValue({
      status: 'ok',
      value: {
        ...failedOperation('generic', 'op_topup'),
        phase: 'failed',
        declineReason: 'generic',
        retryable: true,
      },
    })

    await userEvent.click(payButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      PREVIOUS_ATTEMPT_FAILED_COPY,
    )
    expect(fake.recover).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: { id: 'op_topup', kind: 'topup' } }),
    )
    expect(payButton()).toBeEnabled()
    await userEvent.click(payButton())

    await waitFor(() =>
      expect(fake.createInteractiveTopup).toHaveBeenCalledTimes(2),
    )
    const [first, next] = fake.createInteractiveTopup.mock.calls.map(
      ([request]) => request,
    )
    expect(next.payment).toStrictEqual(first.payment)
    expect(next.idempotencyKey).not.toBe(first.idempotencyKey)
  })

  it('offers Stripe Checkout for a carried balance when a replayed key answers PREVIOUS_OPERATION_FAILED', async () => {
    const { fake, purchase } = renderPurchase(purchaseRead('open'))
    fake.createInteractiveTopup
      .mockResolvedValueOnce(NO_ANSWER)
      .mockResolvedValueOnce(PREVIOUS_ATTEMPT_FAILED)
    await screen.findByText('Add credits · Acme Team')
    await userEvent.click(payButton())
    await waitFor(() => expect(payButton()).toBeEnabled())
    purchase.read = purchaseRead('open', carriedBalance.id)
    fake.recover.mockResolvedValue({ status: 'ok', value: carriedBalance })

    await userEvent.click(payButton())

    expect(
      await screen.findByRole('button', {
        name: 'Continue to Stripe Checkout',
      }),
    ).toBeVisible()
    expect(
      screen.queryByText(PREVIOUS_ATTEMPT_FAILED_COPY),
    ).not.toBeInTheDocument()
    expect(fake.createInteractiveTopup).toHaveBeenCalledTimes(2)
  })

  async function expectSupersededEnding() {
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    expect(
      await screen.findByRole('heading', { name: 'Checkout not available' }),
    ).toBeVisible()
    expect(
      screen.getByText(
        'This purchase is no longer available. Check your payment status before starting Add credits again.',
      ),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Pay' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Add credits' }))
    expect(assign).toHaveBeenCalledExactlyOnceWith(
      'https://testplatform.comfy.org/settings/billing?workspace=ws-team',
    )
  }

  it('sends a superseded purchase link to Billing', async () => {
    const { fake } = renderPurchase(purchaseRead('superseded'))

    await expectSupersededEnding()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it('sends a purchase superseded before the Stripe handoff to Billing', async () => {
    const { fake, purchase } = renderPurchase(purchaseRead('open'), {
      topupQuote: HOSTED_QUOTE,
    })
    const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
    const checkout = await screen.findByRole('button', {
      name: 'Continue to Stripe Checkout',
    })
    purchase.read = purchaseRead('superseded')

    await userEvent.click(checkout)

    await expectSupersededEnding()
    expect(hosted).not.toHaveBeenCalled()
  })

  it('sends a stale page to Billing when Cloud refuses its Pay as superseded', async () => {
    const { fake, purchase } = renderPurchase(purchaseRead('open'))
    fake.createInteractiveTopup.mockResolvedValueOnce({
      status: 'error',
      code: 'CONFLICT',
      httpStatus: 409,
      serverCode: readBillingErrorCode({
        code: 'PURCHASE_SUPERSEDED',
        message: 'refused',
      }),
    })
    await screen.findByText('Add credits · Acme Team')
    purchase.read = purchaseRead('superseded')

    await userEvent.click(payButton())

    await expectSupersededEnding()
    expect(fake.createInteractiveTopup).toHaveBeenCalledOnce()
  })

  it('offers no Pay and creates no unbound checkout when the quote names no payment configuration, so a stale page cannot pay beside its replacement', async () => {
    const { fake } = renderPurchase(purchaseRead('open'), {
      topupQuote: QUOTED,
    })
    const hosted = vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')

    expect(
      await screen.findByRole('heading', { name: 'Checkout not available' }),
    ).toBeVisible()
    expect(screen.getByText(/Start Add credits again in Comfy/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Pay' })).toBeNull()
    expect(hosted).not.toHaveBeenCalled()
    expect(fake.createTopupCheckout).not.toHaveBeenCalled()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it('sends a new card’s bank check back to the same purchase, so the returned page recovers it without a stored pointer', async () => {
    const { fake } = renderPurchase(purchaseRead('open'), {
      paymentMethods: { status: 'ok', value: [] },
      topup: SUCCEEDED,
    })
    await screen.findByText('Add credits · Acme Team')
    readyCardForm()

    form.emit('confirm', 'ctoken_1', 'card')

    await waitFor(() =>
      expect(fake.createInteractiveTopup).toHaveBeenCalledOnce(),
    )
    const { payment, purchaseId } = fake.createInteractiveTopup.mock.calls[0][0]
    assert('returnUrl' in payment)
    expect(purchaseId).toBe('tpp_1')
    expect(new URL(payment.returnUrl).searchParams.get('purchase')).toBe(
      'tpp_1',
    )
  })
})

const SERVED_SETTINGS: AutoReloadSettings = {
  auto_top_up_conflict: false,
  card_expiry: null,
  configured: false,
  cycle_resets_at: null,
  declined_payment_method: null,
  disabled_reason: null,
  enabled: false,
  last_failure_at: null,
  last_failure_reason: null,
  max_monthly_budget_cents: 100000,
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
}

function autoTopUpReader(): AutoTopUpReader {
  return {
    read: vi.fn<AutoTopUpReader['read']>(async () => ({
      status: 'ok',
      value: {
        scope: { userId: 'uid-1', workspaceId: 'ws-team', role: 'owner' },
        settings: SERVED_SETTINGS,
        readAt: 0,
      },
    })),
    getSnapshot: () => undefined,
    invalidate: () => {},
    dispose: () => {},
  }
}

function renderAutoTopUp(
  path: string,
  paymentMethods: BillingResult<readonly SavedPaymentMethod[]> = {
    status: 'ok',
    value: [],
  },
  topupQuote: TopupQuoteResult = QUOTED,
  purchase?: TopupPurchaseResult,
  settingsReader = autoTopUpReader(),
) {
  recordBillingEntry(parseBillingEntry(path))
  const fake = createFakeBillingClient({
    capabilities: { can_top_up: true },
    topupQuote,
    topup: SUCCEEDED,
    paymentMethods,
  })
  if (purchase !== undefined)
    fake.client.topup.readTopupPurchase = async () => purchase
  const createHostedTopupCheckout = vi
    .spyOn(fake.client.topup, 'createHostedTopupCheckout')
    .mockResolvedValue({
      status: 'ok',
      url: 'https://checkout.stripe.com/c/pay/cs_test_1',
    })
  const { unmount } = render(FullPageTopupView, {
    global: {
      plugins: [createBillingI18n()],
      provide: {
        [BILLING_CLIENT_KEY]: fake.client,
        [AUTO_TOP_UP_SETTINGS_KEY]: settingsReader,
      },
    },
  })
  return { fake, createHostedTopupCheckout, unmount }
}

describe('FullPageTopupView with auto top-up from the link', () => {
  beforeEach(() => {
    form.mounts = 0
  })

  it('opens a purchase with the chosen limit before confirming taxed enrollment', async () => {
    const replace = vi
      .spyOn(window.location, 'replace')
      .mockImplementation(() => {})
    const { fake, createHostedTopupCheckout } = renderAutoTopUp(
      `${AUTO_TOP_UP_PATH}&auto_top_up_monthly_budget_cents=5000`,
      { status: 'ok', value: [{ ...VISA, is_default: true }] },
      HOSTED_QUOTE,
    )
    const create = vi
      .spyOn(fake.client.topup, 'createTopupPurchase')
      .mockResolvedValue(purchaseRead('open'))
    const next = await screen.findByRole('button', {
      name: 'Review auto top-up terms',
    })
    expect(create).not.toHaveBeenCalled()
    expect(
      screen.getByTestId('checkout-auto-top-up-consent'),
    ).toHaveTextContent('$50')
    await userEvent.click(next)
    expect(createHostedTopupCheckout).not.toHaveBeenCalled()
    expect(replace).toHaveBeenCalledOnce()
    const url = new URL(replace.mock.calls[0][0])
    expect(url.searchParams.get('purchase')).toBe('tpp_1')
    expect(url.searchParams.get('auto_top_up_monthly_budget_cents')).toBe(
      '5000',
    )
    expect(create).toHaveBeenCalledExactlyOnceWith({
      amountCents: 2500,
      signal: expect.any(AbortSignal),
      autoTopUp: {
        threshold_credits: 1055,
        target_credits: 11605,
        monthly_budget_cents: 5000,
      },
    })
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    expect(fake.createTopupCheckout).not.toHaveBeenCalled()
  })

  it('waits for the served maximum and allows a retry when it cannot load', async () => {
    const replace = vi
      .spyOn(window.location, 'replace')
      .mockImplementation(() => {})
    const reader = autoTopUpReader()
    const settings = await autoTopUpReader().read()
    type Answer = Awaited<ReturnType<AutoTopUpReader['read']>>
    let settle: (answer: Answer) => void = () => {}
    vi.mocked(reader.read).mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve
        }),
    )
    const { fake, createHostedTopupCheckout } = renderAutoTopUp(
      AUTO_TOP_UP_PATH,
      undefined,
      HOSTED_QUOTE,
      undefined,
      reader,
    )
    const create = vi
      .spyOn(fake.client.topup, 'createTopupPurchase')
      .mockResolvedValue(purchaseRead('open'))
    await waitFor(() => expect(reader.read).toHaveBeenCalledOnce())
    await nextTick()
    expect(
      screen.queryByRole('button', { name: 'Review auto top-up terms' }),
    ).toBeNull()
    settle({ status: 'error', code: 'REQUEST_FAILED' })
    const retry = await screen.findByRole('button', { name: 'Try again' })
    expect(createHostedTopupCheckout).not.toHaveBeenCalled()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    await userEvent.click(retry)
    expect(reader.read).toHaveBeenCalledTimes(2)
    expect(
      screen.queryByRole('button', { name: 'Review auto top-up terms' }),
    ).toBeNull()
    settle(settings)
    const checkout = await screen.findByRole('button', {
      name: 'Review auto top-up terms',
    })
    expect(checkout).toBeEnabled()
    expect(
      screen.getByTestId('checkout-auto-top-up-consent'),
    ).toHaveTextContent('$1,000.00 a month')
    await userEvent.click(checkout)
    expect(createHostedTopupCheckout).not.toHaveBeenCalled()
    expect(replace).toHaveBeenCalledOnce()
    expect(
      new URL(replace.mock.calls[0][0]).searchParams.has(
        'auto_top_up_monthly_budget_cents',
      ),
    ).toBe(false)
    expect(create).toHaveBeenCalledOnce()
    expect(create.mock.calls[0][0].autoTopUp).toStrictEqual({
      threshold_credits: 1055,
      target_credits: 11605,
    })
  })

  it('moves a stale quote to consent review only for the enrollment conflict', async () => {
    const replace = vi
      .spyOn(window.location, 'replace')
      .mockImplementation(() => {})
    const { fake, createHostedTopupCheckout } = renderAutoTopUp(
      `${AUTO_TOP_UP_PATH}&auto_top_up_monthly_budget_cents=5000`,
    )
    createHostedTopupCheckout.mockResolvedValue(
      hostedRefusal('TOPUP_ENROLLMENT_PURCHASE_REQUIRED'),
    )
    const create = vi
      .spyOn(fake.client.topup, 'createTopupPurchase')
      .mockResolvedValue(purchaseRead('open'))
    await screen.findByTestId('checkout-auto-top-up-consent')
    await userEvent.click(payButton())
    await waitFor(() => expect(replace).toHaveBeenCalledOnce())
    expect(createHostedTopupCheckout).toHaveBeenCalledOnce()
    expect(create).toHaveBeenCalledExactlyOnceWith({
      amountCents: 2500,
      signal: expect.any(AbortSignal),
      autoTopUp: {
        threshold_credits: 1055,
        target_credits: 11605,
        monthly_budget_cents: 5000,
      },
    })
  })

  it('stops before Stripe when opening the enrollment purchase fails', async () => {
    const replace = vi
      .spyOn(window.location, 'replace')
      .mockImplementation(() => {})
    const { fake, createHostedTopupCheckout } = renderAutoTopUp(
      AUTO_TOP_UP_PATH,
      undefined,
      HOSTED_QUOTE,
    )
    const create = vi
      .spyOn(fake.client.topup, 'createTopupPurchase')
      .mockResolvedValue({ status: 'error', code: 'REQUEST_FAILED' })
    const review = await screen.findByRole('button', {
      name: 'Review auto top-up terms',
    })
    await userEvent.click(review)
    await waitFor(() => expect(review).toBeEnabled())
    expect(create).toHaveBeenCalledOnce()
    expect(replace).not.toHaveBeenCalled()
    expect(createHostedTopupCheckout).not.toHaveBeenCalled()
  })

  it('shows an above-limit hosted Pay refusal inline', async () => {
    const user = userEvent.setup()
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    const { createHostedTopupCheckout } = renderAutoTopUp(
      `${AUTO_TOP_UP_PATH}&auto_top_up_monthly_budget_cents=5000`,
    )
    createHostedTopupCheckout.mockResolvedValue({
      status: 'error',
      code: 'INVALID_AMOUNT',
      details: { reason: 'above_max' },
    })
    await screen.findByTestId('checkout-auto-top-up-consent')

    await user.click(payButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(ABOVE_LIMIT_COPY)
    expect(payButton()).toBeEnabled()
    expect(assign).not.toHaveBeenCalled()
    expect(screen.queryByTestId('checkout-ending')).toBeNull()
  })

  it('shows the consent with the chosen monthly limit and pays on the hosted checkout with the settings', async () => {
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    const { fake, createHostedTopupCheckout } = renderAutoTopUp(
      `${AUTO_TOP_UP_PATH}&auto_top_up_monthly_budget_cents=5000`,
      { status: 'ok', value: [{ ...VISA, is_default: true }] },
    )

    expect(
      await screen.findByTestId('checkout-auto-top-up-consent'),
    ).toHaveTextContent(
      'Top-ups are charged to your default card, Visa ···· 3184, up to $50.00 a month.',
    )
    expect(screen.getByTestId('checkout-auto-top-up')).toHaveTextContent(
      'When your balance drops below 1,055 credits, we buy enough to bring it back to 11,605 credits.',
    )
    expect(form.mounts).toBe(0)

    await userEvent.click(payButton())

    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        'https://checkout.stripe.com/c/pay/cs_test_1',
      ),
    )
    expect(createHostedTopupCheckout).toHaveBeenCalledExactlyOnceWith({
      amountCents: 2500,
      returnUrl: `${window.location.origin}/return/topup`,
      signal: expect.any(AbortSignal),
      autoTopUp: {
        threshold_credits: 1055,
        target_credits: 11605,
        monthly_budget_cents: 5000,
      },
    })
    expect(fake.createTopupCheckout).not.toHaveBeenCalled()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it('names the served monthly maximum when the link sets no limit, and sends none', async () => {
    vi.spyOn(window.location, 'assign').mockImplementation(() => {})
    const { createHostedTopupCheckout } = renderAutoTopUp(AUTO_TOP_UP_PATH)

    await waitFor(() =>
      expect(
        screen.getByTestId('checkout-auto-top-up-consent'),
      ).toHaveTextContent(
        'Top-ups are charged to the card you pay with, up to the current workspace maximum of $1,000.00 a month.',
      ),
    )
    await userEvent.click(payButton())

    await waitFor(() =>
      expect(createHostedTopupCheckout).toHaveBeenCalledWith(
        expect.objectContaining({
          autoTopUp: { threshold_credits: 1055, target_credits: 11605 },
        }),
      ),
    )
  })

  it.for([
    { payment: 'hosted', topupQuote: QUOTED },
    { payment: 'in-page', topupQuote: PAYS_ONCE },
  ])(
    'names neither card as certain when the saved cards cannot be read on the $payment payment, since an existing default card is kept',
    async ({ topupQuote }) => {
      renderAutoTopUp(
        `${AUTO_TOP_UP_PATH}&auto_top_up_monthly_budget_cents=5000`,
        { status: 'error', code: 'REQUEST_FAILED' },
        topupQuote,
      )

      expect(
        await screen.findByTestId('checkout-auto-top-up-consent'),
      ).toHaveTextContent(
        'Top-ups are charged to your default card, or to the card you pay with if you have none, up to $50.00 a month.',
      )
    },
  )

  it('does not leave for a hosted checkout that answers after the page is gone', async () => {
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    const { createHostedTopupCheckout, unmount } = renderAutoTopUp(
      `${AUTO_TOP_UP_PATH}&auto_top_up_monthly_budget_cents=5000`,
    )
    let resolve!: (
      result: Awaited<ReturnType<typeof createHostedTopupCheckout>>,
    ) => void
    const promise = new Promise<
      Awaited<ReturnType<typeof createHostedTopupCheckout>>
    >((settle) => {
      resolve = settle
    })
    createHostedTopupCheckout.mockReturnValue(promise)
    await screen.findByTestId('checkout-auto-top-up-consent')
    await userEvent.click(payButton())
    await waitFor(() => expect(createHostedTopupCheckout).toHaveBeenCalled())

    const { signal } = createHostedTopupCheckout.mock.calls[0][0]
    expect(signal?.aborted).toBe(false)
    unmount()
    expect(signal?.aborted).toBe(true)
    resolve({ status: 'ok', url: 'https://checkout.stripe.com/c/pay/cs_late' })
    await promise

    expect(assign).not.toHaveBeenCalled()
  })

  it('keeps the page and shows the refusal when the hosted checkout is refused', async () => {
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    const { createHostedTopupCheckout } = renderAutoTopUp(
      `${AUTO_TOP_UP_PATH}&auto_top_up_monthly_budget_cents=5000`,
    )
    createHostedTopupCheckout.mockResolvedValue({
      status: 'error',
      code: 'REQUEST_FAILED',
      httpStatus: 400,
      serverMessage: 'Auto top-up is not available for this workspace.',
    })
    await screen.findByTestId('checkout-auto-top-up-consent')

    await userEvent.click(payButton())

    await waitFor(() => expect(payButton()).toBeEnabled())
    expect(createHostedTopupCheckout).toHaveBeenCalledOnce()
    expect(assign).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })

  it('pays a quote with a payment configuration in the page, the consent above Saved or Add new, and sends the settings with that payment', async () => {
    const { fake, createHostedTopupCheckout } = renderAutoTopUp(
      `${AUTO_TOP_UP_PATH}&auto_top_up_monthly_budget_cents=5000`,
      { status: 'ok', value: [{ ...VISA, is_default: true }, MASTERCARD] },
      PAYS_ONCE,
    )

    expect(
      await screen.findByTestId('checkout-auto-top-up-consent'),
    ).toHaveTextContent(
      'Top-ups are charged to your default card, Visa ···· 3184, up to $50.00 a month.',
    )
    expect(tab('Saved')).toHaveAttribute('aria-selected', 'true')
    expect(tab('Add new payment')).toBeInTheDocument()
    await userEvent.click(savedPicker())
    await userEvent.click(await screen.findByRole('option', { name: /4402/ }))
    await userEvent.click(payButton())

    await waitFor(() =>
      expect(fake.createInteractiveTopup).toHaveBeenCalledOnce(),
    )
    expect(fake.createInteractiveTopup.mock.calls[0][0]).toMatchObject({
      amountCents: 2500,
      payment: { savedPaymentMethodId: 'pm_mc' },
      autoTopUp: {
        threshold_credits: 1055,
        target_credits: 11605,
        monthly_budget_cents: 5000,
      },
    })
    expect(createHostedTopupCheckout).not.toHaveBeenCalled()
  })

  it('pays a new card on the hosted checkout with the settings when the saved-card read failed, so the card is never confirmed under a guessed saving policy', async () => {
    vi.spyOn(window.location, 'assign').mockImplementation(() => {})
    const { fake, createHostedTopupCheckout } = renderAutoTopUp(
      AUTO_TOP_UP_PATH,
      { status: 'error', code: 'REQUEST_FAILED' },
      PAYS_ONCE,
    )
    await userEvent.click(
      await screen.findByRole('tab', { name: 'Add new payment' }),
    )
    readyCardForm()
    await waitFor(() => expect(payButton()).toBeEnabled())

    form.emit('confirm', 'ctoken_1', 'card')

    await waitFor(() =>
      expect(createHostedTopupCheckout).toHaveBeenCalledExactlyOnceWith({
        amountCents: 2500,
        returnUrl: `${window.location.origin}/return/topup`,
        signal: expect.any(AbortSignal),
        autoTopUp: { threshold_credits: 1055, target_credits: 11605 },
      }),
    )
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it('refuses a purchase’s new card instead of opening an unbound hosted checkout when the saved-card read failed', async () => {
    const { fake, createHostedTopupCheckout } = renderAutoTopUp(
      `${AUTO_TOP_UP_PATH}&purchase=tpp_1`,
      { status: 'error', code: 'REQUEST_FAILED' },
      PAYS_ONCE,
      purchaseRead('open'),
    )
    await userEvent.click(
      await screen.findByRole('tab', { name: 'Add new payment' }),
    )
    readyCardForm()
    await waitFor(() => expect(payButton()).toBeEnabled())

    form.emit('confirm', 'ctoken_1', 'card')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This page can’t take this purchase’s payment',
    )
    expect(createHostedTopupCheckout).not.toHaveBeenCalled()
    expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
  })

  it('finishes Turning on auto top-up from the operation the receipt names when the browser kept no pointer to it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const activating = settledTopup({
      amountChargedCents: 2500,
      creditsAdded: 5275,
      autoTopUpActivation: 'pending',
    })
    renderTopup({}, TOPUP_PATH, (fake) => {
      fake.recover.mockResolvedValueOnce({ status: 'ok', value: activating })
      fake.recover.mockImplementation(async (options) => ({
        status: 'ok',
        value:
          options?.operation?.id === activating.id
            ? {
                ...activating,
                receipt: { ...activating.receipt, autoTopUpActivation: 'on' },
              }
            : undefined,
      }))
    })

    expect(
      await screen.findByTestId('checkout-ending-auto-top-up'),
    ).toHaveTextContent('Turning on auto top-up…')

    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.parkedMs)

    await waitFor(() =>
      expect(
        screen.queryByTestId('checkout-ending-auto-top-up'),
      ).not.toBeInTheDocument(),
    )
  })

  it.for([
    { name: 'no default card', methods: [VISA], saves: true },
    {
      name: 'a default card',
      methods: [{ ...VISA, is_default: true }],
      saves: false,
    },
  ])(
    'a new card saves for off-session charges exactly when there is $name',
    async ({ methods, saves }) => {
      renderAutoTopUp(
        AUTO_TOP_UP_PATH,
        { status: 'ok', value: methods },
        PAYS_ONCE,
      )

      await userEvent.click(
        await screen.findByRole('tab', { name: 'Add new payment' }),
      )

      await waitFor(() => expect(form.savesCardOffSession()).toBe(saves))
    },
  )
})

describe('FullPageTopupView paying with WeChat Pay or Alipay', () => {
  const hostedOption = () =>
    screen.queryByRole('button', { name: 'Pay with WeChat Pay or Alipay' })

  function stubHostedCheckout(fake: FakeBillingClient) {
    return vi.spyOn(fake.client.topup, 'createHostedTopupCheckout')
  }

  const hostedMethodsFlag = (on: boolean) => async () =>
    new Response(
      JSON.stringify({
        unified_billing_settings: true,
        billing_web_topup_hosted_methods: on,
      }),
    )

  beforeEach(() => {
    form.mounts = 0
    serveFeatures(hostedMethodsFlag(true))
  })

  it('offers no WeChat Pay or Alipay option while billing_web_topup_hosted_methods is off', async () => {
    serveFeatures(hostedMethodsFlag(false))
    renderTopup({
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [VISA] },
    })
    await screen.findByText('Add credits · Acme Team')
    await waitFor(() => expect(payButton()).toBeEnabled())

    expect(hostedOption()).not.toBeInTheDocument()
  })

  it.for([
    { name: 'a card-only page', path: TOPUP_PATH },
    { name: 'a Cloud purchase', path: PURCHASE_PATH },
  ])(
    'sends $name to the hosted checkout for the same amount, with no card',
    async ({ path }) => {
      const assign = vi
        .spyOn(window.location, 'assign')
        .mockImplementation(() => {})
      let hosted: ReturnType<typeof stubHostedCheckout> | undefined
      const fake = renderTopup(
        {
          topupQuote: PAYS_ONCE,
          paymentMethods: { status: 'ok', value: [VISA] },
        },
        path,
        (built) => {
          built.client.topup.readTopupPurchase = async () =>
            purchaseRead('open')
          hosted = stubHostedCheckout(built).mockResolvedValue({
            status: 'ok',
            url: 'https://checkout.stripe.com/c/pay/cs_test_wechat',
          })
        },
      )
      await screen.findByText('Add credits · Acme Team')

      const option = await screen.findByRole('button', {
        name: 'Pay with WeChat Pay or Alipay',
      })
      await userEvent.click(option)

      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith(
          'https://checkout.stripe.com/c/pay/cs_test_wechat',
        ),
      )
      expect(hosted).toHaveBeenCalledExactlyOnceWith({
        amountCents: 2500,
        returnUrl: `${window.location.origin}/return/topup`,
        signal: expect.any(AbortSignal),
      })
      expect(fake.createInteractiveTopup).not.toHaveBeenCalled()
    },
  )

  it('offers the option as another way to pay, with the one terms note under it', async () => {
    renderTopup({
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [VISA] },
    })
    await screen.findByText('Add credits · Acme Team')
    const option = await screen.findByRole('button', {
      name: 'Pay with WeChat Pay or Alipay',
    })

    const [terms, ...more] = screen.getAllByText(/By continuing/)
    expect(more).toHaveLength(0)
    expect(
      option.compareDocumentPosition(terms) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.getByText('or')).toBeVisible()
  })

  it('keeps the customer on the page with the refusal when the hosted checkout is refused', async () => {
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    renderTopup(
      {
        topupQuote: PAYS_ONCE,
        paymentMethods: { status: 'ok', value: [VISA] },
      },
      TOPUP_PATH,
      (built) => {
        stubHostedCheckout(built).mockResolvedValue({
          status: 'error',
          code: 'REQUEST_FAILED',
        })
      },
    )
    await screen.findByText('Add credits · Acme Team')

    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Pay with WeChat Pay or Alipay',
      }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Payment couldn't be processed",
    )
    expect(assign).not.toHaveBeenCalled()
    expect(hostedOption()).toBeEnabled()
  })

  it('keeps saved-card Pay on the original purchase after an unbound hosted refusal', async () => {
    const { fake } = renderPurchase(purchaseRead('open'), { topup: SUCCEEDED })
    const hosted = stubHostedCheckout(fake).mockResolvedValue(
      hostedRefusal('TOPUP_CHECKOUT_NOT_PAYABLE'),
    )
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Pay with WeChat Pay or Alipay',
      }),
    )
    expect(hosted).toHaveBeenCalledExactlyOnceWith({
      amountCents: 2500,
      returnUrl: `${window.location.origin}/return/topup`,
      signal: expect.any(AbortSignal),
    })
    await waitFor(() => expect(payButton()).toBeEnabled())
    await userEvent.click(payButton())
    expect(fake.createInteractiveTopup).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        purchaseId: 'tpp_1',
        payment: { savedPaymentMethodId: 'pm_visa' },
      }),
    )
  })

  it('opens no hosted checkout for a purchase another tab already paid, and follows that payment', async () => {
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    const { fake, purchase, readTopupPurchase } = renderPurchase(
      purchaseRead('open'),
    )
    const hosted = stubHostedCheckout(fake)
    await screen.findByText('Add credits · Acme Team')
    const option = await screen.findByRole('button', {
      name: 'Pay with WeChat Pay or Alipay',
    })
    const readsBefore = readTopupPurchase.mock.calls.length

    purchase.read = purchaseRead('paid', 'op_topup')
    await userEvent.click(option)

    await waitFor(() =>
      expect(readTopupPurchase.mock.calls.length).toBeGreaterThan(
        readsBefore + 1,
      ),
    )
    expect(hosted).not.toHaveBeenCalled()
    expect(assign).not.toHaveBeenCalled()
  })

  it('locks Pay and the option while it re-reads the purchase', async () => {
    const { fake, readTopupPurchase } = renderPurchase(purchaseRead('open'))
    const hosted = stubHostedCheckout(fake)
    await screen.findByText('Add credits · Acme Team')
    const option = await screen.findByRole('button', {
      name: 'Pay with WeChat Pay or Alipay',
    })
    await waitFor(() => expect(option).toBeEnabled())
    readTopupPurchase.mockReturnValueOnce(new Promise(() => {}))

    await userEvent.click(option)

    await waitFor(() => expect(option).toBeDisabled())
    expect(payButton()).toBeDisabled()
    expect(hosted).not.toHaveBeenCalled()
  })

  it('keeps the option usable when the card form fails to load', async () => {
    vi.spyOn(window.location, 'assign').mockImplementation(() => {})
    let hosted: ReturnType<typeof stubHostedCheckout> | undefined
    renderTopup(
      { topupQuote: PAYS_ONCE, paymentMethods: { status: 'ok', value: [] } },
      TOPUP_PATH,
      (built) => {
        hosted = stubHostedCheckout(built).mockResolvedValue({
          status: 'ok',
          url: 'https://checkout.stripe.com/c/pay/cs_test_wechat',
        })
      },
    )
    await screen.findByText('Add credits · Acme Team')
    form.emit('phase', { phase: 'payment_element_failed', element: 'payment' })

    const option = await screen.findByRole('button', {
      name: 'Pay with WeChat Pay or Alipay',
    })
    await waitFor(() => expect(option).toBeEnabled())
    await userEvent.click(option)

    await waitFor(() => expect(hosted).toHaveBeenCalledOnce())
  })

  it('shows the refusal beside the option when the card form failed to load', async () => {
    renderTopup(
      { topupQuote: PAYS_ONCE, paymentMethods: { status: 'ok', value: [] } },
      TOPUP_PATH,
      (built) => {
        stubHostedCheckout(built).mockResolvedValue({
          status: 'error',
          code: 'REQUEST_FAILED',
        })
      },
    )
    await screen.findByText('Add credits · Acme Team')
    form.emit('phase', { phase: 'payment_element_failed', element: 'payment' })
    const option = await screen.findByRole('button', {
      name: 'Pay with WeChat Pay or Alipay',
    })
    await waitFor(() => expect(option).toBeEnabled())

    await userEvent.click(option)

    expect(
      await screen.findByText("Payment couldn't be processed"),
    ).toBeVisible()
    expect(hostedOption()).toBeEnabled()
  })

  it('shows the refusal beside the option on Add new when the card form failed to load', async () => {
    renderTopup(
      {
        topupQuote: PAYS_ONCE,
        paymentMethods: { status: 'ok', value: [VISA] },
      },
      TOPUP_PATH,
      (built) => {
        stubHostedCheckout(built).mockResolvedValue({
          status: 'error',
          code: 'REQUEST_FAILED',
        })
      },
    )
    await screen.findByText('Add credits · Acme Team')
    await userEvent.click(
      await screen.findByRole('tab', { name: 'Add new payment' }),
    )
    form.emit('phase', { phase: 'payment_element_failed', element: 'payment' })
    const option = await screen.findByRole('button', {
      name: 'Pay with WeChat Pay or Alipay',
    })
    await waitFor(() => expect(option).toBeEnabled())

    await userEvent.click(option)

    expect(
      await screen.findByText("Payment couldn't be processed"),
    ).toBeVisible()
    expect(hostedOption()).toBeEnabled()
  })

  it('lets the customer try again when the purchase cannot be re-read', async () => {
    const { fake, readTopupPurchase } = renderPurchase(purchaseRead('open'))
    const hosted = stubHostedCheckout(fake)
    await screen.findByText('Add credits · Acme Team')
    const option = await screen.findByRole('button', {
      name: 'Pay with WeChat Pay or Alipay',
    })
    await waitFor(() => expect(option).toBeEnabled())
    readTopupPurchase.mockResolvedValueOnce({
      status: 'error',
      code: 'REQUEST_FAILED',
    })

    await userEvent.click(option)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Payment couldn't be processed",
    )
    expect(hostedOption()).toBeEnabled()
    expect(hosted).not.toHaveBeenCalled()
  })

  it('locks the option while a new card is being tokenized', async () => {
    renderTopup({
      topupQuote: PAYS_ONCE,
      paymentMethods: { status: 'ok', value: [] },
    })
    await screen.findByText('Add credits · Acme Team')
    readyCardForm()
    const option = await screen.findByRole('button', {
      name: 'Pay with WeChat Pay or Alipay',
    })
    await waitFor(() => expect(option).toBeEnabled())

    form.emit('submitting-change', true)

    await waitFor(() => expect(option).toBeDisabled())
  })

  it('offers no WeChat Pay or Alipay option on a page that pays the method on file', async () => {
    renderTopup({
      topupQuote: QUOTED,
      paymentMethods: { status: 'ok', value: [VISA] },
    })
    await screen.findByText('Add credits · Acme Team')
    await waitFor(() => expect(payButton()).toBeInTheDocument())

    expect(hostedOption()).not.toBeInTheDocument()
  })

  it('offers no WeChat Pay or Alipay option on a link that turns auto top-up on', async () => {
    renderAutoTopUp(
      AUTO_TOP_UP_PATH,
      { status: 'ok', value: [{ ...VISA, is_default: true }] },
      PAYS_ONCE,
    )
    await screen.findByTestId('checkout-auto-top-up-consent')
    await waitFor(() => expect(payButton()).toBeInTheDocument())

    expect(hostedOption()).not.toBeInTheDocument()
  })
})
