import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import type { Mock } from 'vitest'

import type {
  BillingResult,
  PaymentMethodsSnapshot,
  PreviewSubscribeInput,
  PreviewSubscribeResult,
  SavedPaymentMethod,
  SubscriptionPreview,
} from '@comfyorg/account-core/billing'
import { BILLING_CLIENT_KEY } from '@comfyorg/account-ui/billing'
import { parseBillingEntry } from '@comfyorg/billing-contract'

import { recordBillingEntry } from '@/entry/billingEntry'
import { createBillingI18n } from '@/i18n'
import { createFakeBillingClient, previewOf } from '@/test/fakeBillingClient'
import { WORKSPACE_INVITES_KEY } from '@/session/workspaceInvites'
import CheckoutView from '@/views/CheckoutView.vue'

const CHECKOUT_PATH =
  '/v1/checkout?product=comfyui&return_to=comfyui_workspace&plan=creator_monthly'

vi.mock(import('@datadog/browser-rum'))

vi.mock<unknown>(import('@/config/env'), () => ({
  BILLING_WEB_ENV: 'test',
  CLOUD_BASE_URL: 'https://testcloud.comfy.org',
}))

vi.mock(import('@/config/stripeKey'), () => ({
  awaitBillingWebStripeKey: () => Promise.resolve('pk_test_example'),
  useBillingWebStripeKey: () => ref('pk_test_example'),
}))

vi.mock(import('@/session/billingWebSession'), async () => {
  const { computed } = await import('vue')
  return {
    useBillingWebSession: () => ({
      phase: computed(() => 'signed-out' as const),
      user: computed(() => null),
      session: computed(() => undefined),
      failure: computed(() => undefined),
    }),
  }
})

vi.mock(import('@/entry/workspaceBinding'), () => ({
  boundWorkspaceId: () => undefined,
  bindEntryWorkspace: () => false,
}))

vi.mock(import('@/session/stripeChallengePort'), () => ({
  createDeferredStripeChallengePort: () => ({
    handleNextAction: async () => ({}),
    leavesPage: () => Promise.resolve(true),
  }),
}))

const stripe = vi.hoisted(() => {
  const addressElements: {
    on: Mock<(event: string, handler: (change: unknown) => void) => void>
  }[] = []
  const create = vi.fn((type: string) => {
    const element = {
      mount: vi.fn(),
      destroy: vi.fn(),
      on: vi.fn<(event: string, handler: (change: unknown) => void) => void>(),
      getValue: vi.fn(async () => ({ complete: false, value: {} })),
    }
    if (type === 'address') addressElements.push(element)
    return element
  })
  const elements = { create, update: vi.fn(async () => ({})), submit: vi.fn() }
  return {
    addressElements,
    loadStripe: vi.fn(async () => ({
      elements: () => elements,
      createConfirmationToken: vi.fn(),
    })),
  }
})

vi.mock<unknown>(import('@stripe/stripe-js/pure'), () => ({
  loadStripe: stripe.loadStripe,
}))

const savedAddress = {
  line1: '10 Main St',
  city: 'San Francisco',
  state: 'CA',
  postal_code: '94105',
  country: 'US',
}

const removedCard: SavedPaymentMethod = {
  id: 'pm_old',
  type: 'card',
  brand: 'mastercard',
  last4: '4444',
  is_default: true,
}

const visa: SavedPaymentMethod = {
  id: 'pm_visa',
  type: 'card',
  brand: 'visa',
  last4: '4242',
  is_default: true,
}

function taxPreview(overrides: Partial<SubscriptionPreview> = {}) {
  return previewOf({
    automatic_tax: true,
    amount_due_cents: 2800,
    currency: 'usd',
    payment_method_configuration_id: 'pmc_test',
    billing_address_prefill: savedAddress,
    ...overrides,
  })
}

function ratedPreview(input: PreviewSubscribeInput): PreviewSubscribeResult {
  return {
    status: 'ok',
    value: taxPreview({
      tax_cents: 240,
      amount_due_cents: 3040,
      quote_id: `q_${input.billingAddress?.postal_code}`,
      quote_version: 1,
    }),
  }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function cardsResult(
  methods: readonly SavedPaymentMethod[],
): BillingResult<PaymentMethodsSnapshot> {
  return {
    status: 'ok',
    value: {
      scope: { userId: 'uid-1', workspaceId: 'ws-1', role: 'owner' },
      methods,
      readAt: 1_700_000_000_000,
    },
  }
}

async function renderCheckout(
  preview: SubscriptionPreview,
  cachedPaymentMethods?: readonly SavedPaymentMethod[],
) {
  recordBillingEntry(parseBillingEntry(CHECKOUT_PATH))
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/v1/checkout', component: CheckoutView }],
  })
  const fake = createFakeBillingClient({ cachedPaymentMethods })
  const cards = deferred<BillingResult<PaymentMethodsSnapshot>>()
  fake.readPaymentMethods.mockImplementation(() => cards.promise)
  fake.previewSubscribe.mockImplementation(async (input) =>
    input.billingAddress
      ? ratedPreview(input)
      : { status: 'ok', value: preview },
  )
  await router.push(CHECKOUT_PATH)
  await router.isReady()
  render(CheckoutView, {
    global: {
      plugins: [createBillingI18n(), router],
      provide: {
        [BILLING_CLIENT_KEY]: fake.client,
        [WORKSPACE_INVITES_KEY]: fake.invites,
      },
    },
  })
  await waitFor(() => expect(fake.previewSubscribe).toHaveBeenCalled())
  return { ...fake, cards }
}

function addressEditorOpened() {
  return stripe.addressElements.length > 0
}

function enterAddressInEditor(postalCode: string) {
  const onChange = stripe.addressElements[0].on.mock.calls.find(
    ([event]) => event === 'change',
  )?.[1]
  onChange?.({
    complete: true,
    value: { address: { ...savedAddress, postal_code: postalCode } },
  })
}

describe('CheckoutView saved billing address', () => {
  beforeEach(() => {
    stripe.addressElements.length = 0
  })

  it('shows the saved address with one Update link when the tax preview arrives before the saved cards', async () => {
    const { cards } = await renderCheckout(taxPreview())
    await new Promise((settle) => setTimeout(settle))
    expect(addressEditorOpened()).toBe(false)

    cards.resolve(cardsResult([visa]))

    expect(
      await screen.findAllByRole('button', { name: 'Update' }),
    ).toHaveLength(1)
    expect(screen.getByText('10 Main St')).toBeInTheDocument()
    expect(screen.getByText('visa •••• 4242')).toBeInTheDocument()
    expect(addressEditorOpened()).toBe(false)
  })

  it('waits for the fresh saved cards when the cached list is empty', async () => {
    const { cards } = await renderCheckout(taxPreview(), [])
    await new Promise((settle) => setTimeout(settle))
    expect(addressEditorOpened()).toBe(false)

    cards.resolve(cardsResult([visa]))

    expect(
      await screen.findAllByRole('button', { name: 'Update' }),
    ).toHaveLength(1)
    expect(screen.getByText('visa •••• 4242')).toBeInTheDocument()
    expect(addressEditorOpened()).toBe(false)
  })

  it('pays with the card the fresh list shows, not the cached default it replaced', async () => {
    const fake = await renderCheckout(taxPreview(), [removedCard])
    fake.cards.resolve(cardsResult([visa]))
    const pay = await screen.findByRole('button', { name: 'Pay and subscribe' })
    await waitFor(() => expect(pay).toBeEnabled())
    expect(screen.getByText('visa •••• 4242')).toBeInTheDocument()
    expect(screen.queryByText('mastercard •••• 4444')).toBeNull()

    await userEvent.click(pay)

    await waitFor(() =>
      expect(fake.subscribe).toHaveBeenCalledWith(
        expect.objectContaining({ saved_payment_method_id: 'pm_visa' }),
      ),
    )
  })

  it('keeps Pay disabled until the saved address is quoted, and again after Update until the new quote arrives', async () => {
    const fake = await renderCheckout(taxPreview())
    fake.cards.resolve(cardsResult([visa]))
    const pay = await screen.findByRole('button', { name: 'Pay and subscribe' })
    expect(pay).toBeDisabled()
    expect(screen.getAllByText('Pending tax calculation')).not.toHaveLength(0)

    await waitFor(() => expect(pay).toBeEnabled())

    const requote = deferred<PreviewSubscribeResult>()
    fake.previewSubscribe.mockImplementationOnce(() => requote.promise)
    await userEvent.click(screen.getByRole('button', { name: 'Update' }))
    expect(pay).toBeDisabled()
    await waitFor(() => expect(addressEditorOpened()).toBe(true))

    enterAddressInEditor('94110')
    await waitFor(() =>
      expect(fake.previewSubscribe).toHaveBeenLastCalledWith(
        expect.objectContaining({
          billingAddress: expect.objectContaining({ postal_code: '94110' }),
        }),
        expect.anything(),
      ),
    )
    expect(pay).toBeDisabled()

    requote.resolve(
      ratedPreview({
        planSlug: 'creator_monthly',
        billingAddress: { ...savedAddress, postal_code: '94110' },
      }),
    )
    await waitFor(() => expect(pay).toBeEnabled())
  })

  it.for([
    {
      case: 'the saved card has no address',
      preview: taxPreview({ billing_address_prefill: undefined }),
      cards: cardsResult([visa]),
    },
    {
      case: 'the saved address is incomplete',
      preview: taxPreview({
        billing_address_prefill: { ...savedAddress, postal_code: undefined },
      }),
      cards: cardsResult([visa]),
    },
    {
      case: 'there are no saved cards',
      preview: taxPreview(),
      cards: cardsResult([]),
    },
    {
      case: 'the saved card lookup fails',
      preview: taxPreview(),
      cards: { status: 'error', code: 'REQUEST_FAILED' } as const,
    },
  ])(
    'opens the address editor once the lookup settles when $case',
    async ({ preview, cards }) => {
      const fake = await renderCheckout(preview)
      fake.cards.resolve(cards)

      await waitFor(() => expect(addressEditorOpened()).toBe(true))
      expect(screen.queryByRole('button', { name: 'Update' })).toBeNull()
      expect(
        screen.getByRole('button', { name: 'Pay and subscribe' }),
      ).toBeDisabled()
    },
  )
})
