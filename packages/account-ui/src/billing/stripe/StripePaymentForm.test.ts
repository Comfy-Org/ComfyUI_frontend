import userEvent from '@testing-library/user-event'
import { cleanup, render, screen, waitFor, within } from '@testing-library/vue'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'
import { h } from 'vue'

import type { SubscriptionPreview } from '@comfyorg/account-core/billing'

import type {
  StripePaymentCopy,
  StripePaymentPhase
} from './stripePaymentPhase'
import StripePaymentForm from './StripePaymentForm.vue'

const stripeMocks = vi.hoisted(() => {
  const mount = vi.fn()
  const destroy = vi.fn()
  const on = vi.fn()
  const addressMount = vi.fn()
  const addressDestroy = vi.fn()
  const addressOn = vi.fn()
  const getAddressValue = vi.fn()
  const submit = vi.fn()
  const update = vi.fn()
  const paymentElement = { mount, destroy, on }
  const addressElement = {
    getValue: getAddressValue,
    mount: addressMount,
    destroy: addressDestroy,
    on: addressOn
  }
  const create = vi.fn((type: string) =>
    type === 'address' ? addressElement : paymentElement
  )
  const elements = { submit, create, update }
  const createConfirmationToken = vi.fn()
  const stripe = {
    elements: vi.fn(() => elements),
    createConfirmationToken
  }
  return {
    mount,
    destroy,
    on,
    addressMount,
    addressDestroy,
    addressOn,
    getAddressValue,
    submit,
    update,
    create,
    elements,
    createConfirmationToken,
    stripe,
    loadStripe: vi.fn(() => Promise.resolve(stripe))
  }
})

vi.mock<unknown>(import('@stripe/stripe-js/pure'), () => ({
  loadStripe: stripeMocks.loadStripe
}))

const COPY: StripePaymentCopy = {
  paymentMethod: 'Payment method',
  methodChoice: 'Choose a payment method',
  billingAddress: 'Billing address',
  addressReview: { confirm: 'Use this address', edit: 'Edit address' },
  alipayRenewalNote: 'Alipay renewal note',
  unavailable: 'Stripe is unavailable',
  genericError: 'Error'
}

/** What the host would send to its telemetry sink. */
let phaseEvents: StripePaymentPhase[] = []

const suggestedAddress = {
  line1: '5 River Road',
  line2: 'Unit 4',
  city: 'Portland',
  state: 'OR',
  postal_code: '97201',
  country: 'US'
}

function renderForm(
  amountCents = 66500,
  paymentMethodConfigurationId = 'pmc_test',
  props: {
    quoteId?: string
    quoteVersion?: number
    addressOnly?: boolean
    billingAddressPrefill?: SubscriptionPreview['billing_address_prefill']
    canSubmit?: boolean
    verificationPending?: boolean
    locked?: boolean
    publishableKey?: string
    themeKey?: string
    pageLayout?: boolean
    payOnce?: boolean
    savesCardOffSession?: boolean
    onConfirm?: (token: string) => void
    onSubmittingChange?: (submitting: boolean) => void
    container?: HTMLElement
  } = {}
) {
  const { publishableKey = 'pk_test_example', container, ...rest } = props
  return render(StripePaymentForm, {
    container,
    props: {
      publishableKey,
      amountCents,
      currency: 'usd',
      copy: COPY,
      paymentMethodConfigurationId,
      onPhase: (phase: StripePaymentPhase) => phaseEvents.push(phase),
      ...rest
    },
    // The host owns the pay action; this stands in for its button.
    slots: {
      submit: (slotProps: { disabled: boolean; loading: boolean }) =>
        h(
          'button',
          { type: 'submit', disabled: slotProps.disabled },
          'Pay and subscribe'
        )
    }
  })
}

describe('StripePaymentForm', () => {
  function fireStripeElementEvent(name: string, arg?: unknown) {
    const handler = stripeMocks.on.mock.calls.find(([event]) => event === name)
    handler?.[1]?.(arg)
  }

  function fireAddressElementEvent(name: string, arg?: unknown) {
    const handler = stripeMocks.addressOn.mock.calls.find(
      ([event]) => event === name
    )
    handler?.[1]?.(arg)
  }

  beforeEach(() => {
    phaseEvents = []
    stripeMocks.loadStripe.mockResolvedValue(stripeMocks.stripe)
    stripeMocks.stripe.elements.mockReturnValue(stripeMocks.elements)
    stripeMocks.create.mockImplementation((type: string) =>
      type === 'address'
        ? {
            mount: stripeMocks.addressMount,
            destroy: stripeMocks.addressDestroy,
            on: stripeMocks.addressOn,
            getValue: stripeMocks.getAddressValue
          }
        : {
            mount: stripeMocks.mount,
            destroy: stripeMocks.destroy,
            on: stripeMocks.on
          }
    )
    stripeMocks.submit.mockResolvedValue({})
    stripeMocks.update.mockResolvedValue(undefined)
    stripeMocks.createConfirmationToken.mockResolvedValue({
      confirmationToken: {
        id: 'ctoken_1',
        payment_method_preview: { type: 'alipay' }
      }
    })
  })

  afterEach(cleanup)

  it('leaves billing address collection to the Address Element alone', async () => {
    renderForm()
    await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalled())

    // Two address forms in one group can disagree, and the one the issuer sees
    // would then contradict the one collected for AVS.
    expect(stripeMocks.create).toHaveBeenCalledWith(
      'payment',
      expect.objectContaining({
        fields: { billingDetails: { address: 'never' } }
      })
    )
    expect(stripeMocks.create).toHaveBeenCalledWith('address', {
      mode: 'billing'
    })
  })

  it('themes Stripe from the theme scope the form renders in, not the page body', async () => {
    document.body.style.setProperty('--foreground', 'rgb(20, 20, 20)')
    document.body.style.setProperty('--background', 'rgb(255, 255, 255)')
    document.body.style.fontFamily = 'serif'
    const darkScope = document.createElement('div')
    darkScope.style.setProperty('--foreground', 'rgb(250, 250, 250)')
    darkScope.style.setProperty('--background', 'rgb(30, 30, 30)')
    darkScope.style.fontFamily = 'Inter'
    document.body.append(darkScope)
    onTestFinished(() => {
      darkScope.remove()
      document.body.removeAttribute('style')
    })

    renderForm(66500, 'pmc_test', { container: darkScope })
    await waitFor(() => expect(stripeMocks.stripe.elements).toHaveBeenCalled())

    expect(stripeMocks.stripe.elements).toHaveBeenCalledWith(
      expect.objectContaining({
        appearance: expect.objectContaining({
          variables: expect.objectContaining({
            colorText: 'rgb(250, 250, 250)',
            colorBackground: 'rgb(30, 30, 30)',
            fontFamily: 'Inter'
          })
        })
      })
    )
  })

  it('re-themes the mounted Elements in place when the host theme changes', async () => {
    const themeRoot = document.createElement('div')
    themeRoot.style.setProperty('--foreground', 'rgb(20, 20, 20)')
    themeRoot.style.setProperty('--background', 'rgb(255, 255, 255)')
    document.body.append(themeRoot)
    onTestFinished(() => themeRoot.remove())

    const { rerender } = renderForm(66500, 'pmc_test', {
      container: themeRoot,
      themeKey: 'light'
    })
    await waitFor(() =>
      expect(stripeMocks.addressMount).toHaveBeenCalledTimes(1)
    )

    themeRoot.style.setProperty('--foreground', 'rgb(250, 250, 250)')
    themeRoot.style.setProperty('--background', 'rgb(30, 30, 30)')
    await rerender({ themeKey: 'dark' })

    await waitFor(() =>
      expect(stripeMocks.update).toHaveBeenCalledWith({
        appearance: expect.objectContaining({
          variables: expect.objectContaining({
            colorText: 'rgb(250, 250, 250)',
            colorBackground: 'rgb(30, 30, 30)'
          })
        })
      })
    )
    expect(stripeMocks.stripe.elements).toHaveBeenCalledTimes(1)
    expect(stripeMocks.create).toHaveBeenCalledTimes(2)
    expect(stripeMocks.mount).toHaveBeenCalledTimes(1)
    expect(stripeMocks.addressMount).toHaveBeenCalledTimes(1)
    expect(stripeMocks.destroy).not.toHaveBeenCalled()
  })

  describe('checkout journey instrumentation', () => {
    it('emits payment_element_ready on the ready callback for the live mount', async () => {
      renderForm()
      await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalled())

      fireStripeElementEvent('ready')

      expect(phaseEvents).toContainEqual(
        expect.objectContaining({
          phase: 'payment_element_ready',
          element: 'payment'
        })
      )
    })

    it('distinguishes the address readiness from the payment element', async () => {
      renderForm()
      await waitFor(() =>
        expect(stripeMocks.addressMount).toHaveBeenCalledTimes(1)
      )

      fireStripeElementEvent('ready')
      fireAddressElementEvent('ready')

      const readyElements = phaseEvents
        .filter((event) => event.phase === 'payment_element_ready')
        .map((event) => event.element)
      expect(readyElements).toStrictEqual(['payment', 'address'])
    })

    it('reports a mount failure with a safe code from loaderror', async () => {
      renderForm()
      await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalled())

      fireStripeElementEvent('loaderror', {
        error: { code: 'invalid_request' }
      })

      expect(phaseEvents).toContainEqual(
        expect.objectContaining({
          phase: 'payment_element_failed',
          element: 'payment',
          element_phase: 'mount',
          error_code: 'invalid_request'
        })
      )
    })

    it('reports an Address Element load failure as a mount failure', async () => {
      renderForm()
      await waitFor(() =>
        expect(stripeMocks.addressMount).toHaveBeenCalledTimes(1)
      )

      fireAddressElementEvent('loaderror', {
        error: { code: 'invalid_request' }
      })

      expect(phaseEvents).toContainEqual(
        expect.objectContaining({
          phase: 'payment_element_failed',
          element: 'address',
          element_phase: 'mount',
          error_code: 'invalid_request'
        })
      )
    })

    it('emits submit attempted before a validation failure', async () => {
      const user = userEvent.setup()
      stripeMocks.submit.mockResolvedValue({
        error: { code: 'incomplete_number', message: 'Card is incomplete' }
      })
      renderForm()
      await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalled())

      await user.click(
        screen.getByRole('button', { name: 'Pay and subscribe' })
      )

      await waitFor(() =>
        expect(phaseEvents).toContainEqual(
          expect.objectContaining({
            phase: 'payment_submit_failed',
            submit_phase: 'validation',
            error_code: 'incomplete_number'
          })
        )
      )
      const phases = phaseEvents.map((event) => event.phase)
      expect(phases.indexOf('payment_submit_attempted')).toBeLessThan(
        phases.indexOf('payment_submit_failed')
      )
    })

    it('labels a rejected submit() as a validation failure', async () => {
      const user = userEvent.setup()
      stripeMocks.submit.mockRejectedValue(new Error('network'))
      renderForm()
      await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalled())

      await user.click(
        screen.getByRole('button', { name: 'Pay and subscribe' })
      )

      await waitFor(() =>
        expect(phaseEvents).toContainEqual(
          expect.objectContaining({
            phase: 'payment_submit_failed',
            submit_phase: 'validation'
          })
        )
      )
      expect(stripeMocks.createConfirmationToken).not.toHaveBeenCalled()
    })

    it('suppresses a submit rejection that resolves after unmount', async () => {
      const user = userEvent.setup()
      let rejectSubmit: (reason: unknown) => void = () => {}
      stripeMocks.submit.mockReturnValue(
        new Promise((_resolve, reject) => {
          rejectSubmit = reject
        })
      )
      const { unmount } = renderForm()
      await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalled())

      await user.click(
        screen.getByRole('button', { name: 'Pay and subscribe' })
      )
      unmount()
      phaseEvents = []
      rejectSubmit(new Error('late'))
      await Promise.resolve()

      expect(phaseEvents).toStrictEqual([])
    })

    it('delivers neither confirm nor a settled submitting state to the host after unmount', async () => {
      const user = userEvent.setup()
      const confirmed: string[] = []
      const submitting: boolean[] = []
      let resolveToken: (value: unknown) => void = () => {}
      stripeMocks.createConfirmationToken.mockReturnValue(
        new Promise((resolve) => {
          resolveToken = resolve
        })
      )
      const { unmount } = renderForm(66500, 'pmc_test', {
        onConfirm: (token: string) => confirmed.push(token),
        onSubmittingChange: (value: boolean) => submitting.push(value)
      })
      await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalled())

      await user.click(
        screen.getByRole('button', { name: 'Pay and subscribe' })
      )
      unmount()
      resolveToken({
        confirmationToken: {
          id: 'ctoken_late',
          payment_method_preview: { type: 'card' }
        }
      })
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(confirmed).toStrictEqual([])
      expect(submitting).toStrictEqual([true])
    })

    it('does not leak an element event after unmount', async () => {
      const { unmount } = renderForm()
      await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalled())
      unmount()
      phaseEvents = []

      fireStripeElementEvent('ready')

      expect(phaseEvents).toStrictEqual([])
    })
  })

  it('collects a one-time card payment the card is never saved for when paying once', async () => {
    renderForm(2500, 'pmc_topup', { payOnce: true })

    await waitFor(() =>
      expect(stripeMocks.stripe.elements).toHaveBeenCalledOnce()
    )
    expect(stripeMocks.stripe.elements).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'payment',
        amount: 2500,
        currency: 'usd',
        paymentMethodTypes: ['card']
      })
    )
    expect(stripeMocks.stripe.elements).not.toHaveBeenCalledWith(
      expect.objectContaining({ setupFutureUsage: expect.anything() })
    )
    expect(stripeMocks.stripe.elements).not.toHaveBeenCalledWith(
      expect.objectContaining({
        paymentMethodConfiguration: expect.anything()
      })
    )
    expect(stripeMocks.create).toHaveBeenCalledWith(
      'payment',
      expect.objectContaining({ wallets: { link: 'never' } })
    )
  })

  it('saves the card for off-session charges while paying once when asked, and follows the ask as it changes', async () => {
    const { rerender } = renderForm(2500, 'pmc_topup', {
      payOnce: true,
      savesCardOffSession: true
    })

    await waitFor(() =>
      expect(stripeMocks.stripe.elements).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'payment',
          paymentMethodTypes: ['card'],
          setupFutureUsage: 'off_session'
        })
      )
    )

    await rerender({ savesCardOffSession: false })

    await waitFor(() =>
      expect(stripeMocks.update).toHaveBeenCalledWith({
        setupFutureUsage: null
      })
    )
  })

  it('collects a renewal method when the balance covers the whole first charge', async () => {
    renderForm(0)

    await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalledTimes(1))
    expect(stripeMocks.stripe.elements).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'subscription',
        amount: 0,
        setupFutureUsage: 'off_session'
      })
    )
    expect(stripeMocks.addressMount).toHaveBeenCalledTimes(1)
    expect(
      screen.getByRole<HTMLButtonElement>('button', {
        name: 'Pay and subscribe'
      }).disabled
    ).toBe(false)
  })

  it('shows unavailable state when Stripe refuses the quoted amount', async () => {
    stripeMocks.stripe.elements.mockImplementationOnce(() => {
      throw new Error('IntegrationError: invalid amount')
    })

    renderForm(0, 'pmc_topup', { payOnce: true })

    expect(await screen.findByText('Stripe is unavailable')).toBeTruthy()
    expect(stripeMocks.mount).not.toHaveBeenCalled()
  })

  it('collects deferred subscription details and emits a confirmation token', async () => {
    const user = userEvent.setup()
    const { emitted } = renderForm()

    await waitFor(() => {
      expect(stripeMocks.stripe.elements).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'subscription',
          amount: 66500,
          currency: 'usd',
          setupFutureUsage: 'off_session',
          paymentMethodConfiguration: 'pmc_test'
        })
      )
    })
    expect(stripeMocks.create).toHaveBeenCalledWith('payment', {
      layout: {
        type: 'accordion',
        defaultCollapsed: false,
        radios: 'always',
        spacedAccordionItems: true
      },
      fields: { billingDetails: { address: 'never' } },
      terms: { card: 'never' }
    })
    expect(stripeMocks.mount).toHaveBeenCalledTimes(1)

    await user.click(
      screen.getByRole('button', {
        name: 'Pay and subscribe'
      })
    )

    expect(stripeMocks.submit).toHaveBeenCalledTimes(1)
    expect(stripeMocks.createConfirmationToken).toHaveBeenCalledWith({
      elements: stripeMocks.elements
    })
    expect(emitted().confirm).toEqual([['ctoken_1', 'alipay']])
  })

  it('makes the mounted elements inert while locked, and leaves the pay slot live', async () => {
    renderForm(66500, 'pmc_test', { locked: true })
    await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalled())

    const region = screen.getByRole('group', { name: 'Payment method' })
    expect(region.getAttribute('inert')).not.toBeNull()
    expect(within(region).getByText('Billing address')).toBeDefined()
    expect(
      within(region).queryByRole('button', { name: 'Pay and subscribe' })
    ).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Pay and subscribe' })
    ).toBeDefined()
  })

  it.for([
    { layout: 'embedded', pageLayout: false, titled: true },
    { layout: 'page', pageLayout: true, titled: false }
  ])(
    'the $layout layout names the payment group either way, and only titles it itself when embedded',
    async ({ pageLayout, titled }) => {
      renderForm(66500, 'pmc_test', { pageLayout })
      await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalled())

      expect(
        screen.getByRole('group', { name: 'Payment method' })
      ).toBeDefined()
      expect(
        screen.queryByRole('heading', { name: 'Payment method' }) !== null
      ).toBe(titled)
      expect(screen.queryByText('Choose a payment method') !== null).toBe(
        titled
      )
      expect(
        screen.getByRole('heading', { name: 'Billing address' })
      ).toBeDefined()
    }
  )

  it('collects a billing address alongside the payment element', async () => {
    renderForm()

    await waitFor(() =>
      expect(stripeMocks.create).toHaveBeenCalledWith('address', {
        mode: 'billing'
      })
    )
    expect(stripeMocks.addressMount).toHaveBeenCalledTimes(1)
  })

  it('blocks submission until the billing address is valid', async () => {
    const user = userEvent.setup()
    stripeMocks.submit.mockResolvedValue({
      error: { code: 'incomplete_address', message: 'Enter your address' }
    })
    const { emitted } = renderForm()

    await waitFor(() =>
      expect(stripeMocks.addressMount).toHaveBeenCalledTimes(1)
    )
    await user.click(screen.getByRole('button', { name: 'Pay and subscribe' }))

    expect(await screen.findByText('Enter your address')).toBeTruthy()
    expect(stripeMocks.createConfirmationToken).not.toHaveBeenCalled()
    expect(emitted().confirm).toBeUndefined()
  })

  it('keeps the customer in the form when Stripe rejects its contents', async () => {
    const user = userEvent.setup()
    stripeMocks.submit.mockResolvedValue({
      error: { message: 'Payment details are incomplete' }
    })
    const { emitted, rerender } = renderForm()

    await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalledTimes(1))
    await user.click(
      screen.getByRole('button', {
        name: 'Pay and subscribe'
      })
    )

    expect(
      await screen.findByText('Payment details are incomplete')
    ).toBeTruthy()
    expect(stripeMocks.createConfirmationToken).not.toHaveBeenCalled()
    expect(emitted().confirm).toBeUndefined()

    await rerender({ addressOnly: true })
    expect(screen.queryByText('Payment details are incomplete')).toBeNull()
    expect(stripeMocks.addressMount).toHaveBeenCalledTimes(1)
  })

  it.for([
    { country: 'US', line1: '5 River Road' },
    { ...suggestedAddress, city: ' ' },
    { ...suggestedAddress, state: '' },
    { ...suggestedAddress, postal_code: '9720' },
    { country: 'GB', line1: ' ' },
    { country: 'GB', line1: '5 River Road' },
    { country: 'GB', line1: '5 River Road', city: 'London' },
    { ...suggestedAddress, country: 'CA', state: '', postal_code: 'K1A 0B1' },
    { ...suggestedAddress, country: 'AU', state: ' ', postal_code: '2000' }
  ])(
    'opens the editor for an incomplete suggested address %o',
    async (address) => {
      const { emitted } = renderForm(3500, 'pmc_test', {
        addressOnly: true,
        billingAddressPrefill: address
      })
      await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalledOnce())
      expect(
        screen.queryByRole('button', { name: 'Use this address' })
      ).toBeNull()
      expect(stripeMocks.create).toHaveBeenCalledWith('address', {
        mode: 'billing',
        defaultValues: { address }
      })
      expect(emitted().billingAddressChange).toBeUndefined()
    }
  )

  it('allows review for a complete UK address without a region', () => {
    renderForm(3500, 'pmc_test', {
      addressOnly: true,
      billingAddressPrefill: {
        country: 'GB',
        line1: '5 River Road',
        city: 'London',
        postal_code: 'SW1A 1AA'
      }
    })
    expect(
      screen.getByRole('button', { name: 'Use this address' })
    ).toBeTruthy()
  })

  it('defers a hidden payment load failure until the buyer switches to card entry', async () => {
    const { emitted, rerender } = renderForm(3500, 'pmc_test', {
      addressOnly: true,
      billingAddressPrefill: suggestedAddress
    })
    await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalledOnce())
    await userEvent.click(
      screen.getByRole('button', { name: 'Use this address' })
    )
    fireStripeElementEvent('loaderror', {
      error: { code: 'payment_unavailable' }
    })
    expect(phaseEvents).toEqual([])
    expect(emitted().billingAddressChange).toEqual([[suggestedAddress]])
    await rerender({ addressOnly: false })
    expect(phaseEvents).toMatchObject([
      {
        phase: 'payment_element_failed',
        element: 'payment',
        error_code: 'payment_unavailable'
      }
    ])
  })

  it('does not report a recovered hidden load failure on switching to a new card', async () => {
    const { rerender } = renderForm(3500, 'pmc_test', { addressOnly: true })
    await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalledOnce())
    fireStripeElementEvent('loaderror', {
      error: { code: 'payment_unavailable' }
    })
    fireStripeElementEvent('ready')
    await rerender({ addressOnly: false })
    expect(phaseEvents).toEqual([
      { phase: 'payment_element_ready', element: 'payment' }
    ])
  })

  it('keeps a hidden payment load failure when an amount update recovers', async () => {
    const { rerender } = renderForm(3500, 'pmc_test', { addressOnly: true })
    await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalledOnce())
    fireStripeElementEvent('loaderror', {
      error: { code: 'payment_unavailable' }
    })
    stripeMocks.update.mockRejectedValueOnce(new Error('failed update'))
    await rerender({ amountCents: 3700 })
    await rerender({ amountCents: 3800 })
    expect(phaseEvents).toEqual([])
    await rerender({ addressOnly: false })
    expect(phaseEvents).toEqual([
      {
        phase: 'payment_element_failed',
        element: 'payment',
        element_phase: 'mount',
        error_code: 'payment_unavailable'
      }
    ])
  })

  it('forgets a failed hidden amount update after the latest amount succeeds', async () => {
    const { rerender } = renderForm(3500, 'pmc_test', { addressOnly: true })
    await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalledOnce())
    stripeMocks.update.mockRejectedValueOnce(new Error('failed update'))
    await rerender({ amountCents: 3700 })
    await rerender({ amountCents: 3800 })
    await rerender({ addressOnly: false })
    expect(stripeMocks.update).toHaveBeenCalledTimes(2)
    expect(
      phaseEvents.some((event) => event.phase === 'payment_element_failed')
    ).toBe(false)
  })

  it('keeps the suggestion out of the quote until confirmed and clears it on edit', async () => {
    const user = userEvent.setup()
    const { emitted, rerender } = renderForm(3500, 'pmc_test', {
      addressOnly: true,
      billingAddressPrefill: suggestedAddress
    })
    await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalledOnce())
    expect(screen.getByText('Unit 4')).toBeTruthy()
    expect(screen.getByText('Portland OR 97201')).toBeTruthy()
    expect(stripeMocks.addressMount).not.toHaveBeenCalled()
    expect(emitted().billingAddressChange).toBeUndefined()
    await user.click(screen.getByRole('button', { name: 'Use this address' }))
    expect(emitted().billingAddressChange).toEqual([[suggestedAddress]])
    expect(stripeMocks.createConfirmationToken).not.toHaveBeenCalled()
    await rerender({ quoteId: 'rated', billingAddressPrefill: undefined })
    expect(
      screen.queryByRole('button', { name: 'Use this address' })
    ).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Edit address' }))
    expect(emitted().billingAddressChange).toEqual([
      [suggestedAddress],
      [undefined]
    ])
    expect(stripeMocks.create).toHaveBeenCalledWith('address', {
      mode: 'billing',
      defaultValues: { address: suggestedAddress }
    })
    const edited = { ...suggestedAddress, line1: '2 Elm Street' }
    fireAddressElementEvent('change', {
      complete: true,
      value: { address: edited }
    })
    await rerender({
      quoteId: 'edited',
      billingAddressPrefill: suggestedAddress
    })
    expect(stripeMocks.addressMount).toHaveBeenCalledOnce()
    expect(emitted().billingAddressChange).toEqual([
      [suggestedAddress],
      [undefined],
      [edited]
    ])
    expect(screen.queryByText('Unit 4')).toBeNull()
  })

  it('switching to a new card opens a prefilled editor and invalidates the saved quote', async () => {
    const user = userEvent.setup()
    const { emitted, rerender } = renderForm(3500, 'pmc_test', {
      addressOnly: true,
      billingAddressPrefill: suggestedAddress
    })
    await user.click(screen.getByRole('button', { name: 'Use this address' }))
    await rerender({ addressOnly: false, billingAddressPrefill: undefined })
    expect(emitted().billingAddressChange).toEqual([
      [suggestedAddress],
      [undefined]
    ])
    expect(stripeMocks.create).toHaveBeenCalledWith('address', {
      mode: 'billing',
      defaultValues: { address: suggestedAddress }
    })
    await rerender({ addressOnly: true })
    expect(stripeMocks.addressMount).toHaveBeenCalledOnce()
    expect(
      screen.queryByRole('button', { name: 'Use this address' })
    ).toBeNull()
  })

  it('opens the editor directly for a new card with an address and for a saved card without one', async () => {
    const first = renderForm(3500, 'pmc_test', {
      billingAddressPrefill: suggestedAddress
    })
    await waitFor(() => expect(stripeMocks.addressMount).toHaveBeenCalledOnce())
    expect(stripeMocks.create).toHaveBeenCalledWith('address', {
      mode: 'billing',
      defaultValues: { address: suggestedAddress }
    })
    expect(first.emitted().billingAddressChange).toBeUndefined()
    first.unmount()
    renderForm(3500, 'pmc_test', { addressOnly: true })
    await waitFor(() =>
      expect(stripeMocks.addressMount).toHaveBeenCalledTimes(2)
    )
    expect(stripeMocks.create).toHaveBeenLastCalledWith('address', {
      mode: 'billing'
    })
    expect(
      screen.queryByRole('button', { name: 'Use this address' })
    ).toBeNull()
  })

  it.for([true, false])(
    'reads an untouched prefill on ready and quotes only complete addresses (%s)',
    async (complete) => {
      stripeMocks.getAddressValue.mockResolvedValueOnce({
        complete,
        value: { address: suggestedAddress }
      })
      const { emitted } = renderForm(3500, 'pmc_test', {
        billingAddressPrefill: suggestedAddress
      })
      await waitFor(() =>
        expect(stripeMocks.addressMount).toHaveBeenCalledOnce()
      )
      fireAddressElementEvent('ready')
      await Promise.resolve()
      expect(stripeMocks.getAddressValue).toHaveBeenCalledOnce()
      expect(emitted().billingAddressChange).toEqual(
        complete ? [[suggestedAddress]] : undefined
      )
    }
  )

  it('keeps an edit made before the prefill read finishes', async () => {
    let finish: (value: unknown) => void = () => {}
    stripeMocks.getAddressValue.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const { emitted } = renderForm(3500, 'pmc_test', {
      billingAddressPrefill: suggestedAddress
    })
    await waitFor(() => expect(stripeMocks.addressMount).toHaveBeenCalledOnce())
    fireAddressElementEvent('ready')
    const changed = { ...suggestedAddress, postal_code: '97202' }
    fireAddressElementEvent('change', {
      complete: true,
      value: { address: changed }
    })
    finish({ complete: true, value: { address: suggestedAddress } })
    await Promise.resolve()
    expect(emitted().billingAddressChange).toEqual([[changed]])
  })

  it('offers recovery when the prefill cannot be read', async () => {
    stripeMocks.getAddressValue.mockRejectedValueOnce(new Error('unavailable'))
    renderForm(3500, 'pmc_test', { billingAddressPrefill: suggestedAddress })
    await waitFor(() => expect(stripeMocks.addressMount).toHaveBeenCalledOnce())
    fireAddressElementEvent('ready')
    await waitFor(() =>
      expect(phaseEvents).toContainEqual({
        phase: 'payment_element_failed',
        element: 'address',
        element_phase: 'mount'
      })
    )
  })

  it('reports only complete address details and clears an incomplete edit', async () => {
    const { emitted } = renderForm()
    await waitFor(() => expect(stripeMocks.addressMount).toHaveBeenCalledOnce())
    const address = {
      line1: '123 Market Street',
      city: 'San Francisco',
      state: 'CA',
      postal_code: '94105',
      country: 'US'
    }
    fireAddressElementEvent('change', {
      complete: true,
      value: { address, name: 'Test Buyer' }
    })
    fireAddressElementEvent('change', { complete: false, value: { address } })
    expect(emitted().billingAddressChange).toEqual([[address], [undefined]])
  })

  it.for([
    { quoteId: 'new', quoteVersion: 1 },
    { quoteId: 'old', quoteVersion: 2 }
  ])(
    'drops a token minted before a tax quote changes to %o',
    async (replacement) => {
      let resolveToken: (value: unknown) => void = () => {}
      stripeMocks.createConfirmationToken.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveToken = resolve
        })
      )
      const { emitted, rerender } = renderForm(2173, 'pmc_test', {
        quoteId: 'old',
        quoteVersion: 1
      })
      await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalledOnce())
      await userEvent.click(
        screen.getByRole('button', { name: 'Pay and subscribe' })
      )
      await waitFor(() =>
        expect(stripeMocks.createConfirmationToken).toHaveBeenCalledOnce()
      )
      await rerender(replacement)
      resolveToken({
        confirmationToken: {
          id: 'ctoken_old',
          payment_method_preview: { type: 'card' }
        }
      })
      await waitFor(() =>
        expect(emitted().submittingChange).toEqual([[true], [false]])
      )
      expect(emitted().confirm).toBeUndefined()
    }
  )

  it('shows Stripe confirmation-token errors without leaving the form', async () => {
    const user = userEvent.setup()
    stripeMocks.createConfirmationToken.mockResolvedValue({
      error: { message: 'Your card was declined.' }
    })
    const { emitted } = renderForm()

    await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalledTimes(1))
    await user.click(
      screen.getByRole('button', {
        name: 'Pay and subscribe'
      })
    )

    expect(await screen.findByText('Your card was declined.')).toBeTruthy()
    expect(emitted().confirm).toBeUndefined()
  })

  it.for([
    {
      description: 'the quote cannot be submitted',
      props: { canSubmit: false }
    },
    {
      description: 'verification is pending',
      props: { verificationPending: true }
    }
  ])('blocks paying when $description', async ({ props }) => {
    renderForm(66500, 'pmc_test', props)
    await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalledTimes(1))

    expect(
      screen.getByRole<HTMLButtonElement>('button', {
        name: 'Pay and subscribe'
      }).disabled
    ).toBe(true)
  })

  it('shows unavailable state when Stripe configuration is missing', async () => {
    renderForm(66500, 'pmc_test', { publishableKey: '' })

    expect(await screen.findByText('Stripe is unavailable')).toBeTruthy()
    expect(stripeMocks.loadStripe).not.toHaveBeenCalled()
    expect(
      screen.getByRole<HTMLButtonElement>('button', {
        name: 'Pay and subscribe'
      }).disabled
    ).toBe(true)
  })

  it('shows unavailable state when Stripe fails to load', async () => {
    stripeMocks.loadStripe.mockRejectedValue(new Error('load failed'))

    renderForm()

    expect(await screen.findByText('Stripe is unavailable')).toBeTruthy()
    expect(
      screen.getByRole<HTMLButtonElement>('button', {
        name: 'Pay and subscribe'
      }).disabled
    ).toBe(true)
  })

  it.for([
    { amountCents: 72000, currency: 'EUR' },
    { amountCents: 0, currency: 'USD' }
  ])(
    'updates Stripe Elements when the quote changes to $amountCents $currency',
    async ({ amountCents, currency }) => {
      const { rerender } = renderForm()
      await waitFor(() => expect(stripeMocks.mount).toHaveBeenCalledTimes(1))

      await rerender({ amountCents, currency })

      expect(stripeMocks.update).toHaveBeenCalledWith({
        amount: amountCents,
        currency: currency.toLowerCase()
      })
    }
  )

  it('destroys the Stripe elements when the preview unmounts', async () => {
    const { unmount } = renderForm()
    await waitFor(() =>
      expect(stripeMocks.addressMount).toHaveBeenCalledTimes(1)
    )

    unmount()

    expect(stripeMocks.destroy).toHaveBeenCalledTimes(1)
    expect(stripeMocks.addressDestroy).toHaveBeenCalledTimes(1)
  })
})

describe('StripePaymentForm payment method configuration', () => {
  beforeEach(() => {
    phaseEvents = []
    stripeMocks.loadStripe.mockResolvedValue(stripeMocks.stripe)
    stripeMocks.stripe.elements.mockReturnValue(stripeMocks.elements)
    stripeMocks.create.mockImplementation((type: string) =>
      type === 'address'
        ? {
            mount: stripeMocks.addressMount,
            destroy: stripeMocks.addressDestroy,
            on: stripeMocks.addressOn,
            getValue: stripeMocks.getAddressValue
          }
        : {
            mount: stripeMocks.mount,
            destroy: stripeMocks.destroy,
            on: stripeMocks.on
          }
    )
  })

  it('mounts against the served configuration instead of a hardcoded method list', async () => {
    renderForm(66500, 'pmc_environment')

    await waitFor(() => {
      expect(stripeMocks.stripe.elements).toHaveBeenCalledWith(
        expect.objectContaining({
          paymentMethodConfiguration: 'pmc_environment'
        })
      )
    })
    expect(stripeMocks.stripe.elements).not.toHaveBeenCalledWith(
      expect.objectContaining({ paymentMethodTypes: expect.anything() })
    )
  })

  it('does not initialize Stripe when the backend configuration is absent', async () => {
    renderForm(66500, '')

    expect(await screen.findByText('Stripe is unavailable')).toBeTruthy()
    expect(stripeMocks.loadStripe).not.toHaveBeenCalled()
    expect(stripeMocks.stripe.elements).not.toHaveBeenCalled()
  })
})
