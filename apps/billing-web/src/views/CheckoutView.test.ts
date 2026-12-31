import type {
  BillingOperationReceipt,
  BillingOperationState,
  PreviewSubscribeResult,
  SubscriptionPreview,
} from '@comfyorg/account-core/billing'
import { readBillingErrorCode } from '@comfyorg/account-core/billing'
import type { AccountCredential } from '@comfyorg/account-core/session'
import { BILLING_CLIENT_KEY } from '@comfyorg/account-ui/billing'
import { parseBillingEntry } from '@comfyorg/billing-contract'
import { datadogRum } from '@datadog/browser-rum'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { defineComponent, h, nextTick, ref, shallowReactive } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import { awaitCheckoutUiVariant } from '@/config/checkoutUi'
import { recordBillingEntry } from '@/entry/billingEntry'
import { createBillingI18n } from '@/i18n'
import { WORKSPACE_INVITES_KEY } from '@/session/workspaceInvites'
import type { FakeBillingClientOptions } from '@/test/fakeBillingClient'
import {
  challengedPendingOperation,
  createFakeBillingClient,
  failedOperation,
  hostedPendingOperation,
  pendingOperation,
  previewOf,
  succeededOperation,
  serverPhasePendingOperation,
  unresolvedOperation,
} from '@/test/fakeBillingClient'
import { trackedBillingEvents } from '@/test/trackedBillingEvents'
import CheckoutRouteView from '@/views/CheckoutRouteView.vue'
import CheckoutView from '@/views/CheckoutView.vue'

const ENTRY_QUERY = 'product=comfyui&return_to=comfyui_workspace'
const ENTRY_QUERY_PATH = `/v1/checkout?${ENTRY_QUERY}`
const CHECKOUT_PATH = `${ENTRY_QUERY_PATH}&plan=creator_monthly`

vi.mock(import('@datadog/browser-rum'))
vi.mock(import('@/config/checkoutUi'), { spy: true })

/** The values this view and its surface read; a test-family key stands in for a deployment's. */
vi.mock<unknown>(import('@/config/env'), () => ({
  BILLING_WEB_ENV: 'test',
  CLOUD_BASE_URL: 'https://testcloud.comfy.org',
}))

vi.mock(import('@/config/stripeKey'), () => ({
  awaitBillingWebStripeKey: () => Promise.resolve('pk_test_example'),
  useBillingWebStripeKey: () => ref('pk_test_example'),
}))

const workspace = shallowReactive({
  session: undefined as AccountCredential | undefined,
  bound: undefined as string | undefined,
})

vi.mock(import('@/session/billingWebSession'), async () => {
  const { computed } = await import('vue')
  return {
    useBillingWebSession: () => ({
      phase: computed(() =>
        workspace.session ? 'authenticated' : 'signed-out',
      ),
      user: computed(() => null),
      session: computed(() => workspace.session),
      failure: computed(() => undefined),
    }),
  }
})

vi.mock(import('@/entry/workspaceBinding'), () => ({
  boundWorkspaceId: () => workspace.bound,
  bindEntryWorkspace: () => false,
}))

function teamSession(): AccountCredential {
  return {
    token: 'jwt-1',
    permissions: [],
    expiresAt: Date.now() + 3_600_000,
    uid: 'uid-1',
    workspace: { id: 'ws-team', name: 'Acme Team', type: 'team' },
    role: 'owner',
  }
}

const challengeMocks = vi.hoisted(() => ({
  createPort: vi.fn(),
  handleNextAction: vi.fn(async () => ({})),
}))

vi.mock(import('@/session/stripeChallengePort'), () => ({
  createDeferredStripeChallengePort: (
    getKey: () => string | undefined | Promise<string | undefined>,
  ) => {
    void Promise.resolve(getKey()).then((key) => challengeMocks.createPort(key))
    return {
      handleNextAction: challengeMocks.handleNextAction,
      leavesPage: () => Promise.resolve(true),
    }
  },
}))

/**
 * The card form is covered in the package against the real Stripe mocks. Here
 * it records what it was handed and lets a test hand back a token.
 */
const formProps = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
  mounted: false,
}))
let reportAddress: (postalCode: string) => void
let reportUpdateFailure: () => void
let reportConfirm: (
  confirmationToken: string,
  methodType?: string,
) => void = () => {}

const PaymentFormStub = defineComponent({
  name: 'CheckoutPaymentForm',
  props: {
    publishableKey: { type: String, default: '' },
    amountCents: { type: Number, default: 0 },
    currency: { type: String, default: '' },
    submitLabel: { type: String, default: '' },
    isLoading: { type: Boolean, default: false },
    canSubmit: { type: Boolean, default: true },
  },
  emits: ['confirm', 'billingAddressChange', 'phase'],
  setup(props, { emit }) {
    formProps.value = props
    formProps.mounted = true
    reportUpdateFailure = () =>
      emit('phase', {
        phase: 'payment_element_failed',
        element: 'payment',
        element_phase: 'update',
      })
    reportAddress = (postalCode) =>
      emit('billingAddressChange', {
        country: 'US',
        line1: '10 Main St',
        city: 'San Francisco',
        state: 'CA',
        postal_code: postalCode,
      })
    reportConfirm = (token, methodType) => emit('confirm', token, methodType)
    return () =>
      h(
        'button',
        {
          type: 'submit',
          disabled: !props.canSubmit,
          'aria-busy': props.isLoading || undefined,
        },
        props.submitLabel,
      )
  },
})

/** A quote the card form can price: an exact amount, a currency and an identity. */
function cardQuote(overrides: Partial<SubscriptionPreview> = {}) {
  return previewOf({
    quote_id: 'q_1',
    quote_version: 3,
    payment_method_configuration_id: 'pmc_test',
    amount_due_cents: 2800,
    currency: 'usd',
    ...overrides,
  })
}

/** A canceled Standard subscriber upgrading to Creator. */
function upgradeQuote(overrides: Partial<SubscriptionPreview> = {}) {
  return cardQuote({
    transition_type: 'upgrade',
    current_plan: {
      slug: 'standard_monthly',
      tier: 'STANDARD',
      duration: 'MONTHLY',
      price_cents: 2000,
      credits_cents: 0,
      seat_summary: {
        seat_count: 1,
        total_cost_cents: 2000,
        total_credits_cents: 0,
      },
      period_end: '2026-10-19T00:00:00.000Z',
    },
    ...overrides,
  })
}

async function renderCheckout(
  path = CHECKOUT_PATH,
  options: FakeBillingClientOptions = {},
  /** Published before mount, the way a lifecycle that already holds one would. */
  live?: BillingOperationState,
  throughRoute = false,
) {
  recordBillingEntry(parseBillingEntry(path))
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/v1/checkout', component: CheckoutView }],
  })
  const fake = createFakeBillingClient({
    preview: { status: 'ok', value: cardQuote() },
    ...options,
  })
  if (live !== undefined) fake.publishOperation(live)
  await router.push(path)
  await router.isReady()
  render(throughRoute ? CheckoutRouteView : CheckoutView, {
    global: {
      plugins: [createBillingI18n(), router],
      provide: {
        [BILLING_CLIENT_KEY]: fake.client,
        [WORKSPACE_INVITES_KEY]: fake.invites,
      },
      stubs: { CheckoutPaymentForm: PaymentFormStub },
    },
  })
  return { ...fake, router }
}

function stubNavigation() {
  const assign = vi.fn()
  vi.spyOn(window.location, 'assign').mockImplementation(assign)
  return assign
}

describe('CheckoutView', () => {
  beforeEach(() => {
    vi.mocked(awaitCheckoutUiVariant).mockResolvedValue('embedded')
    workspace.session = undefined
    workspace.bound = undefined
    formProps.mounted = false
  })

  it('offers to recheck a retry link when the read throws, then releases a missing operation', async () => {
    const fake = await renderCheckout(`${CHECKOUT_PATH}&operation=op_gone`, {
      recover: { status: 'error', code: 'REQUEST_FAILED' },
    })

    const retry = await screen.findByRole('button', { name: 'Try again' })
    fake.recover.mockRejectedValueOnce(new Error('connection dropped'))
    await userEvent.click(retry)
    expect(
      await screen.findByRole('button', { name: 'Try again' }),
    ).toBeEnabled()
    fake.recover.mockResolvedValueOnce({ status: 'ok', value: undefined })
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(
      screen.queryByRole('button', { name: 'Try again' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: 'Contact support' }),
    ).not.toBeInTheDocument()
  })

  it('keeps Pay disabled until checkout observes a recovered pending payment', async () => {
    const fake = await renderCheckout(`${CHECKOUT_PATH}&operation=op_recover`, {
      recover: { status: 'error', code: 'REQUEST_FAILED' },
    })

    const pay = await screen.findByRole('button', { name: 'Pay and subscribe' })
    const operation = serverPhasePendingOperation(
      'awaiting_payment_method',
      'op_recover',
    )
    fake.recover.mockResolvedValueOnce({ status: 'ok', value: operation })
    await userEvent.click(
      await screen.findByRole('button', { name: 'Try again' }),
    )
    expect(pay).toHaveAttribute('aria-busy', 'true')
    reportConfirm('ctoken_1')
    expect(fake.subscribe).not.toHaveBeenCalled()

    fake.publishOperation(operation)
    expect(
      await screen.findByRole('button', { name: 'Complete your payment' }),
    ).toBeEnabled()
    expect(
      screen.queryByRole('button', { name: 'Try again' }),
    ).not.toBeInTheDocument()
  })

  it('offers a status recheck when a recovered upgrade times out before checkout observes it', async () => {
    const fake = await renderCheckout(
      `${CHECKOUT_PATH}&operation=op_previous`,
      {
        preview: { status: 'ok', value: upgradeQuote() },
        recover: { status: 'error', code: 'REQUEST_FAILED' },
      },
    )
    fake.recover.mockResolvedValueOnce({
      status: 'ok',
      value: serverPhasePendingOperation(
        'awaiting_payment_method',
        'op_upgrade',
      ),
    })
    await userEvent.click(
      await screen.findByRole('button', { name: 'Try again' }),
    )

    fake.publishOperation(unresolvedOperation('timed_out', 'op_upgrade'))
    const retry = await screen.findByRole('button', { name: 'Try again' })
    fake.recover.mockResolvedValueOnce({ status: 'ok', value: undefined })
    await userEvent.click(retry)

    expect(fake.recover).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: { id: 'op_upgrade', kind: 'subscription' },
      }),
    )
    expect(
      screen.queryByRole('button', { name: 'Try again' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Confirm upgrade' }),
    ).toBeEnabled()
  })

  it('reads the newly named operation even while waiting for the previous recovery', async () => {
    const fake = await renderCheckout(
      `${CHECKOUT_PATH}&operation=op_previous`,
      { recover: { status: 'error', code: 'REQUEST_FAILED' } },
    )
    const pay = await screen.findByRole('button', { name: 'Pay and subscribe' })
    fake.recover.mockResolvedValueOnce({
      status: 'ok',
      value: serverPhasePendingOperation(
        'awaiting_payment_method',
        'op_previous',
      ),
    })
    await userEvent.click(
      await screen.findByRole('button', { name: 'Try again' }),
    )
    expect(pay).toHaveAttribute('aria-busy', 'true')
    fake.recover.mockResolvedValue({
      status: 'ok',
      value: serverPhasePendingOperation('awaiting_payment_method', 'op_next'),
    })

    recordBillingEntry(parseBillingEntry(`${CHECKOUT_PATH}&operation=op_next`))
    await waitFor(() =>
      expect(fake.recover).toHaveBeenLastCalledWith({
        includeSettled: true,
        preferWorkspacePending: true,
        operation: { id: 'op_next', kind: 'subscription' },
      }),
    )

    reportConfirm('ctoken_1')
    expect(fake.subscribe).not.toHaveBeenCalled()
  })

  it('lets the subscription checkout proceed when recovery finds a pending top-up', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      recover: {
        status: 'ok',
        value: { ...pendingOperation('op_top_up'), kind: 'topup' },
      },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    reportConfirm('ctoken_1')

    await waitFor(() => expect(fake.subscribe).toHaveBeenCalledOnce())
  })

  it('clears cancellation feedback after switching the billed workspace', async () => {
    workspace.bound = 'ws-previous'
    const message = "We couldn't cancel this payment. Please try again."
    const fake = await renderCheckout(
      CHECKOUT_PATH,
      { cancelOperation: { status: 'error', code: 'REQUEST_FAILED' } },
      {
        ...serverPhasePendingOperation('awaiting_payment_method'),
        cancelable: true,
        declineReason: 'card_declined',
      },
      true,
    )
    await userEvent.click(
      await screen.findByRole('button', { name: 'Cancel payment' }),
    )
    expect(await screen.findByText(message)).toBeInTheDocument()

    vi.spyOn(fake.client.lifecycle, 'getSnapshot').mockReturnValue([])
    workspace.bound = 'ws-new'
    await waitFor(() => expect(fake.recover).toHaveBeenCalledTimes(2))

    expect(screen.queryByText(message)).not.toBeInTheDocument()
  })

  it('clears the replacement action after switching the billed workspace', async () => {
    workspace.bound = 'ws-previous'
    const fake = await renderCheckout(CHECKOUT_PATH, {}, undefined, true)
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    fake.publishOperation({
      ...failedOperation('card_declined'),
      recoveryAction: 'replace_payment_method',
    })
    const action = { name: 'Try another payment method' }
    expect(await screen.findByRole('button', action)).toBeInTheDocument()

    vi.spyOn(fake.client.lifecycle, 'getSnapshot').mockReturnValue([])
    workspace.bound = 'ws-new'
    await waitFor(() => expect(fake.recover).toHaveBeenCalledTimes(2))

    expect(screen.queryByRole('button', action)).not.toBeInTheDocument()
  })

  it('offers support when the declined signup is still pending and cannot be canceled', async () => {
    await renderCheckout(
      CHECKOUT_PATH,
      {},
      {
        ...serverPhasePendingOperation('awaiting_payment_method'),
        declineReason: 'card_declined',
      },
    )

    const support = await screen.findByRole('link', { name: 'Contact support' })
    expect(support).toHaveAttribute('href', expect.stringContaining('op_1'))
    expect(
      screen.queryByRole('button', { name: 'Cancel payment' }),
    ).not.toBeInTheDocument()
  })

  it('quotes the plan the link names and prices the confirm from it', async () => {
    const fake = await renderCheckout()

    expect(
      await screen.findByRole('heading', { name: 'Confirm your payment' }),
    ).toBeInTheDocument()
    expect(fake.previewSubscribe).toHaveBeenCalledWith(
      { planSlug: 'creator_monthly' },
      expect.anything(),
    )
    expect(screen.getByText('Creator')).toBeInTheDocument()
    expect(screen.getByText('$28')).toBeInTheDocument()
    expect(screen.getByText('USD / mo')).toBeInTheDocument()
    expect(screen.getByText('7,400')).toBeInTheDocument()
    expect(screen.getByText('$28.00')).toBeInTheDocument()
  })

  it('quotes and subscribes with the team credit stop the link names', async () => {
    const path = `${ENTRY_QUERY_PATH}&plan=team_per_credit_annual&team_credit_stop_id=stop_700`
    const fake = await renderCheckout(path, {
      preview: {
        status: 'ok',
        value: cardQuote({
          new_plan: {
            ...cardQuote().new_plan,
            slug: 'team_per_credit_annual',
            tier: 'TEAM',
            duration: 'ANNUAL',
            price_cents: 756_000,
          },
        }),
      },
      plans: {
        status: 'ok',
        value: {
          current_plan_slug: undefined,
          plans: [],
          team_credit_stops: {
            default_stop_index: 0,
            stops: [
              {
                id: 'stop_700',
                credits: 147_700n,
                monthly: {
                  action: 'subscribe',
                  list_price_cents: 70_000n,
                  price_cents: 66_500n,
                  period_charge_cents: 66_500n,
                },
                yearly: {
                  action: 'subscribe',
                  list_price_cents: 70_000n,
                  price_cents: 63_000n,
                  period_charge_cents: 756_000n,
                },
              },
            ],
          },
        },
      },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    expect(fake.previewSubscribe).toHaveBeenCalledWith(
      { planSlug: 'team_per_credit_annual', teamCreditStopId: 'stop_700' },
      expect.anything(),
    )
    expect(screen.getByText('Team Plan')).toBeInTheDocument()
    expect(screen.getByText('$630')).toBeInTheDocument()
    expect(screen.getByText('1,772,400')).toBeInTheDocument()

    reportConfirm('ctoken_1')

    await waitFor(() =>
      expect(fake.subscribe).toHaveBeenCalledWith(
        expect.objectContaining({
          plan_slug: 'team_per_credit_annual',
          team_credit_stop_id: 'stop_700',
          return_url: expect.stringContaining('team_credit_stop_id=stop_700'),
        }),
      ),
    )
  })

  it('re-quotes when the entry names a different plan and never submits a stale quote', async () => {
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    const next = `/v1/checkout?${ENTRY_QUERY}&plan=creator_annual`
    fake.previewSubscribe.mockResolvedValue({
      status: 'ok',
      value: cardQuote({ quote_id: 'q_2', quote_version: 7 }),
    })
    // The router guard republishes the entry on every navigation; the route
    // record is the same, so the view is reused rather than remounted.
    recordBillingEntry(parseBillingEntry(next))
    await fake.router.push(next)
    await waitFor(() =>
      expect(fake.previewSubscribe).toHaveBeenCalledWith(
        { planSlug: 'creator_annual' },
        expect.anything(),
      ),
    )

    reportConfirm('ctoken_1')

    await waitFor(() => expect(fake.subscribe).toHaveBeenCalled())
    expect(fake.subscribe).toHaveBeenCalledWith(
      expect.objectContaining({
        plan_slug: 'creator_annual',
        quote_id: 'q_2',
        quote_version: 7,
      }),
    )
  })

  it('keeps a live operation on the plan it was quoted for, paying', async () => {
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    const inFlight = {
      ...pendingOperation(),
      plan: { slug: 'creator_monthly', duration: 'MONTHLY', tier: 'CREATOR' },
    } as const
    fake.publishOperation(inFlight)
    await waitFor(() => expect(formProps.value.isLoading).toBe(true))

    const next = `/v1/checkout?${ENTRY_QUERY}&plan=creator_annual`
    recordBillingEntry(parseBillingEntry(next))
    await fake.router.push(next)
    await nextTick()

    // The operation is still running against creator_monthly, so the page
    // stays on that payment's plan rather than pricing another one.
    expect(fake.previewSubscribe).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Creator Monthly')).toBeInTheDocument()
  })

  it('still quotes when the lifecycle already carries an operation at mount', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {}, pendingOperation())

    await waitFor(() => expect(fake.previewSubscribe).toHaveBeenCalledTimes(1))
    expect(
      await screen.findByRole('heading', { name: 'Confirm your payment' }),
    ).toBeInTheDocument()
  })

  it('re-quotes the deferred plan once the payment in flight settles', async () => {
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    fake.publishOperation(pendingOperation())

    const next = `${ENTRY_QUERY_PATH}&plan=creator_annual`
    fake.previewSubscribe.mockResolvedValue({
      status: 'ok',
      value: cardQuote({ quote_id: 'q_2', quote_version: 7 }),
    })
    recordBillingEntry(parseBillingEntry(next))
    await fake.router.push(next)
    await nextTick()
    expect(fake.previewSubscribe).toHaveBeenCalledTimes(1)

    // The decline ends the attempt; only then may the new link be priced.
    fake.publishOperation(failedOperation('card_declined'))
    await waitFor(() =>
      expect(fake.previewSubscribe).toHaveBeenLastCalledWith(
        { planSlug: 'creator_annual' },
        expect.anything(),
      ),
    )

    reportConfirm('ctoken_1')
    await waitFor(() => expect(fake.subscribe).toHaveBeenCalled())
    expect(fake.subscribe).toHaveBeenCalledWith(
      expect.objectContaining({ plan_slug: 'creator_annual', quote_id: 'q_2' }),
    )
  })

  it("hands the card form the quote and this deployment's key", async () => {
    await renderCheckout()

    await screen.findByRole('button', { name: 'Pay and subscribe' })

    expect(formProps.value).toMatchObject({
      publishableKey: 'pk_test_example',
      amountCents: 2800,
      currency: 'usd',
      canSubmit: true,
    })
  })

  it('subscribes with the token, the quote identity and a way back here', async () => {
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    reportConfirm('ctoken_1')

    await waitFor(() =>
      expect(fake.subscribe).toHaveBeenCalledWith({
        plan_slug: 'creator_monthly',
        confirmation_token: 'ctoken_1',
        quote_id: 'q_1',
        quote_version: 3,
        return_url: expect.stringContaining(
          '/v1/result?product=comfyui&return_to=comfyui_workspace&plan=creator_monthly',
        ),
      }),
    )
  })

  it('charges the default saved method instead of showing the card form', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      paymentMethods: {
        status: 'ok',
        value: [
          {
            id: 'pm_visa',
            type: 'card',
            brand: 'visa',
            last4: '4242',
            is_default: true,
          },
        ],
      },
    })

    expect(await screen.findByText('visa •••• 4242')).toBeInTheDocument()
    expect(formProps.mounted).toBe(false)
    await userEvent.click(
      screen.getByRole('button', { name: 'Pay and subscribe' }),
    )

    await waitFor(() =>
      expect(fake.subscribe).toHaveBeenCalledWith(
        expect.objectContaining({ saved_payment_method_id: 'pm_visa' }),
      ),
    )
    expect(fake.subscribe.mock.calls[0][0]).not.toHaveProperty(
      'confirmation_token',
    )
  })

  it('swaps the saved method for the card form on Change', async () => {
    await renderCheckout(CHECKOUT_PATH, {
      paymentMethods: {
        status: 'ok',
        value: [
          {
            id: 'pm_visa',
            type: 'card',
            brand: 'visa',
            last4: '4242',
            is_default: true,
          },
        ],
      },
    })

    await userEvent.click(await screen.findByRole('button', { name: 'Change' }))

    await waitFor(() => expect(formProps.mounted).toBe(true))
    expect(screen.queryByText('visa •••• 4242')).toBeNull()
  })

  it('re-quotes with a promo code only when it is applied', async () => {
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    await userEvent.type(
      screen.getByRole('textbox', { name: 'Promo code' }),
      'SPRING',
    )
    await waitFor(() => expect(formProps.value.canSubmit).toBe(false))
    expect(fake.previewSubscribe).toHaveBeenCalledTimes(1)

    fake.previewSubscribe.mockResolvedValue({
      status: 'ok',
      value: cardQuote({ promotion_code: 'SPRING', quote_version: 4 }),
    })
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))

    await waitFor(() =>
      expect(fake.previewSubscribe).toHaveBeenLastCalledWith(
        { planSlug: 'creator_monthly', promotionCode: 'SPRING' },
        expect.anything(),
      ),
    )
    await waitFor(() => expect(formProps.value.canSubmit).toBe(true))
    reportConfirm('ctoken_1')
    await waitFor(() =>
      expect(fake.subscribe).toHaveBeenCalledWith(
        expect.objectContaining({ promotion_code: 'SPRING', quote_version: 4 }),
      ),
    )
  })

  function promoRefusal(serverCode?: string): PreviewSubscribeResult {
    return {
      status: 'error',
      code: 'REQUEST_FAILED',
      httpStatus: serverCode === undefined ? 500 : 400,
      ...(serverCode === undefined
        ? {}
        : {
            serverCode: readBillingErrorCode({
              code: serverCode,
              message: 'refused',
            }),
          }),
    }
  }

  it.for([
    { checkout: 'untaxed', automaticTax: false },
    { checkout: 'taxed', automaticTax: true },
  ])(
    'lets the customer pay the shown $checkout price once a promo code is deleted or refused',
    async ({ automaticTax }) => {
      const value = cardQuote({ automatic_tax: automaticTax, tax_cents: 0 })
      const fake = await renderCheckout(CHECKOUT_PATH, {
        preview: { status: 'ok', value },
      })
      await screen.findByRole('button', { name: 'Pay and subscribe' })
      reportAddress('98101')
      await waitFor(() => expect(formProps.value.canSubmit).toBe(true))
      const box = screen.getByRole('textbox', { name: 'Promo code' })

      await userEvent.type(box, 'WRONG')
      expect(formProps.value.canSubmit).toBe(false)
      await userEvent.clear(box)
      expect(formProps.value.canSubmit).toBe(true)

      await userEvent.type(box, 'WRONG')
      fake.previewSubscribe.mockResolvedValueOnce(
        promoRefusal('PROMOTION_CODE_INVALID'),
      )
      await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
      await waitFor(() => expect(formProps.value.canSubmit).toBe(true))

      await userEvent.type(box, 'X')
      expect(formProps.value.canSubmit).toBe(false)
      await userEvent.clear(box)
      expect(formProps.value.canSubmit).toBe(true)

      reportConfirm('ctoken_1')
      await waitFor(() =>
        expect(fake.subscribe).toHaveBeenCalledWith(
          expect.objectContaining({ quote_id: 'q_1', quote_version: 3 }),
        ),
      )
      expect(fake.subscribe.mock.lastCall?.[0].promotion_code).toBeUndefined()
    },
  )

  it('holds Pay when the promo code could not be checked, until it is deleted', async () => {
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    const box = screen.getByRole('textbox', { name: 'Promo code' })
    await userEvent.type(box, 'SPRING')
    fake.previewSubscribe.mockResolvedValueOnce(promoRefusal())
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(box).toBeEnabled())
    expect(formProps.value.canSubmit).toBe(false)
    await userEvent.clear(box)
    expect(formProps.value.canSubmit).toBe(true)
  })

  it.for(['PROMOTION_CODE_INVALID', 'PROMOTION_CODE_INAPPLICABLE'])(
    'holds Pay when a code refused as %s is applied again unedited and could not be checked',
    async (refusalCode) => {
      const fake = await renderCheckout()
      await screen.findByRole('button', { name: 'Pay and subscribe' })
      const box = screen.getByRole('textbox', { name: 'Promo code' })
      const apply = screen.getByRole('button', { name: 'Apply' })
      await userEvent.type(box, 'LATER')
      fake.previewSubscribe.mockResolvedValueOnce(promoRefusal(refusalCode))
      await userEvent.click(apply)
      await waitFor(() => expect(formProps.value.canSubmit).toBe(true))

      fake.previewSubscribe.mockResolvedValueOnce(promoRefusal())
      await userEvent.click(apply)
      await waitFor(() => expect(box).toBeEnabled())
      expect(fake.previewSubscribe).toHaveBeenCalledTimes(3)
      expect(formProps.value.canSubmit).toBe(false)

      await userEvent.clear(box)
      expect(formProps.value.canSubmit).toBe(true)
    },
  )

  it('lets a plan change go ahead once a typed promo code is deleted', async () => {
    await renderCheckout(CHECKOUT_PATH, {
      preview: { status: 'ok', value: upgradeQuote() },
    })
    const confirm = await screen.findByRole('button', {
      name: 'Confirm upgrade',
    })
    const box = screen.getByRole('textbox', { name: 'Promo code' })
    await userEvent.type(box, 'SPRING')
    expect(confirm).toBeDisabled()
    await userEvent.clear(box)
    expect(confirm).toBeEnabled()
  })

  it('keeps Confirm closed over an unapplied promo code when a tax retry refreshes the quote', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: { status: 'ok', value: upgradeQuote({ automatic_tax: true }) },
    })
    const confirm = await screen.findByRole('button', {
      name: 'Confirm upgrade',
    })
    const box = screen.getByRole('textbox', { name: 'Promo code' })
    await userEvent.type(box, 'UNPRICED')
    fake.previewSubscribe.mockResolvedValueOnce({
      status: 'ok',
      value: upgradeQuote({ quote_id: 'refreshed' }),
    })
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull(),
    )
    expect(box).toHaveValue('UNPRICED')
    expect(confirm).toBeDisabled()
    await userEvent.clear(box)
    expect(confirm).toBeEnabled()
  })

  it('opens the next plan payable after a promo code was typed on the previous one', async () => {
    const { router } = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Promo code' }),
      'SPRING',
    )
    expect(formProps.value.canSubmit).toBe(false)
    const next = CHECKOUT_PATH.replace('creator_monthly', 'pro_monthly')
    recordBillingEntry(parseBillingEntry(next))
    await router.push(next)
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Promo code' })).toHaveValue(
        '',
      ),
    )
    await waitFor(() => expect(formProps.value.canSubmit).toBe(true))
  })

  it('keeps a quote the server called stale unpayable when a typed promo code is deleted', async () => {
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    fake.subscribe.mockResolvedValueOnce({
      status: 'error',
      code: 'QUOTE_STALE',
    })
    fake.previewSubscribe.mockResolvedValueOnce(promoRefusal())
    reportConfirm('ctoken_1')
    await waitFor(() => expect(fake.previewSubscribe).toHaveBeenCalledTimes(2))
    const box = screen.getByRole('textbox', { name: 'Promo code' })
    await waitFor(() => expect(box).toBeEnabled())
    await userEvent.type(box, 'X')
    await userEvent.clear(box)
    expect(formProps.value.canSubmit).toBe(false)
  })

  it('blocks a taxed embedded upgrade and retries the same plan before confirming', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: { status: 'ok', value: upgradeQuote({ automatic_tax: true }) },
    })
    const confirm = await screen.findByRole('button', {
      name: 'Confirm upgrade',
    })
    expect(confirm).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('billing address')
    fake.previewSubscribe.mockResolvedValueOnce({
      status: 'ok',
      value: upgradeQuote({ quote_id: 'refreshed' }),
    })
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(confirm).toBeEnabled())
    expect(fake.subscribe).not.toHaveBeenCalled()
    await userEvent.click(confirm)
    await waitFor(() =>
      expect(fake.subscribe).toHaveBeenCalledWith(
        expect.objectContaining({ quote_id: 'refreshed' }),
      ),
    )
  })

  it('qualifies a zero-tax renewal and removes the estimate when the address changes', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: { status: 'ok', value: cardQuote({ automatic_tax: true }) },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    const quote = cardQuote({
      automatic_tax: true,
      tax_cents: 0,
      amount_due_cents: 2000,
      renewal_at: '2027-01-29T00:00:00Z',
    })
    fake.previewSubscribe.mockResolvedValueOnce({
      status: 'ok',
      value: { ...quote, renewal_amount_cents: 2000 },
    })
    reportAddress('94105')
    const estimate =
      'Renews on January 29, 2027. Estimated total is $20.00. Tax may change. Cancel anytime.'
    expect(await screen.findByText(estimate)).toBeInTheDocument()
    fake.previewSubscribe.mockResolvedValueOnce({ status: 'ok', value: quote })
    reportAddress('94102')
    await nextTick()
    expect(screen.queryByText(estimate)).not.toBeInTheDocument()
    expect(screen.getAllByText('Pending tax calculation')).not.toHaveLength(0)
    expect(
      await screen.findByText(
        'Renews on January 29, 2027. Tax is calculated at renewal. Cancel anytime.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Renews at/)).toBeNull()
  })

  it('returns to ordinary checkout when the replacement no longer requires tax', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: { status: 'ok', value: cardQuote({ automatic_tax: true }) },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    fake.previewSubscribe.mockResolvedValueOnce({
      status: 'ok',
      value: cardQuote({ quote_id: 'ordinary', automatic_tax: false }),
    })
    reportAddress('94105')
    await waitFor(() => expect(formProps.value.canSubmit).toBe(true))
    expect(
      screen.getByText('Renews at $28.00. Cancel anytime.'),
    ).toBeInTheDocument()
    reportConfirm('ctoken_ordinary')
    await waitFor(() =>
      expect(fake.subscribe).toHaveBeenCalledWith(
        expect.objectContaining({ quote_id: 'ordinary' }),
      ),
    )
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('retries a missing payment configuration and requires a fresh address after a failed update', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: {
        status: 'ok',
        value: cardQuote({
          automatic_tax: true,
          payment_method_configuration_id: undefined,
        }),
      },
    })
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(formProps.mounted).toBe(false)
    fake.previewSubscribe.mockResolvedValueOnce({
      status: 'ok',
      value: cardQuote({ automatic_tax: true }),
    })
    await userEvent.click(retry)
    await waitFor(() => expect(formProps.mounted).toBe(true))
    fake.previewSubscribe.mockResolvedValueOnce({
      status: 'ok',
      value: cardQuote({ automatic_tax: true, tax_cents: 173 }),
    })
    reportAddress('94105')
    await waitFor(() => expect(formProps.value.canSubmit).toBe(true))
    const previous = reportAddress
    reportUpdateFailure()
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(reportAddress).not.toBe(previous))
    expect(formProps.value.canSubmit).toBe(false)
    expect(fake.subscribe).not.toHaveBeenCalled()
    fake.previewSubscribe.mockResolvedValueOnce({
      status: 'ok',
      value: cardQuote({
        automatic_tax: true,
        tax_cents: 180,
        quote_id: 'retried',
      }),
    })
    reportAddress('94102')
    await waitFor(() => expect(formProps.value.canSubmit).toBe(true))
    reportConfirm('ctoken_retry')
    await waitFor(() =>
      expect(fake.subscribe).toHaveBeenCalledWith(
        expect.objectContaining({ quote_id: 'retried' }),
      ),
    )
  })

  it('reprices the promotion at the latest address if the previous response beats the debounce', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: { status: 'ok', value: cardQuote({ automatic_tax: true }) },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    fake.previewSubscribe.mockResolvedValueOnce({
      status: 'ok',
      value: cardQuote({ automatic_tax: true, tax_cents: 173 }),
    })
    reportAddress('94105')
    await waitFor(() => expect(formProps.value.canSubmit).toBe(true))
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Promo code' }),
      'SPRING',
    )
    let settle: (result: PreviewSubscribeResult) => void = () => {}
    fake.previewSubscribe.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve
        }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    fake.previewSubscribe.mockResolvedValueOnce({
      status: 'ok',
      value: cardQuote({
        automatic_tax: true,
        quote_id: 'current',
        tax_cents: 144,
        promotion_code: 'SPRING',
      }),
    })
    reportAddress('94102')
    settle({
      status: 'ok',
      value: cardQuote({
        automatic_tax: true,
        quote_id: 'stale',
        tax_cents: 156,
        promotion_code: 'SPRING',
      }),
    })
    await waitFor(() => expect(formProps.value.canSubmit).toBe(true))
    expect(fake.previewSubscribe).toHaveBeenLastCalledWith(
      expect.objectContaining({
        promotionCode: 'SPRING',
        billingAddress: expect.objectContaining({ postal_code: '94102' }),
      }),
      expect.anything(),
    )
    reportConfirm('ctoken_latest')
    await waitFor(() =>
      expect(fake.subscribe).toHaveBeenCalledWith(
        expect.objectContaining({
          quote_id: 'current',
          promotion_code: 'SPRING',
        }),
      ),
    )
  })

  async function renderPromotedCheckout() {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: {
        status: 'ok',
        value: cardQuote({ automatic_tax: true, promotion_code: 'SPRING' }),
      },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    return fake
  }

  type PromotedCheckout = Awaited<ReturnType<typeof renderPromotedCheckout>>

  function expirePromo(
    fake: PromotedCheckout,
    replacement = cardQuote({
      automatic_tax: true,
      quote_id: 'replacement',
      tax_cents: 173,
      amount_due_cents: 2973,
    }),
  ) {
    fake.previewSubscribe
      .mockResolvedValueOnce({
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 400,
        serverCode: readBillingErrorCode({
          code: 'PROMOTION_CODE_INVALID',
          message: 'refused',
        }),
      })
      .mockResolvedValueOnce({
        status: 'ok',
        value: replacement,
      })
  }

  async function expectFreshConfirmation(
    fake: PromotedCheckout,
    rejectedQuote: number,
    attempts: number,
  ) {
    expect(await screen.findByText(/SPRING code expired/)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Promo code' })).toHaveValue('')
    expect(fake.previewSubscribe).toHaveBeenNthCalledWith(
      rejectedQuote,
      expect.objectContaining({
        promotionCode: 'SPRING',
        billingAddress: expect.objectContaining({ postal_code: '94105' }),
      }),
      expect.anything(),
    )
    expect(fake.previewSubscribe).toHaveBeenLastCalledWith(
      {
        planSlug: 'creator_monthly',
        billingAddress: expect.objectContaining({ postal_code: '94105' }),
      },
      expect.anything(),
    )
    expect(formProps.value.amountCents).toBe(2973)
    expect(formProps.value.canSubmit).toBe(true)
    expect(fake.subscribe).toHaveBeenCalledTimes(attempts)
    reportConfirm('ctoken_1')
    await waitFor(() =>
      expect(fake.subscribe).toHaveBeenCalledWith(
        expect.objectContaining({ quote_id: 'replacement' }),
      ),
    )
    expect(fake.subscribe.mock.lastCall?.[0].promotion_code).toBeUndefined()
  }

  it('drops an expired promotion on a taxed upgrade retry and waits for confirmation', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: {
        status: 'ok',
        value: upgradeQuote({ automatic_tax: true, promotion_code: 'SPRING' }),
      },
    })
    const confirm = await screen.findByRole('button', {
      name: 'Confirm upgrade',
    })
    expirePromo(fake, upgradeQuote({ quote_id: 'repriced' }))
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText(/SPRING code expired/)).toBeInTheDocument()
    expect(fake.previewSubscribe).toHaveBeenLastCalledWith(
      { planSlug: 'creator_monthly' },
      expect.anything(),
    )
    expect(confirm).toBeEnabled()
    expect(fake.subscribe).not.toHaveBeenCalled()
    await userEvent.click(confirm)
    await waitFor(() =>
      expect(fake.subscribe).toHaveBeenCalledWith(
        expect.objectContaining({ quote_id: 'repriced' }),
      ),
    )
    expect(fake.subscribe.mock.lastCall?.[0].promotion_code).toBeUndefined()
  })

  it('recovers the card form when a missing configuration retry loses its promotion', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: {
        status: 'ok',
        value: cardQuote({
          automatic_tax: true,
          promotion_code: 'SPRING',
          payment_method_configuration_id: undefined,
        }),
      },
    })
    expirePromo(fake)
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(await screen.findByText(/SPRING code expired/)).toBeInTheDocument()
    expect(formProps.mounted).toBe(true)
    expect(formProps.value.canSubmit).toBe(false)
    expect(fake.subscribe).not.toHaveBeenCalled()
  })

  it('removes an expired promotion on address edit and waits for Pay', async () => {
    const fake = await renderPromotedCheckout()
    expirePromo(fake)
    reportAddress('94105')
    await expectFreshConfirmation(fake, 2, 0)
  })

  it('requires a new Pay click if a stale quote loses its promotion', async () => {
    const fake = await renderPromotedCheckout()
    fake.previewSubscribe.mockResolvedValueOnce({
      status: 'ok',
      value: cardQuote({
        automatic_tax: true,
        promotion_code: 'SPRING',
        tax_cents: 0,
      }),
    })
    fake.subscribe.mockResolvedValueOnce({
      status: 'error',
      code: 'QUOTE_STALE',
    })
    reportAddress('94105')
    await waitFor(() => expect(formProps.value.canSubmit).toBe(true))
    expirePromo(fake)
    reportConfirm('ctoken_stale')
    await expectFreshConfirmation(fake, 3, 1)
  })

  it('unlocks Pay for a replacement address that supersedes a mandatory stale quote refresh', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: { status: 'ok', value: cardQuote({ automatic_tax: true }) },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    fake.previewSubscribe.mockResolvedValueOnce({
      status: 'ok',
      value: cardQuote({
        automatic_tax: true,
        quote_id: 'first',
        tax_cents: 0,
      }),
    })
    reportAddress('94105')
    await waitFor(() => expect(formProps.value.canSubmit).toBe(true))
    let answerStale: (result: PreviewSubscribeResult) => void = () => {}
    let answerReplacement: (result: PreviewSubscribeResult) => void = () => {}
    fake.subscribe.mockResolvedValueOnce({
      status: 'error',
      code: 'QUOTE_STALE',
    })
    fake.previewSubscribe
      .mockImplementationOnce(
        () => new Promise((resolve) => (answerStale = resolve)),
      )
      .mockImplementationOnce(
        () => new Promise((resolve) => (answerReplacement = resolve)),
      )
    reportConfirm('ctoken_stale')
    await waitFor(() => expect(fake.previewSubscribe).toHaveBeenCalledTimes(3))
    reportAddress('94102')
    await waitFor(() =>
      expect(fake.previewSubscribe).toHaveBeenLastCalledWith(
        expect.objectContaining({
          billingAddress: expect.objectContaining({ postal_code: '94102' }),
        }),
        expect.anything(),
      ),
    )
    answerStale({
      status: 'ok',
      value: cardQuote({
        automatic_tax: true,
        quote_id: 'stale',
        tax_cents: 90,
      }),
    })
    await nextTick()
    expect(formProps.value.canSubmit).toBe(false)
    answerReplacement({
      status: 'ok',
      value: cardQuote({
        automatic_tax: true,
        quote_id: 'replacement',
        tax_cents: 173,
        amount_due_cents: 2973,
      }),
    })
    await waitFor(() => expect(formProps.value.canSubmit).toBe(true))
    expect(formProps.value.amountCents).toBe(2973)
    expect(fake.subscribe).toHaveBeenCalledOnce()
    reportConfirm('ctoken_replacement')
    await waitFor(() =>
      expect(fake.subscribe).toHaveBeenLastCalledWith(
        expect.objectContaining({ quote_id: 'replacement' }),
      ),
    )
  })

  it('charges at the instant the quote was priced, not at the instant it arrives', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: {
        status: 'ok',
        value: cardQuote({ proration_at: '2026-09-18T12:00:00.000Z' }),
      },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    reportConfirm('ctoken_1')

    await waitFor(() =>
      expect(fake.subscribe).toHaveBeenCalledWith(
        expect.objectContaining({ proration_at: '2026-09-18T12:00:00.000Z' }),
      ),
    )
  })

  it('leaves a change that takes effect later to be priced when it does', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: {
        status: 'ok',
        value: cardQuote({
          is_immediate: false,
          proration_at: '2026-09-18T12:00:00.000Z',
        }),
      },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    reportConfirm('ctoken_1')

    await waitFor(() => expect(fake.subscribe).toHaveBeenCalled())
    expect(fake.subscribe.mock.calls[0][0]).not.toHaveProperty('proration_at')
  })

  it('stops announcing a failed submission once a new quote replaces it', async () => {
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    fake.subscribe.mockResolvedValueOnce({ status: 'error', code: 'CONFLICT' })

    reportConfirm('ctoken_1')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That change conflicts with your current subscription.',
    )

    const next = `/v1/checkout?${ENTRY_QUERY}&plan=creator_annual`
    fake.previewSubscribe.mockResolvedValue({
      status: 'ok',
      value: cardQuote({ quote_id: 'q_2' }),
    })
    recordBillingEntry(parseBillingEntry(next))
    await fake.router.push(next)

    await waitFor(() =>
      expect(
        screen.queryByText(
          'That change conflicts with your current subscription.',
        ),
      ).toBeNull(),
    )
  })

  it('redirects this tab when the server offers a hosted continuation', async () => {
    const assign = stubNavigation()
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    fake.publishOperation(
      hostedPendingOperation('https://hooks.stripe.test/redirect/op_1'),
    )

    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        'https://hooks.stripe.test/redirect/op_1',
      ),
    )
    expect(challengeMocks.handleNextAction).not.toHaveBeenCalled()
  })

  it('offers no second way to the verification page once this tab is redirecting there', async () => {
    const assign = stubNavigation()
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    fake.publishOperation(
      hostedPendingOperation('https://hooks.stripe.test/redirect/op_1'),
    )

    await waitFor(() => expect(assign).toHaveBeenCalled())
    expect(
      screen.queryByRole('button', { name: 'Complete verification' }),
    ).toBeNull()
  })

  it('offers no second way to the verification page while an Alipay Pay is taking this tab there', async () => {
    stubNavigation()
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    fake.subscribe.mockImplementation(() => new Promise(() => {}))

    reportConfirm('ctoken_1', 'alipay')
    await waitFor(() => expect(fake.subscribe).toHaveBeenCalledOnce())
    fake.publishOperation({
      ...challengedPendingOperation('pi_1_secret'),
      actionUrl: 'https://hooks.stripe.test/redirect/op_1',
    })

    await waitFor(() =>
      expect(challengeMocks.handleNextAction).toHaveBeenCalledWith(
        'pi_1_secret',
      ),
    )
    expect(
      screen.queryByRole('button', { name: 'Complete verification' }),
    ).toBeNull()

    const backFromAlipay = new Event('pageshow')
    Object.defineProperty(backFromAlipay, 'persisted', { value: true })
    window.dispatchEvent(backFromAlipay)

    expect(
      await screen.findByRole('button', { name: 'Complete verification' }),
    ).toBeInTheDocument()
  })

  it('drives the 3DS challenge in place when the continuation is embedded', async () => {
    const assign = stubNavigation()
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    expect(challengeMocks.createPort).toHaveBeenCalledWith('pk_test_example')

    fake.publishOperation(challengedPendingOperation('pi_1_secret'))

    await waitFor(() =>
      expect(challengeMocks.handleNextAction).toHaveBeenCalledWith(
        'pi_1_secret',
      ),
    )
    expect(fake.reportChallengeStarted).toHaveBeenCalledWith('op_1')
    expect(assign).not.toHaveBeenCalled()
  })

  it('shows the success step and closes back to the product with the outcome', async () => {
    const assign = stubNavigation()
    const sent = trackedBillingEvents()
    await renderCheckout(CHECKOUT_PATH, {
      subscribe: {
        status: 'ok',
        value: { phase: 'succeeded', operation: succeededOperation('op_9') },
      },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    reportConfirm('ctoken_1')

    expect(
      await screen.findByRole('heading', { name: "You're all set" }),
    ).toBeInTheDocument()
    const [, close] = screen.getAllByRole('button', { name: 'Close' })
    await userEvent.click(close)
    expect(assign).toHaveBeenCalledExactlyOnceWith(
      'https://testcloud.comfy.org/?billing_result=success&billing_ref=op_9',
    )
    expect(
      sent().filter((event) => event.operation === 'web_return'),
    ).toStrictEqual([
      {
        operation: 'web_return',
        stage: 'clicked',
        outcome: 'pending',
        control: 'success_close',
      },
    ])
  })

  it('offers the team invite on a multi-seat success and sends it to the workspace', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      subscribe: {
        status: 'ok',
        value: { phase: 'succeeded', operation: succeededOperation('op_9') },
      },
      status: {
        is_active: true,
        has_funds: true,
        max_seats: 20,
        occupied_seats: 1,
        scheduled_change: null,
        ended_at: null,
        team_credit_stop: null,
      },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    reportConfirm('ctoken_1')

    expect(
      await screen.findByRole('heading', { name: 'Invite your team' }),
    ).toBeInTheDocument()
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Enter emails separated by commas' }),
      'ada@example.com,',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Send invites' }))

    expect(
      await screen.findByText('An invite was sent to ada@example.com'),
    ).toBeInTheDocument()
    expect(fake.invites.createInvite).toHaveBeenCalledWith('ada@example.com')
  })

  it('replaces a failed invite message when a retry finds the invitee already invited', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      subscribe: {
        status: 'ok',
        value: { phase: 'succeeded', operation: succeededOperation('op_9') },
      },
      status: {
        is_active: true,
        has_funds: true,
        max_seats: 20,
        occupied_seats: 1,
        scheduled_change: null,
        ended_at: null,
        team_credit_stop: null,
      },
    })
    vi.mocked(fake.invites.createInvite)
      .mockResolvedValueOnce({ status: 'error', code: 'REQUEST_FAILED' })
      .mockResolvedValueOnce({
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 409,
      })
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    reportConfirm('ctoken_1')

    await userEvent.type(
      await screen.findByRole('textbox', {
        name: 'Enter emails separated by commas',
      }),
      'ada@example.com,',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Send invites' }))
    expect(
      await screen.findByText("Couldn't send 1 invite. Try again."),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Send invites' }))

    expect(
      await screen.findByText(
        'ada@example.com is already a member or has a pending invite.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Try again/)).not.toBeInTheDocument()
  })

  it('shows no invite on a single-seat success', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      subscribe: {
        status: 'ok',
        value: { phase: 'succeeded', operation: succeededOperation('op_9') },
      },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    reportConfirm('ctoken_1')

    await screen.findByRole('heading', { name: "You're all set" })
    await waitFor(() => expect(fake.readStatus).toHaveBeenCalled())
    expect(
      screen.queryByRole('heading', { name: 'Invite your team' }),
    ).toBeNull()
    expect(fake.invites.listPendingInvites).not.toHaveBeenCalled()
  })

  it('returns the customer into the workspace the session was minted for', async () => {
    const assign = stubNavigation()
    workspace.session = teamSession()
    workspace.bound = 'ws-other'
    await renderCheckout(CHECKOUT_PATH, {
      subscribe: {
        status: 'ok',
        value: { phase: 'succeeded', operation: succeededOperation('op_9') },
      },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    reportConfirm('ctoken_1')

    await screen.findByRole('heading', { name: "You're all set" })
    const [, close] = screen.getAllByRole('button', { name: 'Close' })
    await userEvent.click(close)
    expect(assign).toHaveBeenCalledExactlyOnceWith(
      'https://testcloud.comfy.org/?workspace=ws-team&billing_result=success&billing_ref=op_9',
    )
  })

  it('names the minted workspace on the hosted payment way back here', async () => {
    workspace.session = teamSession()
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    reportConfirm('ctoken_1')

    await waitFor(() => expect(fake.subscribe).toHaveBeenCalled())
    const [request] = fake.subscribe.mock.calls[0]
    const returnUrl = new URL(String(request.return_url))
    expect(returnUrl.pathname).toBe('/v1/result')
    expect(returnUrl.searchParams.get('workspace')).toBe('ws-team')
  })

  it.for([
    ['card_declined', 'Your bank declined this payment.'],
    ['generic', 'Your bank declined this payment.'],
    ['insufficient_funds', 'This payment method has insufficient funds.'],
    ['expired_card', 'This card has expired.'],
    ['incorrect_cvc', 'The card security code is incorrect.'],
    ['processing_error', "Your payment couldn't be processed."],
    [
      'authentication_failed',
      "We couldn't complete payment verification. Please try again.",
    ],
    [
      'authentication_required',
      "We couldn't complete payment verification. Please try again.",
    ],
    [
      'payment_not_completed',
      "We couldn't complete payment verification. Please try again.",
    ],
  ] as const)(
    'reports a %s decline as the app does and keeps the confirm usable',
    async ([reason, detail]) => {
      await renderCheckout(CHECKOUT_PATH, {
        subscribe: {
          status: 'ok',
          value: { phase: 'failed', operation: failedOperation(reason) },
        },
      })
      await screen.findByRole('button', { name: 'Pay and subscribe' })

      reportConfirm('ctoken_1')

      const toast = await screen.findByRole('alert')
      expect(toast).toHaveTextContent('Error')
      expect(toast).toHaveTextContent(detail)
      expect(formProps.value.isLoading).toBe(false)
      expect(
        screen.getByRole('heading', { name: 'Confirm your payment' }),
      ).toBeInTheDocument()
    },
  )

  it('recovers the signup payment its link names', async () => {
    const fake = await renderCheckout(`${CHECKOUT_PATH}&operation=op_signup`, {
      recover: { status: 'ok', value: undefined },
    })

    await vi.waitFor(() =>
      expect(fake.recover).toHaveBeenCalledWith({
        includeSettled: true,
        preferWorkspacePending: true,
        operation: { id: 'op_signup', kind: 'subscription' },
      }),
    )
  })

  it('keeps a recovered tax checkout on the address form until it can reprice', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: { status: 'ok', value: cardQuote({ automatic_tax: true }) },
      recover: {
        status: 'ok',
        value: serverPhasePendingOperation('awaiting_payment_method'),
      },
    })
    expect(
      await screen.findByRole('button', { name: 'Pay and subscribe' }),
    ).toBeDisabled()
    expect(formProps.mounted).toBe(true)
    expect(
      screen.queryByRole('button', { name: 'Complete your payment' }),
    ).not.toBeInTheDocument()
    reportConfirm('ctoken_old')
    expect(fake.subscribe).not.toHaveBeenCalled()
  })

  it('picks up a checkout parked on a payment method and offers to complete it, as the app does', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      recover: {
        status: 'ok',
        value: serverPhasePendingOperation('awaiting_payment_method'),
      },
      subscribe: { status: 'error', code: 'OPERATION_ALREADY_PENDING' },
    })

    const complete = await screen.findByRole('button', {
      name: 'Complete your payment',
    })
    expect(
      screen.getByText(
        'Your earlier checkout is still waiting for a payment method. Complete your payment to activate this plan.',
      ),
    ).toBeInTheDocument()
    expect(fake.recover).toHaveBeenCalled()
    expect(complete).toBeEnabled()
    expect(formProps.mounted).toBe(false)

    await userEvent.click(complete)

    expect(
      await screen.findByText(
        'A payment you started earlier is still going through. It has to finish before you can choose a different plan.',
      ),
    ).toBeInTheDocument()
  })

  describe('over a payment recovered on another plan', () => {
    type ServerPlan = NonNullable<BillingOperationReceipt['plan']>

    const TEAM_MONTHLY: ServerPlan = {
      slug: 'team_monthly',
      duration: 'MONTHLY',
      tier: 'TEAM',
      price_cents: 66_500,
      currency: 'usd',
    }

    function recoveredOn(plan: ServerPlan) {
      const recovered = {
        ...challengedPendingOperation('pi_team_secret'),
        id: 'op_team',
        plan,
      }
      return recovered
    }

    it.for<{
      name: string
      plan: ServerPlan
      summary: string
    }>([
      {
        name: 'its own plan and monthly rate',
        plan: TEAM_MONTHLY,
        summary: 'Team Monthly$665.00USD / mo',
      },
      {
        name: 'the per-month figure the server gives an annual plan',
        plan: {
          slug: 'pro_annual',
          duration: 'ANNUAL',
          tier: 'PRO',
          price_cents: 48_000,
          monthly_price_cents: 4_000,
          currency: 'usd',
        },
        summary: 'Pro Yearly$40.00USD / mo',
      },
      {
        name: 'no name or price where the server describes neither',
        plan: { slug: 'team_seats_legacy', duration: 'MONTHLY' },
        summary: '',
      },
    ])('summarizes it with $name', async ({ plan, summary }) => {
      await renderCheckout(CHECKOUT_PATH, {
        recover: { status: 'ok', value: recoveredOn(plan) },
      })

      const shown = await screen.findByTestId('checkout-operation-plan')

      expect(shown.textContent.replace(/\s+/g, ' ').trim()).toBe(summary)
      expect(screen.getByRole('main')).not.toHaveTextContent(
        /Creator|\$28|Total due today/,
      )
    })

    it("ends on the plan the server says it bought, not the link's", async () => {
      const fake = await renderCheckout(CHECKOUT_PATH, {
        recover: { status: 'ok', value: recoveredOn(TEAM_MONTHLY) },
      })
      await screen.findByTestId('checkout-operation-plan')

      fake.publishOperation({
        ...succeededOperation('op_team'),
        phase: 'succeeded',
        receipt: { plan: TEAM_MONTHLY },
      })

      expect(
        await screen.findByRole('heading', { name: "You're all set" }),
      ).toBeInTheDocument()
      const plan = screen.getByTestId('checkout-operation-plan')
      expect(plan).toHaveTextContent('Team Monthly')
      expect(plan).toHaveTextContent('$665.00')
      expect(screen.getByRole('main')).not.toHaveTextContent('Creator')
    })
  })

  it('holds the confirm while a recovered invoice payment settles, as the app does', async () => {
    await renderCheckout(CHECKOUT_PATH, {
      recover: {
        status: 'ok',
        value: serverPhasePendingOperation('awaiting_invoice_payment'),
      },
    })

    await waitFor(() => expect(formProps.value.isLoading).toBe(true))
    expect(
      screen.queryByRole('button', { name: 'Complete your payment' }),
    ).toBeNull()
  })

  it('shows a failed in-page verification inline, as the app does', async () => {
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    fake.publishOperation({
      ...challengedPendingOperation('pi_1_secret'),
      challenge: { status: 'failed', clientSecret: 'pi_1_secret' },
    })

    expect(
      await screen.findByText(
        "We couldn't complete payment verification. Please try again.",
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Processing payment — setting up your workspace...'),
    ).toBeInTheDocument()
  })

  it('releases the confirm once the in-page verification fails, before the server settles', async () => {
    const fake = await renderCheckout()
    fake.subscribe.mockReturnValue(new Promise(() => {}))
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    reportConfirm('ctoken_1')
    await waitFor(() => expect(formProps.value.isLoading).toBe(true))

    fake.publishOperation(challengedPendingOperation('pi_1_secret'))
    expect(formProps.value.isLoading).toBe(true)

    fake.publishOperation({
      ...challengedPendingOperation('pi_1_secret'),
      challenge: { status: 'failed', clientSecret: 'pi_1_secret' },
    })

    await waitFor(() => expect(formProps.value.isLoading).toBe(false))
  })

  it('announces the processing toast as an alert, as the app does', async () => {
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    fake.publishOperation(pendingOperation())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Processing payment — setting up your workspace...',
    )
  })

  it('prompts instead of spinning while a hosted page waits on the customer', async () => {
    stubNavigation()
    const fake = await renderCheckout()
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    fake.publishOperation(hostedPendingOperation('https://bank.example/verify'))

    expect(
      await screen.findByText(
        'Verify your payment to finish setting up your workspace',
      ),
    ).toBeInTheDocument()
    expect(
      screen.queryByText('Processing payment — setting up your workspace...'),
    ).toBeNull()
  })

  it.for([
    ['a subscribe the server charged for', 'pending_payment', true],
    ['a plan the server activated on the spot', 'subscribed', false],
  ] as const)(
    'announces success for %s: %s',
    async ([, issuedStatus, announced]) => {
      await renderCheckout(CHECKOUT_PATH, {
        subscribe: {
          status: 'ok',
          value: {
            phase: 'succeeded',
            operation: succeededOperation(),
            issuedStatus,
          },
        },
      })
      await screen.findByRole('button', { name: 'Pay and subscribe' })

      reportConfirm('ctoken_1')

      await screen.findByRole('heading', { name: "You're all set" })
      await waitFor(() =>
        expect(
          screen.queryByText('Subscription updated successfully') !== null,
        ).toBe(announced),
      )
    },
  )

  it('names the served cancel_at, not the period end, as the end date', async () => {
    await renderCheckout(CHECKOUT_PATH, {
      preview: {
        status: 'ok',
        value: upgradeQuote({
          requires_reactivation_confirmation: true,
          cancel_at: '2026-10-25T00:00:00.000Z',
        }),
      },
    })

    expect(
      await screen.findByText(/was set to end on Oct 25, 2026/),
    ).toBeInTheDocument()
    expect(screen.queryByText(/was set to end on Oct 19, 2026/)).toBeNull()
  })

  it('holds a reactivating plan change until its charge is acknowledged', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: {
        status: 'ok',
        value: upgradeQuote({
          requires_reactivation_confirmation: true,
          requires_reactivation_charge_confirmation: true,
          cancel_at: '2026-10-25T00:00:00.000Z',
          amount_due_cents: 4500,
        }),
      },
    })
    const confirm = await screen.findByRole('button', {
      name: 'Confirm & reactivate — $45.00 today',
    })
    expect(confirm).toBeDisabled()

    await userEvent.click(
      screen.getByRole('checkbox', {
        name: "I understand I'll be charged $45.00 today",
      }),
    )
    expect(confirm).toBeEnabled()
    await userEvent.click(confirm)

    await waitFor(() =>
      expect(fake.subscribe).toHaveBeenCalledWith(
        expect.objectContaining({ confirm_reactivation: true }),
      ),
    )
    expect(fake.subscribe.mock.calls[0][0]).not.toHaveProperty(
      'confirmation_token',
    )
  })

  describe('cancel payment and try again', () => {
    const CANCEL = 'Cancel payment and try again'

    function declinedPlanChange(cancelable?: boolean): BillingOperationState {
      return {
        ...serverPhasePendingOperation('awaiting_invoice_payment'),
        authenticationState: 'failed_retryable',
        declineReason: 'authentication_failed',
        ...(cancelable === undefined ? {} : { cancelable }),
      }
    }

    async function renderDeclinedPlanChange(
      cancelable?: boolean,
      options: FakeBillingClientOptions = {},
    ) {
      const fake = await renderCheckout(CHECKOUT_PATH, {
        preview: { status: 'ok', value: upgradeQuote() },
        ...options,
      })
      await screen.findByRole('button', { name: 'Confirm upgrade' })
      fake.publishOperation(declinedPlanChange(cancelable))
      await nextTick()
      return fake
    }

    it.for([
      { cancelable: true, offered: true },
      { cancelable: false, offered: false },
      { cancelable: undefined, offered: false },
    ])(
      'offers the cancel only when the server says the payment is cancelable ($cancelable)',
      async ({ cancelable, offered }) => {
        await renderDeclinedPlanChange(cancelable)

        expect(screen.queryByRole('button', { name: CANCEL }) !== null).toBe(
          offered,
        )
      },
    )

    it('cancels the payment once and frees the confirm when the operation settles', async () => {
      const fake = await renderDeclinedPlanChange(true)
      expect(
        screen.getByRole('button', { name: 'Confirm upgrade' }),
      ).toBeDisabled()

      await userEvent.click(screen.getByRole('button', { name: CANCEL }))
      expect(fake.cancelOperation).toHaveBeenCalledExactlyOnceWith(
        'op_1',
        expect.any(AbortSignal),
      )

      fake.publishOperation(failedOperation('authentication_failed'))

      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Confirm upgrade' }),
        ).toBeEnabled(),
      )
      expect(screen.queryByRole('button', { name: CANCEL })).toBeNull()
    })

    it.for([
      'timed_out',
      'reconciliation_needed',
      'superseded',
      'missing',
    ] as const)(
      'ends the cancellation wait when the exact status is %s',
      async (phase) => {
        const fake = await renderDeclinedPlanChange(true, {
          cancelOperation: { status: 'cancel_requested' },
        })
        fake.recover.mockResolvedValue({
          status: 'ok',
          value: phase === 'missing' ? undefined : unresolvedOperation(phase),
        })

        vi.useFakeTimers({ toFake: ['setTimeout'] })
        try {
          await userEvent
            .setup({ advanceTimers: vi.advanceTimersByTime })
            .click(screen.getByRole('button', { name: CANCEL }))
          await vi.advanceTimersByTimeAsync(1500)
          expect(
            screen.queryByRole('button', { name: 'Canceling…' }),
          ).not.toBeInTheDocument()
          const reads = fake.recover.mock.calls.length
          await vi.advanceTimersByTimeAsync(45000)
          expect(fake.recover).toHaveBeenCalledTimes(reads)
        } finally {
          vi.useRealTimers()
        }
      },
    )

    it('keeps Confirm locked after rechecking a parked cancellation that has not settled', async () => {
      const fake = await renderDeclinedPlanChange(true, {
        cancelOperation: { status: 'cancel_requested' },
      })
      fake.recover.mockResolvedValueOnce({
        status: 'ok',
        value: unresolvedOperation('superseded'),
      })
      vi.useFakeTimers({ toFake: ['setTimeout'] })
      try {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
        await user.click(screen.getByRole('button', { name: CANCEL }))
        await vi.advanceTimersByTimeAsync(1_500)
        const parked = serverPhasePendingOperation('awaiting_payment_method')
        fake.publishOperation(parked)
        fake.recover.mockResolvedValueOnce({ status: 'ok', value: parked })
        await user.click(screen.getByRole('button', { name: 'Try again' }))

        expect(
          screen.getByRole('button', { name: 'Confirm upgrade' }),
        ).toBeDisabled()
        expect(fake.subscribe).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })

    it.for([
      {
        answer: { status: 'not_canceled', code: 'PAYMENT_IN_FLIGHT' },
        shown: "This payment is already processing and can't be canceled.",
      },
      {
        answer: { status: 'not_canceled', code: 'NOT_CANCELABLE' },
        shown: 'This payment can no longer be canceled.',
      },
      {
        answer: {
          status: 'error',
          code: 'REQUEST_FAILED',
          serverMessage: 'Billing is briefly unavailable.',
        },
        shown: "We couldn't cancel this payment. Please try again.",
      },
    ] as const)(
      'shows our own copy, never the server text, when the cancel fails ($answer.code)',
      async ({ answer, shown }) => {
        await renderDeclinedPlanChange(true, { cancelOperation: answer })

        await userEvent.click(screen.getByRole('button', { name: CANCEL }))

        expect(await screen.findByText(shown)).toBeInTheDocument()
      },
    )
  })

  it('re-quotes and asks when the server, not the quote, demands the confirmation', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: { status: 'ok', value: upgradeQuote() },
    })
    fake.subscribe.mockResolvedValueOnce({
      status: 'error',
      code: 'REACTIVATION_CONFIRMATION_REQUIRED',
    })

    const confirmUpgrade = await screen.findByRole('button', {
      name: 'Confirm upgrade',
    })
    fake.previewSubscribe.mockResolvedValue({
      status: 'ok',
      value: upgradeQuote({
        requires_reactivation_confirmation: true,
        requires_reactivation_charge_confirmation: true,
        cancel_at: '2026-10-25T00:00:00.000Z',
      }),
    })
    await userEvent.click(confirmUpgrade)

    const reactivate = await screen.findByRole('button', {
      name: 'Confirm & reactivate — $28.00 today',
    })
    expect(fake.previewSubscribe).toHaveBeenCalledTimes(2)
    expect(fake.subscribe).toHaveBeenCalledTimes(1)
    expect(reactivate).toBeDisabled()

    await userEvent.click(screen.getByRole('checkbox'))
    await userEvent.click(reactivate)

    await waitFor(() => expect(fake.subscribe).toHaveBeenCalledTimes(2))
    expect(fake.subscribe).toHaveBeenLastCalledWith(
      expect.objectContaining({ confirm_reactivation: true }),
    )
  })

  it('re-quotes a stale quote and pays against the replacement', async () => {
    const fake = await renderCheckout(CHECKOUT_PATH, {
      preview: { status: 'ok', value: upgradeQuote() },
    })
    fake.subscribe.mockResolvedValueOnce({
      status: 'error',
      code: 'QUOTE_STALE',
    })
    fake.previewSubscribe.mockResolvedValueOnce({
      status: 'ok',
      value: upgradeQuote({
        quote_id: 'q_2',
        quote_version: 4,
        amount_due_cents: 3100,
      }),
    })

    await userEvent.click(
      await screen.findByRole('button', { name: 'Confirm upgrade' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your quote changed. Review the updated amount and try again.',
    )
    expect(fake.previewSubscribe).toHaveBeenCalledTimes(2)
    expect(await screen.findByText('$31.00')).toBeInTheDocument()
    expect(screen.queryByText('$28.00')).not.toBeInTheDocument()

    await userEvent.click(
      screen.getByRole('button', { name: 'Confirm upgrade' }),
    )

    await waitFor(() => expect(fake.subscribe).toHaveBeenCalledTimes(2))
    expect(fake.subscribe).toHaveBeenLastCalledWith(
      expect.objectContaining({ quote_id: 'q_2', quote_version: 4 }),
    )
    expect(fake.subscribe).not.toHaveBeenLastCalledWith(
      expect.objectContaining({ quote_id: 'q_1' }),
    )
  })

  it.for(['QUOTE_STALE', 'REACTIVATION_CONFIRMATION_REQUIRED'] as const)(
    'keeps Confirm closed when refreshing a rejected quote fails ($0)',
    async (code) => {
      const fake = await renderCheckout(CHECKOUT_PATH, {
        preview: { status: 'ok', value: upgradeQuote() },
      })
      fake.subscribe.mockResolvedValueOnce({ status: 'error', code })
      fake.previewSubscribe.mockResolvedValueOnce({
        status: 'error',
        code: 'REQUEST_FAILED',
      })

      await userEvent.click(
        await screen.findByRole('button', { name: 'Confirm upgrade' }),
      )

      expect(await screen.findByRole('alert')).toHaveTextContent(
        "Your quote expired and couldn't be refreshed. Choose your plan again.",
      )
      expect(
        screen.getByRole('button', { name: 'Confirm upgrade' }),
      ).toBeDisabled()
    },
  )

  it('tells the customer when the subscribe itself was refused and keeps the form', async () => {
    await renderCheckout(CHECKOUT_PATH, {
      subscribe: { status: 'error', code: 'REQUEST_FAILED' },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    reportConfirm('ctoken_1')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "We couldn't reach the billing service. Please try again.",
    )
    // Present is not the same as usable: a refused charge has to leave the
    // customer able to try again.
    expect(
      screen.getByRole('button', { name: 'Pay and subscribe' }),
    ).toBeEnabled()
  })

  it.for(['Back', 'Close'])(
    'closes a tab the product opened on %s, leaving the product where it was',
    async (action) => {
      const assign = stubNavigation()
      const close = vi.spyOn(window, 'close').mockImplementation(() => {
        vi.spyOn(window, 'closed', 'get').mockReturnValue(true)
      })
      await renderCheckout()
      await screen.findByRole('button', { name: 'Pay and subscribe' })

      await userEvent.click(screen.getByRole('button', { name: action }))

      expect(close).toHaveBeenCalledOnce()
      expect(assign).not.toHaveBeenCalled()
    },
  )

  it('closes the tab from the success step instead of opening the product in it', async () => {
    const assign = stubNavigation()
    const close = vi.spyOn(window, 'close').mockImplementation(() => {
      vi.spyOn(window, 'closed', 'get').mockReturnValue(true)
    })
    await renderCheckout(CHECKOUT_PATH, {
      subscribe: {
        status: 'ok',
        value: { phase: 'succeeded', operation: succeededOperation('op_9') },
      },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })
    reportConfirm('ctoken_1')
    await screen.findByRole('heading', { name: "You're all set" })

    const [, closeButton] = screen.getAllByRole('button', { name: 'Close' })
    await userEvent.click(closeButton)

    expect(close).toHaveBeenCalledOnce()
    expect(assign).not.toHaveBeenCalled()
  })

  it.for([
    { action: 'Back', control: 'back' },
    { action: 'Close', control: 'close' },
  ])(
    'returns to the product, where plans are chosen, on $action, and reports it',
    async ({ action, control }) => {
      const assign = stubNavigation()
      const sent = trackedBillingEvents()
      await renderCheckout()
      await screen.findByRole('button', { name: 'Pay and subscribe' })

      await userEvent.click(screen.getByRole('button', { name: action }))

      expect(assign).toHaveBeenCalledExactlyOnceWith(
        'https://testcloud.comfy.org/',
      )
      expect(sent()).toStrictEqual([
        {
          operation: 'web_return',
          stage: 'clicked',
          outcome: 'pending',
          control,
        },
      ])
    },
  )

  it.for([
    ['upgrade', true, 2800, 'Confirm upgrade'] as const,
    ['downgrade', true, 1400, 'Confirm upgrade'] as const,
    ['duration_change', false, 0, 'Confirm change'] as const,
  ])(
    'confirms a %s plan change against the saved payment method, no card form',
    async ([transitionType, isImmediate, costTodayCents, cta]) => {
      const fake = await renderCheckout(CHECKOUT_PATH, {
        preview: {
          status: 'ok',
          value: cardQuote({
            transition_type: transitionType,
            is_immediate: isImmediate,
            cost_today_cents: costTodayCents,
            amount_due_cents: costTodayCents,
          }),
        },
      })
      const confirm = await screen.findByRole('button', { name: cta })
      expect(formProps.mounted).toBe(false)

      await userEvent.click(confirm)

      await waitFor(() =>
        expect(fake.subscribe).toHaveBeenCalledWith(
          expect.objectContaining({ plan_slug: 'creator_monthly' }),
        ),
      )
      const [request] = fake.subscribe.mock.calls[0]
      expect(request).not.toHaveProperty('confirmation_token')
      expect(request).not.toHaveProperty('saved_payment_method_id')
    },
  )

  it('explains a quote the server refused and offers the way back', async () => {
    await renderCheckout(CHECKOUT_PATH, {
      preview: { status: 'error', code: 'NO_ACTIVE_SUBSCRIPTION' },
    })

    const assign = stubNavigation()
    const sent = trackedBillingEvents()
    expect(
      await screen.findByText('There is no active subscription to change.'),
    ).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Back' }))

    expect(assign).toHaveBeenCalledExactlyOnceWith(
      'https://testcloud.comfy.org/',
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

  it('shows the reason the server gave for a refused quote, as the app does', async () => {
    await renderCheckout(CHECKOUT_PATH, {
      preview: {
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 400,
        serverMessage:
          'team_credit_stop_id is required for the per-credit Team plan',
      },
    })

    expect(
      await screen.findByText(
        'team_credit_stop_id is required for the per-credit Team plan',
      ),
    ).toBeInTheDocument()
  })

  it.for([
    {
      name: 'a status-mapped refusal shows the server reason',
      failure: {
        code: 'CONFLICT',
        httpStatus: 409,
        serverMessage: 'That plan cannot be changed right now',
      },
      shown: 'That plan cannot be changed right now',
    },
    {
      name: 'a code billing-web words itself keeps its own copy',
      failure: {
        code: 'OPERATION_ALREADY_PENDING',
        httpStatus: 409,
        serverMessage: 'a subscription change is already in progress',
      },
      shown:
        'A payment you started earlier is still going through. It has to finish before you can choose a different plan.',
    },
  ] as const)('refused subscribe: $name', async ({ failure, shown }) => {
    await renderCheckout(CHECKOUT_PATH, {
      subscribe: { status: 'error', ...failure },
    })
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    reportConfirm('ctoken_1')

    expect(await screen.findByRole('alert')).toHaveTextContent(shown)
  })
})

/** What the facade sent to the RUM sink for one billing operation, in order. */
function reportedBillingEvents(operation: string) {
  return vi
    .mocked(datadogRum.addAction)
    .mock.calls.filter(([name]) => name.startsWith(`billing.${operation}.`))
    .map(([name, context]) => ({ name, context }))
}

describe('CheckoutView attempt telemetry', () => {
  const SOURCE_PATH = `${CHECKOUT_PATH}&source=subscribe_now_button`
  const ATTEMPT = {
    operation: 'subscription_checkout',
    tier: 'creator',
    cycle: 'monthly',
    checkout_type: 'new',
    payment_intent_source: 'subscribe_now_button',
    checkout_ui: 'embedded',
    billing_client: 'sdk',
    billing_surface: 'billing_web',
    product: 'comfyui',
  }

  beforeEach(() => {
    workspace.session = undefined
    workspace.bound = undefined
    formProps.mounted = false
    vi.mocked(datadogRum.getInitConfiguration).mockReturnValue({
      clientToken: 'pub',
      applicationId: 'app',
    })
  })

  it.for<{
    name: string
    subscribe: FakeBillingClientOptions['subscribe']
    terminal: Record<string, unknown>
  }>([
    {
      name: 'a payment the server settled',
      subscribe: {
        status: 'ok',
        value: {
          phase: 'succeeded',
          operation: succeededOperation('op_1'),
          issuedStatus: 'subscribed',
        },
      },
      terminal: {
        stage: 'succeeded',
        outcome: 'success',
        billing_op_id: 'op_1',
      },
    },
    {
      name: 'a decline',
      subscribe: {
        status: 'ok',
        value: {
          phase: 'failed',
          operation: failedOperation('card_declined', 'op_1'),
        },
      },
      terminal: {
        stage: 'failed',
        outcome: 'failure',
        failure_category: 'provider_decline',
        decline_reason: 'card_declined',
        billing_op_id: 'op_1',
      },
    },
    {
      name: 'a refusal before any operation exists',
      subscribe: { status: 'error', code: 'REQUEST_FAILED' },
      terminal: {
        stage: 'failed',
        outcome: 'failure',
        failure_category: 'network',
      },
    },
  ])('reports $name as one intent, one start and one terminal', async (row) => {
    await renderCheckout(SOURCE_PATH, { subscribe: row.subscribe })
    await screen.findByRole('button', { name: 'Pay and subscribe' })

    reportConfirm('ctoken_1')

    await waitFor(() =>
      expect(reportedBillingEvents('subscription_checkout')).toHaveLength(3),
    )
    expect(reportedBillingEvents('subscription_checkout')).toEqual([
      {
        name: 'billing.subscription_checkout.intent',
        context: { ...ATTEMPT, stage: 'intent', outcome: 'pending' },
      },
      {
        name: 'billing.subscription_checkout.started',
        context: { ...ATTEMPT, stage: 'started', outcome: 'pending' },
      },
      {
        name: `billing.subscription_checkout.${row.terminal.stage}`,
        context: {
          ...ATTEMPT,
          ...row.terminal,
          duration_ms: expect.any(Number),
        },
      },
    ])
  })

  it('keeps one attempt open across the reactivation the server demands, and ends it once', async () => {
    const fake = await renderCheckout(SOURCE_PATH, {
      preview: { status: 'ok', value: upgradeQuote() },
      subscribe: {
        status: 'ok',
        value: {
          phase: 'succeeded',
          operation: succeededOperation('op_1'),
          issuedStatus: 'subscribed',
        },
      },
    })
    fake.subscribe.mockResolvedValueOnce({
      status: 'error',
      code: 'REACTIVATION_CONFIRMATION_REQUIRED',
    })
    const confirmUpgrade = await screen.findByRole('button', {
      name: 'Confirm upgrade',
    })
    fake.previewSubscribe.mockResolvedValue({
      status: 'ok',
      value: upgradeQuote({
        requires_reactivation_confirmation: true,
        requires_reactivation_charge_confirmation: true,
        cancel_at: '2026-10-25T00:00:00.000Z',
      }),
    })
    await userEvent.click(confirmUpgrade)
    const reactivate = await screen.findByRole('button', {
      name: 'Confirm & reactivate — $28.00 today',
    })
    expect(
      reportedBillingEvents('subscription_checkout').map(({ name }) => name),
    ).toEqual([
      'billing.subscription_checkout.intent',
      'billing.subscription_checkout.started',
    ])

    await userEvent.click(screen.getByRole('checkbox'))
    await userEvent.click(reactivate)

    await waitFor(() =>
      expect(
        reportedBillingEvents('subscription_checkout').map(({ name }) => name),
      ).toEqual([
        'billing.subscription_checkout.intent',
        'billing.subscription_checkout.started',
        'billing.subscription_checkout.succeeded',
      ]),
    )
  })
})
