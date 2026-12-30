import '@testing-library/jest-dom/vitest'
import type {
  AddCreditsAutoTopUpOffer,
  AddCreditsRefusal,
  AutoTopUpActivation,
  AutoTopUpActivationOutcome,
  TopupBalanceAfter,
} from '@comfyorg/account-core/billing'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import { assert, describe, expect, expectTypeOf, it, vi } from 'vitest'

import AddCreditsDialog from './AddCreditsDialog.vue'
import type { AutoTopUpEdit } from './useAddCreditsAutoTopUp'
import type {
  AddCreditsCheckoutResult,
  AddCreditsCheckoutTab,
  AddCreditsPorts,
  AddCreditsQuoteResult,
} from './useAddCreditsDialog'

expectTypeOf<['threshold', true]>().not.toExtend<AutoTopUpEdit>()
expectTypeOf<['limitOn', 'false']>().not.toExtend<AutoTopUpEdit>()
expectTypeOf<['limitOn', true]>().toExtend<AutoTopUpEdit>()

const CHECKOUT_URL = 'https://billing.comfy.org/topup?session=cs_1'
const AUTO_TOP_UP_SETUP_URL =
  'https://platform.comfy.org/profile/billing?auto_top_up=setup'
const SUPPORT_URL = 'https://support.example/billing'
const CREDITS_PER_CENT = 2.11

class FakeTab implements AddCreditsCheckoutTab {
  url: string | undefined
  closed = false
  navigate(url: string) {
    this.url = url
  }
  close() {
    this.closed = true
  }
}

interface HeldQuote {
  readonly amountCents: number
  readonly signal: AbortSignal
  readonly answer: (result: AddCreditsQuoteResult) => void
}

class FakePorts implements AddCreditsPorts {
  quotes: number[] = []
  checkouts: number[] = []
  autoTopUps: (AutoTopUpActivation | undefined)[] = []
  tabs: FakeTab[] = []
  popupsBlocked = false
  quoteFails = false
  quoteHeld = false
  heldQuotes: HeldQuote[] = []
  checkoutAnswer: AddCreditsCheckoutResult | undefined = {
    status: 'ok',
    url: CHECKOUT_URL,
  }
  checkoutHeld: ((answer: AddCreditsCheckoutResult) => void) | undefined
  checkoutSignal: AbortSignal | undefined
  landed: ((activation?: AutoTopUpActivationOutcome) => void) | undefined
  watchStopped = false
  autoTopUpSetupUrl: AddCreditsPorts['autoTopUpSetupUrl']
  activatesAutoTopUp = true
  singleUseCheckout = false

  quoteRejects = false
  checkoutRejects = false
  balanceAfter: TopupBalanceAfter | undefined
  hostedCheckoutRequired: boolean | undefined

  quote = (
    amountCents: number,
    signal: AbortSignal,
  ): Promise<AddCreditsQuoteResult> => {
    this.quotes.push(amountCents)
    if (this.quoteHeld)
      return new Promise((answer) => {
        this.heldQuotes.push({ amountCents, signal, answer })
      })
    if (this.quoteRejects)
      return Promise.reject(new TypeError('Failed to fetch'))
    if (this.quoteFails) return Promise.resolve({ status: 'error' })
    const credits = Math.round(amountCents * CREDITS_PER_CENT)
    return Promise.resolve({
      status: 'ok',
      credits,
      ...(this.balanceAfter === undefined
        ? {}
        : { balanceAfter: this.balanceAfter }),
      ...(this.hostedCheckoutRequired === undefined
        ? {}
        : { hostedCheckoutRequired: this.hostedCheckoutRequired }),
    })
  }

  createCheckout = (
    amountCents: number,
    signal: AbortSignal,
    autoTopUp?: AutoTopUpActivation,
  ) => {
    this.checkoutSignal = signal
    this.checkouts.push(amountCents)
    this.autoTopUps.push(autoTopUp)
    if (this.checkoutRejects)
      return Promise.reject(new TypeError('Failed to fetch'))
    return new Promise<AddCreditsCheckoutResult>((resolve) => {
      this.checkoutHeld = resolve
      if (this.checkoutAnswer) resolve(this.checkoutAnswer)
    })
  }

  reserveTab = () => {
    if (this.popupsBlocked) return null
    const tab = new FakeTab()
    this.tabs.push(tab)
    return tab
  }

  watchPayment = (
    landed: (activation?: AutoTopUpActivationOutcome) => void,
  ) => {
    this.landed = landed
    return () => {
      this.watchStopped = true
    }
  }

  refuse(refusal: AddCreditsRefusal) {
    this.checkoutAnswer = { status: 'error', refusal }
  }
}

type Props = InstanceType<typeof AddCreditsDialog>['$props']

function renderDialog(
  props: Partial<Props> = {},
  balanceAfter?: TopupBalanceAfter,
  hostedCheckoutRequired?: boolean,
) {
  const ports = props.ports instanceof FakePorts ? props.ports : new FakePorts()
  ports.balanceAfter = balanceAfter
  ports.hostedCheckoutRequired = hostedCheckoutRequired
  const user = userEvent.setup()
  const rendered = render(AddCreditsDialog, {
    props: {
      ports,
      canTopUp: true,
      supportUrl: SUPPORT_URL,
      locale: 'en-US',
      ...props,
    },
  })
  return { ports, user, ...rendered }
}

const presets = () => screen.getAllByRole('radio')
const preset = (label: string) => screen.getByRole('radio', { name: label })
const field = () => screen.getByLabelText('Or enter an amount')
const continueButton = () => screen.getByTestId('add-credits-continue')
const summary = () => screen.getByTestId('add-credits-summary')
const notice = () => screen.getByTestId('add-credits-notice')

describe('AddCreditsDialog amount step', () => {
  it.for([
    { maxTopupCents: 2000, opening: '20', summary: '$20.00' },
    { maxTopupCents: 500, opening: '5', summary: '$5.00' },
  ])(
    'uses the served $opening maximum when it arrives after mount',
    async (row) => {
      const { rerender } = renderDialog()
      expect(preset('$50')).toHaveAttribute('aria-checked', 'true')

      await rerender({ maxTopupCents: row.maxTopupCents })

      expect(field()).toHaveValue(row.opening)
      expect(preset('$25')).toBeDisabled()
      expect(preset('$50')).toBeDisabled()
      expect(preset('$100')).toBeDisabled()
      expect(
        await within(summary()).findByText(`${row.summary}, paid at checkout`),
      ).toBeVisible()
      await waitFor(() => expect(continueButton()).toBeEnabled())
    },
  )

  it('returns to the default preset when a later maximum allows it', async () => {
    const { rerender } = renderDialog({ maxTopupCents: 2000 })
    expect(field()).toHaveValue('20')

    await rerender({ maxTopupCents: 5000 })

    expect(field()).toHaveValue('')
    expect(preset('$50')).toHaveAttribute('aria-checked', 'true')
    expect(
      await within(summary()).findByText('$50.00, paid at checkout'),
    ).toBeVisible()
    await waitFor(() => expect(continueButton()).toBeEnabled())
  })

  it.for([
    {
      edit: 'typed',
      choose: (user: ReturnType<typeof userEvent.setup>) =>
        user.type(field(), '17'),
      fieldValue: '17',
      summary: '$17.00',
    },
    {
      edit: 'preset',
      choose: (user: ReturnType<typeof userEvent.setup>) =>
        user.click(preset('$10')),
      fieldValue: '',
      summary: '$10.00',
    },
  ])('keeps the $edit amount when a maximum arrives', async (row) => {
    const { user, rerender } = renderDialog()
    await row.choose(user)

    await rerender({ maxTopupCents: 2000 })

    expect(field()).toHaveValue(row.fieldValue)
    expect(
      await within(summary()).findByText(`${row.summary}, paid at checkout`),
    ).toBeVisible()
    expect(continueButton()).toBeEnabled()
  })

  it.for([
    { maxTopupCents: 2000, opening: '20', summary: '$20.00' },
    { maxTopupCents: 500, opening: '5', summary: '$5.00' },
  ])('opens at the served $opening maximum', async (row) => {
    renderDialog({ maxTopupCents: row.maxTopupCents })

    expect(field()).toHaveValue(row.opening)
    expect(preset('$25')).toBeDisabled()
    expect(preset('$50')).toBeDisabled()
    expect(preset('$100')).toBeDisabled()
    expect(
      await within(summary()).findByText(`${row.summary}, paid at checkout`),
    ).toBeVisible()
    await waitFor(() => expect(continueButton()).toBeEnabled())
  })

  it('opens on $50 with its quoted credits', async () => {
    const { ports } = renderDialog()

    expect(screen.getByRole('heading', { name: 'Add credits' })).toBeVisible()
    expect(presets().map((radio) => radio.textContent.trim())).toEqual([
      '$10',
      '$25',
      '$50',
      '$100',
    ])
    expect(preset('$50')).toHaveAttribute('aria-checked', 'true')
    expect(field()).toHaveValue('')
    expect(await within(summary()).findByText('10,550 credits')).toBeVisible()
    expect(
      within(summary()).getByText('$50.00, paid at checkout'),
    ).toBeVisible()
    expect(continueButton()).toBeEnabled()
    expect(ports.quotes).toEqual([5000])
  })

  it('picking a preset clears the field', async () => {
    const { user } = renderDialog()

    await user.type(field(), '40')
    await user.click(preset('$25'))

    expect(field()).toHaveValue('')
    expect(preset('$25')).toHaveAttribute('aria-checked', 'true')
    expect(
      await within(summary()).findByText('$25.00, paid at checkout'),
    ).toBeVisible()
  })

  it('typing clears the preset, even for an amount a preset matches', async () => {
    const { user } = renderDialog()

    await user.type(field(), '25')

    expect(presets().some((radio) => radio.ariaChecked === 'true')).toBe(false)
    expect(
      await within(summary()).findByText('$25.00, paid at checkout'),
    ).toBeVisible()
  })

  it('an emptied field selects nothing and disables Continue', async () => {
    const { user } = renderDialog()

    await user.type(field(), '40')
    await user.clear(field())

    expect(presets().some((radio) => radio.ariaChecked === 'true')).toBe(false)
    expect(continueButton()).toBeDisabled()
  })

  it.for([
    { input: '3', error: 'Minimum is $5.' },
    {
      input: '2501',
      error: 'The largest top-up is $2,500. Add more with another top-up.',
    },
    { input: '12.50', error: 'Whole dollars only.' },
  ])(
    '"$input" shows "$error" and disables Continue',
    async ({ input, error }) => {
      const { user } = renderDialog()

      await user.type(field(), input)

      expect(screen.getByTestId('add-credits-amount-error')).toHaveTextContent(
        error,
      )
      expect(field()).toHaveAttribute('aria-invalid', 'true')
      expect(field()).toHaveValue(input)
      expect(continueButton()).toBeDisabled()
    },
  )

  it('counts "12." as $12', async () => {
    const { user } = renderDialog()

    await user.type(field(), '12.')

    expect(continueButton()).toBeEnabled()
    expect(
      await within(summary()).findByText('$12.00, paid at checkout'),
    ).toBeVisible()
  })

  it('reads its bounds from the served balance', async () => {
    const { user } = renderDialog({ minTopupCents: 1000, maxTopupCents: 50000 })

    await user.type(field(), '600')

    expect(screen.getByTestId('add-credits-amount-error')).toHaveTextContent(
      'The largest top-up is $500.',
    )
  })

  it('a negative balance prefills the served suggestion', async () => {
    renderDialog({ negativeBalanceCredits: 23000, suggestedTopupCents: 11400 })

    expect(
      screen.getByTestId('add-credits-negative-balance'),
    ).toHaveTextContent(/^Your balance is −23,000 credits\.$/)
    expect(field()).toHaveValue('114')
    expect(presets().some((radio) => radio.ariaChecked === 'true')).toBe(false)
    expect(
      await within(summary()).findByText('$114.00, paid at checkout'),
    ).toBeVisible()
  })

  it.for<{
    name: string
    balanceAfter: TopupBalanceAfter
    afterLine: string
    warns: boolean
  }>([
    {
      name: 'a top-up that clears the balance',
      balanceAfter: { credits: 2_325, runsPaused: false },
      afterLine: 'After this top-up: 2,325 credits.',
      warns: false,
    },
    {
      name: 'a top-up that leaves runs paused',
      balanceAfter: { credits: -840, runsPaused: true },
      afterLine: 'Still negative after this top-up: −840 credits.',
      warns: true,
    },
    {
      name: 'a non-negative balance that still keeps runs paused',
      balanceAfter: { credits: 5, runsPaused: true },
      afterLine: 'After this top-up: 5 credits.',
      warns: true,
    },
  ])(
    'shows the served balance after $name',
    async ({ balanceAfter, afterLine, warns }) => {
      const { ports } = renderDialog(
        { negativeBalanceCredits: 1_895, suggestedTopupCents: 11400 },
        balanceAfter,
      )

      expect(await screen.findByText(afterLine)).toBeVisible()
      expect(ports.quotes).toContain(11400)
      expect(
        screen
          .getByTestId('add-credits-negative-balance')
          .classList.contains('text-warning'),
      ).toBe(warns)
    },
  )

  it('requotes the balance after when the current balance changes', async () => {
    const { ports, rerender } = renderDialog(
      { negativeBalanceCredits: 1_895, suggestedTopupCents: 11400 },
      { credits: 2_325, runsPaused: false },
    )
    expect(
      await screen.findByText('After this top-up: 2,325 credits.'),
    ).toBeVisible()

    ports.balanceAfter = { credits: -840, runsPaused: true }
    await rerender({ negativeBalanceCredits: 5_060 })

    expect(
      await screen.findByText(
        'Still negative after this top-up: −840 credits.',
      ),
    ).toBeVisible()
    expect(
      screen.queryByText('After this top-up: 2,325 credits.'),
    ).not.toBeInTheDocument()
    expect(ports.quotes).toEqual([11400, 11400])
  })

  it('requotes the balance after when the account behind the quote changes', async () => {
    const { ports, rerender } = renderDialog(
      {
        negativeBalanceCredits: 1_895,
        suggestedTopupCents: 11400,
        quoteScope: 'workspace-a',
      },
      { credits: 2_325, runsPaused: false },
    )
    expect(
      await screen.findByText('After this top-up: 2,325 credits.'),
    ).toBeVisible()

    ports.balanceAfter = { credits: -840, runsPaused: true }
    await rerender({ quoteScope: 'workspace-b' })

    expect(
      await screen.findByText(
        'Still negative after this top-up: −840 credits.',
      ),
    ).toBeVisible()
    expect(ports.quotes).toEqual([11400, 11400])
  })

  it('leads the plan callout with the Cloud plan requirement', async () => {
    const { user, emitted } = renderDialog({
      planLine: 'no_plan',
      canChoosePlan: true,
    })

    const callout = screen.getByTestId('add-credits-plan-line')
    expect(callout.textContent).toMatch(
      /^\s*You need a Cloud plan to run workflows on Cloud/,
    )
    expect(callout).toHaveTextContent("Buying credits doesn't start a plan.")

    await user.click(screen.getByRole('button', { name: 'Choose a plan' }))

    expect(emitted('choosePlan')).toHaveLength(1)
  })

  it('offers no Choose a plan without the can_open_plans fact', () => {
    renderDialog({ planLine: 'ended' })

    expect(screen.getByTestId('add-credits-plan-line')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Choose a plan' })).toBeNull()
  })

  it('renders the plan line it is given', () => {
    renderDialog({ planLine: 'ended' })

    expect(screen.getByTestId('add-credits-plan-line')).toHaveTextContent(
      'You need an active Cloud plan to run workflows on Cloud',
    )
    expect(screen.getByTestId('add-credits-plan-line')).toHaveTextContent(
      "Buying credits doesn't restart your plan.",
    )
  })

  it('tells an ended sales-managed workspace to contact sales', () => {
    renderDialog({ planLine: 'ended_sales_managed', canChoosePlan: true })

    expect(screen.getByTestId('add-credits-plan-line')).toHaveTextContent(
      "Buying credits doesn't restart your plan. Contact sales to renew it.",
    )
    expect(screen.queryByRole('button', { name: 'Choose a plan' })).toBeNull()
  })

  it('shows no plan callout without a plan line', () => {
    renderDialog()

    expect(screen.queryByTestId('add-credits-plan-line')).toBeNull()
  })

  it('shows a skeleton while the quote is pending', async () => {
    const { ports, user } = renderDialog()
    ports.quoteHeld = true

    await user.click(preset('$10'))

    expect(screen.getByTestId('add-credits-credits-loading')).toBeVisible()
  })

  it('shows "— credits" when the quote fails and keeps Continue enabled', async () => {
    const { ports, user } = renderDialog()
    ports.quoteFails = true

    await user.click(preset('$10'))

    expect(await within(summary()).findByText('— credits')).toBeVisible()
    expect(continueButton()).toBeEnabled()
  })

  it('shows "— credits" when the quote port rejects', async () => {
    const { ports, user } = renderDialog()
    ports.quoteRejects = true

    await user.click(preset('$10'))

    expect(await within(summary()).findByText('— credits')).toBeVisible()
  })

  it('an earlier payment still processing keeps Continue enabled', async () => {
    renderDialog({ pendingTopup: { kind: 'processing', amountCents: 2500 } })

    expect(notice()).toHaveTextContent('A $25 payment is still processing')
    expect(notice()).toHaveTextContent('No need to pay again.')
    await waitFor(() => expect(continueButton()).toBeEnabled())
  })
})

describe('AddCreditsDialog Continue while a quote is loading', () => {
  const ANSWER = { status: 'ok', credits: 4_220 } as const

  function renderHeld(props: Partial<Props> = {}) {
    const ports = new FakePorts()
    ports.quoteHeld = true
    return { ...renderDialog({ ports, ...props }), ports }
  }

  it('holds Continue until the first quote arrives', async () => {
    const { ports, user } = renderHeld()

    expect(continueButton()).toBeDisabled()
    await user.click(continueButton())
    expect(ports.checkouts).toEqual([])

    ports.heldQuotes[0].answer(ANSWER)
    await waitFor(() => expect(continueButton()).toBeEnabled())
    await user.click(continueButton())

    expect(ports.checkouts).toEqual([5000])
  })

  it.for<{ change: string; props: Partial<Props> }>([
    { change: 'balance', props: { negativeBalanceCredits: 5_060 } },
    { change: 'workspace', props: { quoteScope: 'workspace-b' } },
  ])(
    'holds a focused Continue against Enter and Space while the $change change is quoted again',
    async ({ props }) => {
      const { ports, user, rerender } = renderDialog({
        negativeBalanceCredits: 1_895,
        quoteScope: 'workspace-a',
      })
      await within(summary()).findByText('10,550 credits')
      continueButton().focus()
      ports.quoteHeld = true

      await rerender(props)
      await user.keyboard('{Enter}')
      await user.keyboard(' ')

      expect(continueButton()).toBeDisabled()
      expect(ports.checkouts).toEqual([])

      ports.heldQuotes[0].answer(ANSWER)
      await waitFor(() => expect(continueButton()).toBeEnabled())
      await user.click(continueButton())

      expect(ports.checkouts).toEqual([5000])
    },
  )

  it('keeps a tax-refused quote blocked during edits and accepts the next workspace quote', async () => {
    const { ports, user, rerender } = renderHeld({ quoteScope: 'workspace-a' })
    ports.heldQuotes[0].answer({
      status: 'error',
      refusal: { kind: 'tax_classification_required' },
    })
    await waitFor(() => expect(notice()).toHaveTextContent(/tax category/))

    await user.click(preset('$25'))
    expect(notice()).toHaveTextContent(/tax category/)
    ports.heldQuotes[1].answer({ status: 'error' })
    await vi.advanceTimersByTimeAsync(0)
    expect(continueButton()).toBeDisabled()
    expect(notice()).toHaveTextContent(/tax category/)

    await rerender({ quoteScope: 'workspace-b' })
    expect(screen.queryByTestId('add-credits-notice')).toBeNull()
    expect(continueButton()).toBeDisabled()
    ports.heldQuotes[2].answer({ status: 'ok', credits: 5_275 })
    await waitFor(() => expect(continueButton()).toBeEnabled())
  })

  it('keeps support visible and the summary blank through invalid and empty amounts after refusal', async () => {
    const { ports, user, rerender } = renderHeld({ quoteScope: 'workspace-a' })
    ports.heldQuotes[0].answer({
      status: 'error',
      refusal: { kind: 'tax_classification_required' },
    })
    await waitFor(() => expect(notice()).toHaveTextContent(/tax category/))
    expect(summary()).toHaveTextContent(/^$/)

    await user.type(field(), '4')
    expect(field()).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByTestId('add-credits-amount-error')).toHaveTextContent(
      'Minimum is $5.',
    )
    expect(notice()).toHaveTextContent(/tax category/)
    expect(continueButton()).toBeDisabled()
    expect(summary()).toHaveTextContent(/^$/)

    await user.clear(field())
    expect(within(notice()).getByRole('link')).toHaveAttribute(
      'href',
      SUPPORT_URL,
    )
    expect(continueButton()).toBeDisabled()
    expect(ports.quotes).toEqual([5000])
    expect(summary()).toHaveTextContent(/^$/)

    await rerender({ quoteScope: 'workspace-b' })
    expect(screen.queryByTestId('add-credits-notice')).toBeNull()
    expect(continueButton()).toBeDisabled()

    await user.click(preset('$25'))
    ports.heldQuotes[1].answer({ status: 'ok', credits: 5_275 })
    expect(await within(summary()).findByText('5,275 credits')).toBeVisible()
    expect(
      within(summary()).getByText('$25.00, paid at checkout'),
    ).toBeVisible()
    expect(continueButton()).toBeEnabled()
  })

  it('keeps a pending bank verification ahead of the tax refusal during edits', async () => {
    const { ports, user, rerender } = renderHeld()
    ports.heldQuotes[0].answer({
      status: 'error',
      refusal: { kind: 'tax_classification_required' },
    })
    await waitFor(() => expect(notice()).toHaveTextContent(/tax category/))
    await user.type(field(), '4')

    await rerender({
      pendingTopup: {
        kind: 'needs_verification',
        verifyUrl: 'https://bank.example/3ds',
      },
    })

    expect(notice()).toHaveTextContent('Your payment needs verification')
    expect(screen.getByRole('link', { name: /Verify payment/ })).toBeVisible()
    expect(field()).toBeDisabled()
    expect(screen.queryByTestId('add-credits-continue')).toBeNull()
  })

  it('waits for the edited amount quote and ignores the superseded one', async () => {
    const { ports, user } = renderHeld()
    await user.click(preset('$25'))

    ports.heldQuotes[0].answer({ status: 'ok', credits: 10_550 })
    await vi.advanceTimersByTimeAsync(0)

    expect(continueButton()).toBeDisabled()
    expect(screen.getByTestId('add-credits-credits-loading')).toBeVisible()

    ports.heldQuotes[1].answer({ status: 'ok', credits: 5_275 })
    expect(await within(summary()).findByText('5,275 credits')).toBeVisible()
    await user.click(continueButton())

    expect(ports.checkouts).toEqual([2500])
  })

  it('holds Continue again when the customer returns to an amount whose quote failed', async () => {
    const { ports, user } = renderDialog()
    ports.quoteFails = true
    await user.click(preset('$10'))
    await within(summary()).findByText('— credits')
    ports.quoteHeld = true
    await user.click(preset('$25'))

    await user.click(preset('$10'))

    expect(continueButton()).toBeDisabled()
  })

  it('releases Continue when the quote never answers, and drops its late answer', async () => {
    const { ports, user } = renderHeld()

    await vi.advanceTimersByTimeAsync(10_000)

    expect(within(summary()).getByText('— credits')).toBeVisible()
    expect(continueButton()).toBeEnabled()
    expect(ports.heldQuotes[0].signal.aborted).toBe(true)

    ports.heldQuotes[0].answer(ANSWER)
    await vi.advanceTimersByTimeAsync(0)
    expect(within(summary()).getByText('— credits')).toBeVisible()

    await user.click(continueButton())
    expect(ports.checkouts).toEqual([5000])
  })

  it('lets the customer retry a refused checkout after the quote failed', async () => {
    const { ports, user } = renderHeld()
    ports.heldQuotes[0].answer({ status: 'error' })
    await waitFor(() => expect(continueButton()).toBeEnabled())
    ports.refuse({ kind: 'checkout_failed' })
    await user.click(continueButton())
    expect(notice()).toHaveTextContent("Couldn't open checkout")

    ports.checkoutAnswer = { status: 'ok', url: CHECKOUT_URL }
    await user.click(continueButton())

    expect(ports.checkouts).toEqual([5000, 5000])
    expect(
      screen.getByRole('heading', { name: 'Checkout opened in a new tab' }),
    ).toBeVisible()
  })

  it.for([
    { refresh: 'pending', settle: () => {} },
    {
      refresh: 'failed',
      settle: (ports: FakePorts) =>
        ports.heldQuotes[0].answer({ status: 'error' }),
    },
  ])('reopens checkout during a $refresh refresh', async ({ settle }) => {
    const { ports, user, rerender } = renderDialog({
      negativeBalanceCredits: 1_895,
    })
    await within(summary()).findByText('10,550 credits')
    await user.click(continueButton())
    ports.quoteHeld = true
    await rerender({ negativeBalanceCredits: 5_060 })
    settle(ports)
    await vi.advanceTimersByTimeAsync(0)

    await user.click(screen.getByRole('button', { name: 'Reopen checkout' }))

    expect(ports.quotes).toEqual([5000, 5000])
    expect(ports.checkouts).toEqual([5000, 5000])
  })
})

describe('AddCreditsDialog checkout hand-off', () => {
  it('opens checkout in the reserved tab, then closes once the payment lands', async () => {
    const { ports, user, emitted } = renderDialog()

    await user.click(continueButton())

    expect(ports.checkouts).toEqual([5000])
    expect(ports.tabs[0].url).toBe(CHECKOUT_URL)
    expect(
      screen.getByRole('heading', { name: 'Checkout opened in a new tab' }),
    ).toBeVisible()
    const opened = screen.getByTestId('add-credits-opened-summary')
    expect(within(opened).getByText('10,550')).toBeVisible()
    expect(within(opened).getByText('$50.00')).toBeVisible()
    expect(emitted().close).toBeUndefined()

    ports.landed?.()
    await Promise.resolve()

    expect(emitted().close).toHaveLength(1)
    expect(ports.watchStopped).toBe(true)
  })

  it('says "in your browser" when checkout opens outside the app', async () => {
    const { user } = renderDialog({ opensIn: 'browser' })

    await user.click(continueButton())

    expect(
      screen.getByRole('heading', { name: 'Checkout opened in your browser' }),
    ).toBeVisible()
  })

  it('locks the amount and reads "Opening…" until the session exists', async () => {
    const { ports, user } = renderDialog()
    ports.checkoutAnswer = undefined

    await user.click(continueButton())

    expect(continueButton()).toHaveTextContent('Opening…')
    expect(continueButton()).toBeDisabled()
    expect(field()).toBeDisabled()
    expect(preset('$10')).toBeDisabled()

    ports.checkoutHeld?.({ status: 'ok', url: CHECKOUT_URL })
    expect(
      await screen.findByRole('heading', {
        name: 'Checkout opened in a new tab',
      }),
    ).toBeVisible()
  })

  it("couldn't open checkout keeps the selection and Continue", async () => {
    const { ports, user } = renderDialog()
    ports.refuse({ kind: 'checkout_failed' })

    await user.click(preset('$25'))
    await user.click(continueButton())

    expect(ports.tabs[0].closed).toBe(true)
    expect(notice()).toHaveTextContent("Couldn't open checkout")
    expect(notice()).toHaveTextContent('Nothing was charged. Try again.')
    expect(preset('$25')).toHaveAttribute('aria-checked', 'true')
    expect(continueButton()).toBeEnabled()
  })

  it('a rejected checkout port closes the reserved tab and keeps Continue', async () => {
    const { ports, user } = renderDialog()
    ports.checkoutRejects = true

    await user.click(continueButton())

    expect(ports.tabs[0].closed).toBe(true)
    expect(notice()).toHaveTextContent("Couldn't open checkout")
    expect(continueButton()).toBeEnabled()
  })

  it('reopen creates a fresh checkout', async () => {
    const { ports, user } = renderDialog()

    await user.click(continueButton())
    await user.click(screen.getByTestId('add-credits-reopen'))

    expect(ports.checkouts).toEqual([5000, 5000])
    expect(ports.tabs[1].url).toBe(CHECKOUT_URL)
  })

  it('a rate limit on reopen shows its copy and disables Reopen', async () => {
    const { ports, user } = renderDialog()
    await user.click(continueButton())
    ports.refuse({ kind: 'rate_limited', retryAfterSeconds: 2400 })

    await user.click(screen.getByTestId('add-credits-reopen'))

    expect(notice()).toHaveTextContent("You've hit the top-up limit for now")
    expect(notice()).toHaveTextContent(
      'Try again in 40 minutes, or message support.',
    )
    expect(screen.getByTestId('add-credits-reopen')).toBeDisabled()
  })

  it('blocks the refused amount until a new workspace supplies its own quote', async () => {
    const { ports, user, rerender } = renderDialog({
      quoteScope: 'workspace-a',
    })
    ports.refuse({ kind: 'tax_classification_required' })

    await user.click(continueButton())

    expect(notice()).toHaveTextContent(
      "We can't determine this workspace's tax category",
    )
    expect(continueButton()).toBeDisabled()
    expect(ports.tabs[0].closed).toBe(true)
    await rerender({ quoteScope: 'workspace-b' })
    await waitFor(() => expect(continueButton()).toBeEnabled())
    expect(screen.queryByTestId('add-credits-notice')).not.toBeInTheDocument()
  })

  it('keeps a checkout tax refusal after a same-workspace balance refresh fails', async () => {
    const { ports, user, rerender } = renderDialog({
      quoteScope: 'workspace-a',
    })
    ports.checkoutAnswer = undefined
    await user.click(continueButton())
    ports.quoteFails = true
    await rerender({ negativeBalanceCredits: 250 })
    await waitFor(() => expect(ports.quotes).toHaveLength(2))

    ports.checkoutHeld?.({
      status: 'error',
      refusal: { kind: 'tax_classification_required' },
    })

    await waitFor(() => expect(notice()).toHaveTextContent(/tax category/))
    expect(continueButton()).toBeDisabled()
    await user.click(continueButton())
    expect(ports.checkouts).toHaveLength(1)
  })

  it('cancels a pending reopen on a fresh tax refusal without losing the first payment', async () => {
    const { ports, user, rerender, emitted } = renderDialog()
    await user.click(continueButton())
    ports.checkoutAnswer = undefined
    await user.click(screen.getByTestId('add-credits-reopen'))
    ports.quoteHeld = true
    await rerender({ negativeBalanceCredits: 250 })
    ports.heldQuotes[0].answer({
      status: 'error',
      refusal: { kind: 'tax_classification_required' },
    })
    await waitFor(() => expect(ports.checkoutSignal?.aborted).toBe(true))
    ports.checkoutHeld?.({ status: 'ok', url: CHECKOUT_URL })
    await waitFor(() => expect(ports.tabs[1].closed).toBe(true))
    expect(ports.tabs[1].url).toBeUndefined()
    expect(notice()).toHaveTextContent(/tax category/)
    expect(screen.getByTestId('add-credits-reopen')).toBeDisabled()
    ports.landed?.()
    await waitFor(() => expect(emitted().close).toHaveLength(1))
  })

  it('blocks reissue after a balance quote refuses without dropping a payment already opened', async () => {
    const { ports, user, rerender, emitted } = renderDialog({
      quoteScope: 'workspace-a',
    })
    await user.click(continueButton())
    ports.quoteHeld = true
    await rerender({ negativeBalanceCredits: 250 })
    ports.heldQuotes[0].answer({
      status: 'error',
      refusal: { kind: 'tax_classification_required' },
    })

    await waitFor(() => expect(notice()).toHaveTextContent(/tax category/))
    expect(screen.getByTestId('add-credits-reopen')).toBeDisabled()
    expect(ports.checkouts).toHaveLength(1)
    expect(ports.watchStopped).toBe(false)
    ports.landed?.()
    await waitFor(() => expect(emitted().close).toHaveLength(1))
  })

  it('clears a reopen tax refusal only on a workspace change and still observes the first payment', async () => {
    const { ports, user, rerender, emitted } = renderDialog({
      quoteScope: 'workspace-a',
    })
    await user.click(continueButton())
    ports.refuse({ kind: 'tax_classification_required' })
    await user.click(screen.getByTestId('add-credits-reopen'))

    await rerender({ negativeBalanceCredits: 250 })
    expect(notice()).toHaveTextContent(
      "We can't determine this workspace's tax category",
    )
    expect(screen.getByTestId('add-credits-reopen')).toBeDisabled()

    await rerender({ quoteScope: 'workspace-b' })
    expect(screen.queryByTestId('add-credits-notice')).not.toBeInTheDocument()
    expect(screen.getByTestId('add-credits-reopen')).toBeEnabled()
    expect(ports.watchStopped).toBe(false)
    ports.landed?.()
    await waitFor(() => expect(emitted().close).toHaveLength(1))
  })

  it('drops a late reopen tax refusal but honors one requested in the new workspace', async () => {
    const { ports, user, rerender, emitted } = renderDialog({
      quoteScope: 'workspace-a',
    })
    await user.click(continueButton())
    ports.checkoutAnswer = undefined
    await user.click(screen.getByTestId('add-credits-reopen'))

    await rerender({ quoteScope: 'workspace-b' })
    expect(ports.checkoutSignal?.aborted).toBe(true)
    expect(ports.tabs[1].closed).toBe(true)
    expect(ports.tabs[0].closed).toBe(false)
    expect(screen.getByTestId('add-credits-reopen')).toBeEnabled()
    ports.checkoutHeld?.({
      status: 'error',
      refusal: { kind: 'tax_classification_required' },
    })
    expect(await screen.findByTestId('add-credits-reopen')).toBeEnabled()
    expect(screen.queryByTestId('add-credits-notice')).not.toBeInTheDocument()
    expect(ports.tabs[1].closed).toBe(true)

    ports.refuse({ kind: 'tax_classification_required' })
    await user.click(screen.getByTestId('add-credits-reopen'))
    expect(screen.getByTestId('add-credits-reopen')).toBeDisabled()
    expect(notice()).toHaveTextContent(
      "We can't determine this workspace's tax category",
    )
    ports.landed?.()
    await waitFor(() => expect(emitted().close).toHaveLength(1))
  })

  it('keeps an issued link while a refused refresh blocks creating another checkout', async () => {
    const { ports, user, rerender } = renderDialog()
    ports.popupsBlocked = true
    await user.click(continueButton())
    ports.quoteHeld = true
    await rerender({ negativeBalanceCredits: 250 })
    ports.heldQuotes[0].answer({
      status: 'error',
      refusal: { kind: 'tax_classification_required' },
    })
    await vi.advanceTimersByTimeAsync(0)

    const link = screen.getByTestId('add-credits-open-checkout')
    expect(link).toHaveAttribute('href', CHECKOUT_URL)
    link.addEventListener('click', (event) => event.preventDefault())
    await user.click(link)

    expect(notice()).toHaveTextContent(/tax category/)
    expect(screen.getByTestId('add-credits-reopen')).toBeDisabled()
    expect(ports.checkouts).toHaveLength(1)
  })

  it('offers a plain link to the session when the pop-up is blocked', async () => {
    const { ports, user } = renderDialog()
    ports.popupsBlocked = true

    await user.click(continueButton())

    expect(
      screen.getByRole('heading', { name: "Checkout didn't open" }),
    ).toBeVisible()
    const link = screen.getByTestId('add-credits-open-checkout')
    expect(link).toHaveAttribute('href', CHECKOUT_URL)
    expect(link).toHaveAttribute('target', '_blank')

    link.addEventListener('click', (event) => event.preventDefault())
    await user.click(link)

    expect(
      screen.getByRole('heading', { name: 'Checkout opened in a new tab' }),
    ).toBeVisible()
  })
})

function renderTaxDialog(
  hostedCheckoutRequired: boolean | undefined,
  props: Partial<Props> = {},
) {
  return renderDialog(props, undefined, hostedCheckoutRequired)
}

const TAX_NOTE =
  'Tax depends on your billing address. Stripe shows the exact amount before you pay.'

const openedSummary = () => screen.getByTestId('add-credits-opened-summary')

function openedRow(label: string) {
  return within(openedSummary()).getByText(label).closest('div')
}

function expectTaxRows(amount: string) {
  const opened = openedSummary()
  expect(openedRow('Top-up credits')).toHaveTextContent(
    `Top-up credits${amount}`,
  )
  expect(openedRow('Subtotal')).toHaveTextContent(`Subtotal${amount}`)
  expect(openedRow('Estimated tax')).toHaveTextContent(
    'Estimated taxShown on Stripe',
  )
  expect(openedRow('Total due')).toHaveTextContent(`Total due${amount} + tax`)
  expect(within(opened).queryByText('Credits')).not.toBeInTheDocument()
  expect(within(opened).queryByText('Amount')).not.toBeInTheDocument()
  expect(screen.getByTestId('add-credits-opened-tax-note')).toHaveTextContent(
    TAX_NOTE,
  )
  expect(screen.queryByRole('button', { name: /tax/i })).not.toBeInTheDocument()
}

describe('AddCreditsDialog when tax is added at checkout', () => {
  it.for([
    { served: true, footer: '$50.00 plus tax at checkout', taxRows: true },
    { served: false, footer: '$50.00, paid at checkout', taxRows: false },
    { served: undefined, footer: '$50.00, paid at checkout', taxRows: false },
  ])(
    'a served hosted checkout fact of $served reads "$footer"',
    async ({ served, footer, taxRows }) => {
      const { user } = renderTaxDialog(served)

      expect(await within(summary()).findByText('10,550 credits')).toBeVisible()
      expect(within(summary()).getByText(footer)).toBeVisible()

      await user.click(continueButton())

      if (taxRows) {
        expectTaxRows('$50.00')
        expect(
          within(openedSummary()).queryByText('10,550'),
        ).not.toBeInTheDocument()
        return
      }
      expect(within(openedSummary()).getByText('10,550')).toBeVisible()
      expect(within(openedSummary()).getByText('Amount')).toBeVisible()
      expect(within(openedSummary()).getByText('$50.00')).toBeVisible()
      expect(
        within(openedSummary()).queryByText('Subtotal'),
      ).not.toBeInTheDocument()
      expect(screen.queryByText(TAX_NOTE)).not.toBeInTheDocument()
    },
  )

  it('describes a custom amount with its own quoted credits', async () => {
    const { user } = renderTaxDialog(true)

    await user.clear(field())
    await user.type(field(), '20')

    expect(
      await within(summary()).findByText('$20.00 plus tax at checkout'),
    ).toBeVisible()
    expect(within(summary()).getByText('4,220 credits')).toBeVisible()

    await user.click(continueButton())

    expectTaxRows('$20.00')
  })

  it('drops the tax line once the quote for another workspace says no tax', async () => {
    const { ports, rerender } = renderTaxDialog(true, {
      quoteScope: 'workspace-a',
    })
    expect(
      await within(summary()).findByText('$50.00 plus tax at checkout'),
    ).toBeVisible()

    ports.quoteHeld = true
    await rerender({ quoteScope: 'workspace-b' })

    expect(screen.getByTestId('add-credits-credits-loading')).toBeVisible()
    expect(
      within(summary()).queryByText('$50.00 plus tax at checkout'),
    ).not.toBeInTheDocument()
  })

  it('keeps the accepted quote for the opened checkout after the workspace changes', async () => {
    const { ports, user, rerender } = renderTaxDialog(true, {
      quoteScope: 'workspace-a',
    })
    await within(summary()).findByText('$50.00 plus tax at checkout')
    await user.click(continueButton())

    ports.hostedCheckoutRequired = false
    await rerender({ quoteScope: 'workspace-b' })

    expect(ports.quotes).toEqual([5000, 5000])
    expectTaxRows('$50.00')
  })

  it('keeps another workspace quote out of a checkout continued after its own quote failed', async () => {
    const { ports, user, rerender } = renderTaxDialog(true, {
      quoteScope: 'workspace-a',
    })
    await within(summary()).findByText('$50.00 plus tax at checkout')
    ports.quoteFails = true
    await user.click(preset('$10'))
    await within(summary()).findByText('— credits')
    await user.click(continueButton())

    ports.quoteFails = false
    await rerender({ quoteScope: 'workspace-b' })

    await waitFor(() => expect(ports.quotes).toEqual([5000, 1000, 1000]))
    await new Promise((settled) => setTimeout(settled))
    expect(within(openedSummary()).getByText('Amount')).toBeVisible()
    expect(
      within(openedSummary()).queryByText('Subtotal'),
    ).not.toBeInTheDocument()
    expect(screen.queryByText(TAX_NOTE)).not.toBeInTheDocument()
  })

  it('shows the tax rows after following the blocked pop-up link', async () => {
    const { ports, user, emitted } = renderTaxDialog(true)
    await within(summary()).findByText('$50.00 plus tax at checkout')
    ports.popupsBlocked = true

    await user.click(continueButton())
    const link = screen.getByTestId('add-credits-open-checkout')
    link.addEventListener('click', (event) => event.preventDefault())
    await user.click(link)

    expectTaxRows('$50.00')
    expect(emitted().close).toBeUndefined()
  })

  it('reopening keeps the tax rows and never reports the payment', async () => {
    const { ports, user, emitted } = renderTaxDialog(true)
    await within(summary()).findByText('$50.00 plus tax at checkout')
    await user.click(continueButton())

    await user.click(screen.getByTestId('add-credits-reopen'))

    expect(ports.checkouts).toEqual([5000, 5000])
    expectTaxRows('$50.00')
    expect(emitted().close).toBeUndefined()
  })
})

describe('AddCreditsDialog with a single-use checkout', () => {
  it('never offers the checkout as a link when the pop-up is blocked, and opens a fresh one from the blocked step', async () => {
    const { ports, user } = renderDialog()
    ports.singleUseCheckout = true
    ports.popupsBlocked = true

    await user.click(continueButton())

    expect(
      screen.getByRole('heading', { name: "Checkout didn't open" }),
    ).toBeVisible()
    expect(ports.checkouts).toEqual([])
    const open = screen.getByTestId('add-credits-open-checkout')
    expect(open).not.toHaveAttribute('href')

    ports.popupsBlocked = false
    await user.click(open)

    expect(ports.checkouts).toEqual([5000])
    expect(ports.tabs[0].url).toBe(CHECKOUT_URL)
    expect(
      await screen.findByRole('heading', {
        name: 'Checkout opened in a new tab',
      }),
    ).toBeVisible()
  })

  async function refuseBlockedRefresh({
    ports,
    user,
    rerender,
  }: ReturnType<typeof renderDialog>) {
    const open = screen.getByTestId('add-credits-open-checkout')
    expect(open).toBeEnabled()
    ports.quoteHeld = true
    await rerender({ negativeBalanceCredits: 250 })
    ports.heldQuotes[0].answer({
      status: 'error',
      refusal: { kind: 'tax_classification_required' },
    })

    await waitFor(() => expect(notice()).toHaveTextContent(/tax category/))
    expect(within(notice()).getByRole('link')).toHaveAttribute(
      'href',
      SUPPORT_URL,
    )
    expect(open).toBeDisabled()
    expect(screen.queryByText(/open checkout to finish paying/i)).toBeNull()
    await user.click(open)
  }

  it('shows support after a tax refusal on a blocked popup until the workspace changes', async () => {
    const dialog = renderDialog({ quoteScope: 'workspace-a' })
    dialog.ports.singleUseCheckout = true
    dialog.ports.popupsBlocked = true
    await dialog.user.click(continueButton())

    await refuseBlockedRefresh(dialog)

    expect(dialog.ports.checkouts).toHaveLength(0)
    dialog.ports.quoteHeld = false
    await dialog.rerender({ quoteScope: 'workspace-b' })
    expect(screen.queryByTestId('add-credits-notice')).toBeNull()
    expect(screen.queryByTestId('add-credits-open-checkout')).toBeNull()
    await dialog.user.click(preset('$25'))
    await waitFor(() => expect(continueButton()).toBeEnabled())
  })

  it('shows support for a tax-refused blocked reopen while observing the first payment', async () => {
    const dialog = renderDialog()
    const { ports, user, emitted } = dialog
    ports.singleUseCheckout = true
    await user.click(continueButton())
    ports.popupsBlocked = true
    await user.click(screen.getByTestId('add-credits-reopen'))

    await refuseBlockedRefresh(dialog)

    expect(ports.checkouts).toHaveLength(1)
    expect(ports.watchStopped).toBe(false)
    ports.landed?.()
    await waitFor(() => expect(emitted().close).toHaveLength(1))
  })

  it('disables the blocked step Open checkout while top-up is not allowed', async () => {
    const { ports, user, rerender } = renderDialog()
    ports.singleUseCheckout = true
    ports.popupsBlocked = true
    await user.click(continueButton())

    await rerender({ canTopUp: false })

    expect(screen.getByTestId('add-credits-open-checkout')).toBeDisabled()
  })

  it('shows the server message when the checkout is refused', async () => {
    const { ports, user } = renderDialog()
    ports.singleUseCheckout = true
    ports.refuse({
      kind: 'checkout_failed',
      serverMessage: 'Only the workspace owner can add credits.',
    })

    await user.click(continueButton())

    expect(notice()).toHaveTextContent("Couldn't open checkout")
    expect(notice()).toHaveTextContent(
      'Only the workspace owner can add credits.',
    )
  })
})

describe('AddCreditsDialog refusals', () => {
  it('moves focus to the refusal of a checkout the customer asked for', async () => {
    const { ports, user } = renderDialog()
    ports.refuse({ kind: 'checkout_failed' })

    await user.click(continueButton())

    expect(await screen.findByRole('alert')).toHaveFocus()
  })

  it('moves focus to a refusal that replaces the notice of an earlier top-up', async () => {
    const { ports, user } = renderDialog({
      pendingTopup: { kind: 'processing' },
    })
    ports.refuse({ kind: 'checkout_failed' })
    expect(screen.getByRole('status')).toBeVisible()

    await user.click(continueButton())

    expect(await screen.findByRole('alert')).toHaveFocus()
  })

  it('keeps focus in the amount field when a refusal arrives while typing', async () => {
    const { rerender, user } = renderDialog()
    const amount = screen.getByTestId('add-credits-amount-input')
    await user.type(amount, '30')

    await rerender({ canTopUp: false })

    expect(await screen.findByRole('alert')).toBeVisible()
    expect(amount).toHaveFocus()
  })

  it('scrolls to a refusal that arrived while typing once the field blurs', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
    const { rerender, user } = renderDialog()
    await user.type(field(), '30')
    await rerender({ canTopUp: false })
    expect(scroll).not.toHaveBeenCalled()

    await user.tab()

    expect(scroll.mock.contexts).toEqual([screen.getByRole('alert')])
    expect(screen.getByRole('alert')).not.toHaveFocus()
  })

  it('never scrolls to a refusal that is gone before the field blurs', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
    const { rerender, user } = renderDialog()
    await user.type(field(), '30')
    await rerender({ canTopUp: false })
    await rerender({ canTopUp: true })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await user.tab()

    expect(scroll).not.toHaveBeenCalled()
  })

  it('shows the above-limit notice without a numeric limit', async () => {
    const { ports, user } = renderDialog()
    ports.refuse({ kind: 'amount_above_max' })

    await user.click(continueButton())

    expect(
      within(notice()).getByText(
        "This amount is above your workspace's top-up limit.",
      ),
    ).toBeVisible()
    expect(
      within(notice()).getByText(
        'Nothing has been charged. Choose a smaller amount, or contact support to raise your limit.',
      ),
    ).toBeVisible()
    expect(notice()).not.toHaveTextContent('$')
    expect(ports.tabs[0].closed).toBe(true)
  })

  it.for<{ refusal: AddCreditsRefusal; wait: string }>([
    {
      refusal: { kind: 'rate_limited', retryAfterSeconds: 2400 },
      wait: 'Try again in 40 minutes, or message support.',
    },
    {
      refusal: { kind: 'rate_limited', retryAfterSeconds: 3600 },
      wait: 'Try again in an hour, or message support.',
    },
    {
      refusal: { kind: 'rate_limited' },
      wait: 'Try again later, or message support.',
    },
  ])('rate limited, shows "$wait"', async ({ refusal, wait }) => {
    const { ports, user } = renderDialog()
    ports.refuse(refusal)

    await user.click(continueButton())

    expect(notice()).toHaveTextContent("You've hit the top-up limit for now")
    expect(notice()).toHaveTextContent(wait)
    expect(
      within(notice()).getByRole('link', { name: 'message support' }),
    ).toHaveAttribute('href', SUPPORT_URL)
    expect(continueButton()).toBeDisabled()
  })

  it('purchases stopped after Continue', async () => {
    const { ports, user } = renderDialog()
    ports.refuse({ kind: 'purchases_paused' })

    await user.click(continueButton())

    expect(notice()).toHaveTextContent(
      "Buying credits isn't available right now",
    )
    expect(notice()).toHaveTextContent('Try again later, or message support.')
    expect(continueButton()).toBeDisabled()
  })

  it.for([
    {
      denial: 'topup_purchases_paused',
      title: "Buying credits isn't available right now",
    },
    { denial: undefined, title: "You can't add credits right now" },
  ] as const)(
    'can_top_up going false while open ($denial)',
    async ({ denial, title }) => {
      const { rerender } = renderDialog()

      await rerender({ canTopUp: false, topUpDenial: denial })

      expect(notice()).toHaveTextContent(title)
      expect(continueButton()).toBeDisabled()
    },
  )
})

describe('AddCreditsDialog pending bank check', () => {
  it('needs verification offers only Verify payment', async () => {
    const { ports } = renderDialog({
      pendingTopup: {
        kind: 'needs_verification',
        amountCents: 2500,
        verifyUrl: 'https://bank.example/3ds',
      },
    })

    expect(notice()).toHaveTextContent('Your $25 payment needs verification')
    expect(
      screen.getByRole('link', { name: /Verify payment/ }),
    ).toHaveAttribute('href', 'https://bank.example/3ds')
    expect(screen.queryByTestId('add-credits-continue')).toBeNull()
    expect(field()).toBeDisabled()
    expect(within(summary()).getByText('$25.00, unverified')).toBeVisible()
    expect(await within(summary()).findByText('5,275 credits')).toBeVisible()
    expect(ports.quotes).toEqual([2500])
  })

  it('needs verification without a served amount shows no amount', () => {
    renderDialog({
      pendingTopup: {
        kind: 'needs_verification',
        verifyUrl: 'https://bank.example/3ds',
      },
    })

    expect(notice()).toHaveTextContent('Your payment needs verification')
    expect(summary()).not.toHaveTextContent('$0.00')
    expect(summary()).not.toHaveTextContent('0 credits')
  })

  it("wasn't verified offers only Contact support and never says nothing was charged", () => {
    renderDialog({ pendingTopup: { kind: 'not_verified', amountCents: 2500 } })

    expect(notice()).toHaveTextContent("Your $25 payment wasn't verified")
    expect(
      screen.getByRole('link', { name: 'Contact support' }),
    ).toHaveAttribute('href', SUPPORT_URL)
    expect(within(summary()).getByText('$25.00 top-up')).toBeVisible()
    expect(within(summary()).getByText('Not verified')).toBeVisible()
    expect(screen.queryByText(/nothing was charged/i)).toBeNull()
  })
})

describe('AddCreditsDialog auto top-up suggestion', () => {
  const OFFER =
    'Buy credits automatically when you run low, so workflows and API calls keep running.'

  async function landPayment(
    autoTopUpSetupUrl: AddCreditsPorts['autoTopUpSetupUrl'],
  ) {
    const rendered = renderDialog()
    rendered.ports.autoTopUpSetupUrl = autoTopUpSetupUrl
    await rendered.user.click(continueButton())
    rendered.ports.landed?.()
    return rendered
  }

  it('suggests auto top-up instead of closing when the payment lands and it is offered', async () => {
    const { emitted } = await landPayment(() =>
      Promise.resolve(AUTO_TOP_UP_SETUP_URL),
    )

    expect(await screen.findByText(OFFER)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Not now' })).toBeVisible()
    expect(emitted().close).toBeUndefined()
  })

  it('Set up opens Platform billing in a new tab and closes the dialog', async () => {
    const { user, emitted } = await landPayment(() =>
      Promise.resolve(AUTO_TOP_UP_SETUP_URL),
    )

    const setUp = await screen.findByRole('link', { name: 'Set up' })
    expect(setUp).toHaveAttribute('href', AUTO_TOP_UP_SETUP_URL)
    expect(setUp).toHaveAttribute('target', '_blank')
    setUp.addEventListener('click', (event) => event.preventDefault())
    await user.click(setUp)

    expect(emitted().setUpAutoTopUp).toHaveLength(1)
    expect(emitted().close).toHaveLength(1)
  })

  it.for([
    { name: 'Not now', button: 'Not now', declined: true },
    { name: 'the X', button: 'Close', declined: false },
  ])('$name closes the suggestion', async ({ button, declined }) => {
    const { user, emitted } = await landPayment(() =>
      Promise.resolve(AUTO_TOP_UP_SETUP_URL),
    )
    await screen.findByText(OFFER)

    await user.click(screen.getByRole('button', { name: button }))

    expect(emitted().close).toHaveLength(1)
    expect(emitted().setUpAutoTopUp).toBeUndefined()
    expect('declineAutoTopUp' in emitted()).toBe(declined)
  })

  it.for([
    { name: 'not offered', answer: () => Promise.resolve(null) },
    {
      name: 'the read fails',
      answer: () => Promise.reject(new TypeError('Failed to fetch')),
    },
  ])('closes once the payment lands when $name', async ({ answer }) => {
    const { emitted } = await landPayment(answer)

    await vi.waitFor(() => expect(emitted().close).toHaveLength(1))
    expect(screen.queryByText(OFFER)).not.toBeInTheDocument()
  })

  it('withdraws a shown suggestion and closes once its setup link is hidden', async () => {
    const { emitted, rerender } = await landPayment(() =>
      Promise.resolve(AUTO_TOP_UP_SETUP_URL),
    )
    await screen.findByText(OFFER)

    await rerender({ autoTopUpSetupHidden: true })

    expect(screen.queryByRole('link', { name: 'Set up' })).toBeNull()
    expect(emitted().close).toHaveLength(1)
    expect(emitted().declineAutoTopUp).toBeUndefined()
  })
})

describe('AddCreditsDialog auto top-up with the purchase', () => {
  const BILLING_URL = 'https://platform.comfy.org/profile/billing'
  const RULES = {
    minReloadCredits: 1055,
    maxReloadCredits: 12_660_000,
    maxMonthlyBudgetCents: 6_000_000,
  }
  const CHECKBOX: AddCreditsAutoTopUpOffer = {
    kind: 'checkbox',
    rules: RULES,
    defaultCard: null,
  }
  const checkbox = () =>
    screen.getByRole('checkbox', { name: /Turn on auto top-up/ })
  const threshold = () => screen.getByLabelText('When credits drop below')
  const target = () => screen.getByLabelText('Top up to')

  function renderOffered(
    autoTopUp: AddCreditsAutoTopUpOffer = CHECKBOX,
    props: Partial<Props> = {},
  ) {
    return renderDialog({ autoTopUp, billingUrl: BILLING_URL, ...props })
  }

  it('shows the checkbox unchecked with its pitch when the host turns auto top-up on with the purchase', () => {
    renderOffered()

    expect(checkbox()).toHaveAttribute('aria-checked', 'false')
    expect(
      screen.getByText(
        'Buy credits automatically when you run low, so workflows keep running.',
      ),
    ).toBeVisible()
    expect(screen.queryByLabelText('Top up to')).toBeNull()
  })

  it.for<{ name: string; props: Partial<Props> }>([
    { name: 'no served offer', props: { billingUrl: BILLING_URL } },
    {
      name: 'a hidden offer',
      props: { autoTopUp: { kind: 'hidden' }, billingUrl: BILLING_URL },
    },
    { name: 'no Billing link', props: { autoTopUp: CHECKBOX } },
    {
      name: 'a host that cannot turn auto top-up on with the purchase',
      props: {
        autoTopUp: CHECKBOX,
        billingUrl: BILLING_URL,
        ports: Object.assign(new FakePorts(), { activatesAutoTopUp: false }),
      },
    },
  ])('shows no checkbox for $name', ({ props }) => {
    renderDialog(props)

    expect(screen.queryByTestId('add-credits-auto-top-up')).toBeNull()
  })

  it('keeps the after-payment suggestion for a host that cannot turn auto top-up on with the purchase', async () => {
    const ports = Object.assign(new FakePorts(), {
      activatesAutoTopUp: false,
      autoTopUpSetupUrl: () => Promise.resolve(AUTO_TOP_UP_SETUP_URL),
    })
    const { user, emitted } = renderOffered(CHECKBOX, { ports })
    await user.click(continueButton())

    ports.landed?.()

    expect(
      await screen.findByText(
        'Buy credits automatically when you run low, so workflows and API calls keep running.',
      ),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'Set up' })).toHaveAttribute(
      'href',
      AUTO_TOP_UP_SETUP_URL,
    )
    expect(emitted().close).toBeUndefined()
  })

  it('checking prefills the starting threshold and the credits picked on top', async () => {
    const { user } = renderOffered()

    await user.click(checkbox())

    expect(threshold()).toHaveValue('1000')
    expect(
      screen.getByText('Counts plan credits and credits you’ve bought.'),
    ).toBeVisible()
    expect(target()).toHaveValue('11550')
    expect(
      screen.getByText('11,550 credits. Each top-up is at least $50.00.'),
    ).toBeVisible()
    expect(
      screen.getByText(
        'Up to $60,000 a month, the maximum. Turn on to set a lower limit.',
      ),
    ).toBeVisible()
  })

  it('the target follows the amount picked until it is edited', async () => {
    const { user } = renderOffered()
    await user.click(checkbox())

    await user.click(preset('$25'))
    expect(target()).toHaveValue('6275')

    await user.clear(target())
    await user.type(target(), '9000')
    await user.click(preset('$100'))
    expect(target()).toHaveValue('9000')
  })

  it.for([
    {
      name: 'a target under the minimum top-up',
      input: '2000',
      message: 'Must be at least 2,055 credits, about $5 above your threshold.',
    },
    {
      name: 'a fractional target',
      input: '2100.5',
      message: 'Enter a whole number of credits.',
    },
  ])(
    'shows the Billing dialog copy for $name and holds Continue',
    async ({ input, message }) => {
      const { user } = renderOffered()
      await user.click(checkbox())

      await user.clear(target())
      await user.type(target(), input)

      expect(screen.getByText(message)).toBeVisible()
      expect(continueButton()).toBeDisabled()
    },
  )

  it('turning the limit on prefills $10,000 and checks it against the ceiling', async () => {
    const { user } = renderOffered()
    await user.click(checkbox())

    await user.click(screen.getByRole('switch'))
    const limit = screen.getByLabelText('Monthly limit', { selector: 'input' })
    expect(limit).toHaveValue('10000')
    expect(
      screen.getByTestId('add-credits-auto-top-up-consent'),
    ).toHaveTextContent('up to $10,000 a month')

    await user.clear(limit)
    await user.type(limit, '60001')
    expect(screen.getByText('Enter a valid value.')).toBeVisible()
    expect(continueButton()).toBeDisabled()
  })

  it.for([
    {
      name: 'no default card',
      defaultCard: null,
      consent:
        'Top-ups are charged to the card you pay with at checkout, up to $60,000 a month. Turn this off anytime in Billing.',
    },
    {
      name: 'a default card',
      defaultCard: { brand: 'Visa', last4: '4242' },
      consent:
        'Top-ups are charged to your default card, Visa ···· 4242, up to $60,000 a month. Turn this off anytime in Billing.',
    },
  ])(
    'the consent names the card for $name',
    async ({ defaultCard, consent }) => {
      const { user } = renderOffered({ ...CHECKBOX, defaultCard })
      await user.click(checkbox())

      const line = screen.getByTestId('add-credits-auto-top-up-consent')
      expect(line).toHaveTextContent(consent)
      expect(
        within(line).getByRole('link', { name: 'Billing' }),
      ).toHaveAttribute('href', BILLING_URL)
    },
  )

  it.for([
    { name: 'says', limitIncludesTax: true, shown: 1 },
    { name: 'does not say', limitIncludesTax: false, shown: 0 },
  ])(
    '$name the monthly limit includes tax as the offer serves it',
    async ({ limitIncludesTax, shown }) => {
      const { user } = renderOffered({ ...CHECKBOX, limitIncludesTax })
      await user.click(checkbox())

      expect(
        screen.queryAllByText(
          'Your monthly limit includes tax. You get credits for the price before tax.',
        ),
      ).toHaveLength(shown)
    },
  )

  it('sends the settings shown with the purchase', async () => {
    const { user, ports } = renderOffered()
    await user.click(checkbox())
    await user.click(screen.getByRole('switch'))
    await user.clear(threshold())
    await user.type(threshold(), '2000')
    await user.clear(target())
    await user.type(target(), '17000')
    const limit = screen.getByLabelText('Monthly limit', { selector: 'input' })
    await user.clear(limit)
    await user.type(limit, '250')

    await user.click(continueButton())

    expect(ports.autoTopUps).toEqual([
      {
        threshold_credits: 2000,
        target_credits: 17000,
        monthly_budget_cents: 25000,
      },
    ])
  })

  it.for([
    { change: 'workspace', next: '1:workspace-b' },
    { change: 'generation', next: '2:workspace-a' },
  ])(
    'drops unsubmitted enrollment after a refused quote and a $change change',
    async ({ next }) => {
      const ports = new FakePorts()
      ports.singleUseCheckout = true
      ports.quoteHeld = true
      const { user, rerender } = renderOffered(CHECKBOX, {
        ports,
        quoteScope: '1:workspace-a',
      })
      await user.click(checkbox())
      await user.click(screen.getByRole('switch'))
      ports.heldQuotes[0].answer({
        status: 'error',
        refusal: { kind: 'tax_classification_required' },
      })
      await waitFor(() => expect(notice()).toHaveTextContent(/tax category/))
      expect(continueButton()).toBeDisabled()

      await rerender({ quoteScope: next })
      expect(continueButton()).toBeDisabled()
      expect(checkbox()).toHaveAttribute('aria-checked', 'false')
      expect(ports.checkouts).toEqual([])
      ports.heldQuotes[1].answer({ status: 'ok', credits: 10_550 })
      await waitFor(() => expect(continueButton()).toBeEnabled())
      ports.quoteHeld = false
      await rerender({ maxTopupCents: 2000 })
      expect(await within(summary()).findByText('4,220 credits')).toBeVisible()
      await user.click(continueButton())

      expect(ports.checkouts).toEqual([2000])
      expect(ports.autoTopUps).toEqual([undefined])
    },
  )

  it('keeps an edited amount but requires fresh enrollment when switching back', async () => {
    const { user, ports, rerender } = renderOffered(CHECKBOX, {
      quoteScope: '1:workspace-b',
    })
    ports.singleUseCheckout = true
    await user.click(preset('$25'))
    await user.click(checkbox())
    await user.clear(target())
    await user.type(target(), '9000')
    await user.click(screen.getByRole('switch'))

    ports.quoteHeld = true
    await rerender({ quoteScope: '1:workspace-a', suggestedTopupCents: 10000 })
    expect(checkbox()).toHaveAttribute('aria-checked', 'false')
    expect(continueButton()).toBeDisabled()
    expect(ports.heldQuotes[0].amountCents).toBe(2500)
    ports.heldQuotes[0].answer({ status: 'ok', credits: 5_275 })
    await user.click(checkbox())
    expect(target()).toHaveValue('6275')
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
    await user.click(continueButton())

    expect(ports.checkouts).toEqual([2500])
    expect(ports.autoTopUps).toEqual([
      {
        threshold_credits: 1000,
        target_credits: 6275,
        monthly_budget_cents: null,
      },
    ])
  })

  it('keeps watching a submitted enrollment across a scope change without a second offer', async () => {
    const { user, ports, rerender, emitted } = renderOffered(CHECKBOX, {
      quoteScope: '1:workspace-a',
    })
    ports.autoTopUpSetupUrl = () => Promise.resolve(AUTO_TOP_UP_SETUP_URL)
    await user.click(checkbox())
    await user.click(continueButton())

    await rerender({ quoteScope: '2:workspace-a' })
    expect(ports.watchStopped).toBe(false)
    ports.landed?.()

    await waitFor(() => expect(emitted().close).toHaveLength(1))
    expect(ports.checkouts).toEqual([5000])
  })

  it('reopening checkout sends the settings the buyer accepted', async () => {
    const { user, ports } = renderOffered()
    await user.click(checkbox())
    await user.click(continueButton())

    await user.click(screen.getByTestId('add-credits-reopen'))

    const accepted = {
      threshold_credits: 1000,
      target_credits: 11550,
      monthly_budget_cents: null,
    }
    expect(ports.autoTopUps).toEqual([accepted, accepted])
  })

  it.for([
    { name: 'success', late: { status: 'ok', url: CHECKOUT_URL } },
    {
      name: 'tax refusal',
      late: {
        status: 'error',
        refusal: { kind: 'tax_classification_required' },
      },
    },
  ] satisfies { name: string; late: AddCreditsCheckoutResult }[])(
    'cancels the first opening and ignores its late $name during another workspace’s checkout',
    async ({ late }) => {
      const { user, ports, rerender } = renderOffered(CHECKBOX, {
        quoteScope: 'workspace-a',
      })
      ports.checkoutAnswer = undefined
      await user.click(checkbox())
      await user.click(continueButton())
      const first = ports.checkoutHeld
      assert.exists(first)

      await rerender({ quoteScope: 'workspace-b' })
      expect(ports.checkoutSignal?.aborted).toBe(true)
      expect(ports.tabs[0].closed).toBe(true)
      expect(checkbox()).toHaveAttribute('aria-checked', 'false')
      expect(continueButton()).toBeDisabled()
      await user.click(preset('$25'))
      await user.click(continueButton())
      const current = ports.checkoutHeld
      assert.exists(current)
      first(late)
      current({ status: 'ok', url: 'https://checkout.test/new' })

      const opened = await screen.findByTestId('add-credits-opened-summary')
      expect(opened).toHaveTextContent('$25.00')
      expect(ports.autoTopUps).toEqual([
        {
          threshold_credits: 1000,
          target_credits: 11550,
          monthly_budget_cents: null,
        },
        undefined,
      ])
      expect(ports.tabs[0].url).toBeUndefined()
      expect(ports.tabs[1].url).toBe('https://checkout.test/new')
      expect(ports.tabs[1].closed).toBe(false)
    },
  )

  it('requires a fresh amount and consent when the workspace changes after a blocked handoff', async () => {
    const { user, ports, rerender } = renderOffered(CHECKBOX, {
      quoteScope: 'workspace-a',
    })
    ports.singleUseCheckout = true
    ports.popupsBlocked = true
    await user.click(checkbox())
    await user.clear(target())
    await user.type(target(), '9000')
    await user.click(screen.getByRole('switch'))
    await user.click(continueButton())
    expect(screen.getByTestId('add-credits-open-checkout')).toBeEnabled()

    ports.popupsBlocked = false
    await rerender({ quoteScope: 'workspace-b', suggestedTopupCents: 10000 })
    expect(screen.queryByTestId('add-credits-open-checkout')).toBeNull()
    expect(continueButton()).toBeDisabled()
    expect(checkbox()).toHaveAttribute('aria-checked', 'false')
    await user.click(preset('$25'))
    await user.click(checkbox())
    expect(target()).toHaveValue('6275')
    expect(ports.checkouts).toEqual([])
    expect(ports.tabs).toHaveLength(0)

    await user.click(continueButton())
    expect(ports.checkouts).toEqual([2500])
    expect(ports.autoTopUps).toEqual([
      {
        threshold_credits: 1000,
        target_credits: 6275,
        monthly_budget_cents: null,
      },
    ])
  })

  it('keeps the accepted settings when retrying a blocked handoff in the same workspace', async () => {
    const { user, ports, rerender } = renderOffered(CHECKBOX, {
      quoteScope: 'workspace-a',
    })
    ports.singleUseCheckout = true
    ports.popupsBlocked = true
    await user.click(checkbox())
    await user.clear(target())
    await user.type(target(), '9000')
    await user.click(continueButton())

    await rerender({ negativeBalanceCredits: 250 })
    ports.popupsBlocked = false
    await user.click(screen.getByTestId('add-credits-open-checkout'))

    expect(ports.checkouts).toEqual([5000])
    expect(ports.autoTopUps).toEqual([
      {
        threshold_credits: 1000,
        target_credits: 9000,
        monthly_budget_cents: null,
      },
    ])
  })

  it('an unchecked purchase sends no settings and closes on landing without a second ask', async () => {
    const { user, ports, emitted } = renderOffered()
    ports.autoTopUpSetupUrl = () => Promise.resolve(AUTO_TOP_UP_SETUP_URL)
    await user.click(continueButton())
    expect(ports.autoTopUps).toEqual([undefined])

    ports.landed?.()

    await vi.waitFor(() => expect(emitted().close).toHaveLength(1))
  })

  it.for([
    { budget: 200000, expected: 'Up to $2,000 a month.' },
    { budget: 12345, expected: 'Up to $123.45 a month.' },
    { budget: null, expected: 'Check your monthly limit in Billing.' },
    { budget: 0, expected: 'Check your monthly limit in Billing.' },
    { budget: -5000, expected: 'Check your monthly limit in Billing.' },
    { budget: 1050.5, expected: 'Check your monthly limit in Billing.' },
  ])(
    'shows a served monthly limit of $budget as $expected',
    async ({ budget, expected }) => {
      const { user, ports } = renderOffered()
      await user.click(checkbox())
      await user.click(continueButton())

      ports.landed?.({
        status: 'on',
        settings: {
          threshold_credits: 2000,
          target_credits: 15000,
          monthly_budget_cents: budget,
        },
      })

      expect(
        await screen.findByRole('heading', { name: 'Auto top-up is on' }),
      ).toBeVisible()
      expect(
        screen.getByTestId('add-credits-auto-top-up-on'),
      ).toHaveTextContent('Below 2,000 credits, tops up to 15,000.')
      expect(
        screen.getByTestId('add-credits-auto-top-up-on'),
      ).toHaveTextContent(expected)
      expect(screen.getByRole('link', { name: 'Manage' })).toHaveAttribute(
        'href',
        BILLING_URL,
      )
      expect(screen.getByRole('button', { name: 'Done' })).toBeVisible()
    },
  )

  it("shows Auto top-up didn't turn on with Set up when the server reports a failure", async () => {
    const { user, ports, emitted } = renderOffered()
    ports.autoTopUpSetupUrl = () => Promise.resolve(AUTO_TOP_UP_SETUP_URL)
    await user.click(checkbox())
    await user.click(continueButton())

    ports.landed?.({ status: 'failed' })

    expect(
      await screen.findByRole('heading', {
        name: "Auto top-up didn't turn on",
      }),
    ).toBeVisible()
    expect(
      screen.getByText(
        'Your credits were added. Set up auto top-up in Billing to try again.',
      ),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'Set up' })).toHaveAttribute(
      'href',
      AUTO_TOP_UP_SETUP_URL,
    )
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(emitted().close).toHaveLength(1)
  })

  it("keeps Auto top-up didn't turn on but drops Set up once its setup link is hidden", async () => {
    const { user, ports, rerender, emitted } = renderOffered()
    ports.autoTopUpSetupUrl = () => Promise.resolve(AUTO_TOP_UP_SETUP_URL)
    await user.click(checkbox())
    await user.click(continueButton())
    ports.landed?.({ status: 'failed' })
    await screen.findByRole('link', { name: 'Set up' })

    await rerender({ autoTopUpSetupHidden: true })

    expect(
      screen.getByRole('heading', { name: "Auto top-up didn't turn on" }),
    ).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Set up' })).toBeNull()
    expect(emitted().close).toBeUndefined()
  })

  it('sends the owner to Billing to check auto top-up when the host cannot read whether it turned on', async () => {
    const { user, ports, emitted } = renderOffered()
    ports.autoTopUpSetupUrl = () => Promise.resolve(AUTO_TOP_UP_SETUP_URL)
    await user.click(checkbox())
    await user.click(continueButton())

    ports.landed?.({ status: 'unconfirmed' })

    expect(
      await screen.findByRole('heading', { name: 'Credits added' }),
    ).toBeVisible()
    expect(
      screen.getByText('Open Billing to check that auto top-up is on.'),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'Manage' })).toHaveAttribute(
      'href',
      BILLING_URL,
    )
    expect(
      screen.queryByRole('heading', { name: "Auto top-up didn't turn on" }),
    ).toBeNull()
    expect(emitted().close).toBeUndefined()
  })

  it('a checked purchase that lands without an outcome closes without claiming a failure', async () => {
    const { user, ports, emitted } = renderOffered()
    ports.autoTopUpSetupUrl = () => Promise.resolve(AUTO_TOP_UP_SETUP_URL)
    await user.click(checkbox())
    await user.click(continueButton())

    ports.landed?.()

    await vi.waitFor(() => expect(emitted().close).toHaveLength(1))
    expect(
      screen.queryByRole('heading', { name: "Auto top-up didn't turn on" }),
    ).toBeNull()
  })

  it('says auto top-up is on with a Manage link when it already is', () => {
    renderOffered({ kind: 'on' })

    const line = screen.getByTestId('add-credits-auto-top-up-is-on')
    expect(line).toHaveTextContent('Auto top-up is on. Manage')
    expect(within(line).getByRole('link', { name: 'Manage' })).toHaveAttribute(
      'target',
      '_blank',
    )
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})

describe('AddCreditsDialog when the host opens billing itself', () => {
  const BILLING_URL = 'https://platform.test/profile/billing'

  function expectNoPlatformLink(container: Element) {
    expect(screen.queryAllByRole('link')).toEqual([])
    expect(container.innerHTML).not.toContain('platform.test')
  }

  it('offers Manage as a button that asks the host to open billing', async () => {
    const { user, emitted, container } = renderDialog({
      autoTopUp: { kind: 'on' },
      billingUrl: BILLING_URL,
      hostOpensBilling: true,
    })

    await user.click(screen.getByRole('button', { name: 'Manage' }))

    expect(emitted().openBilling).toHaveLength(1)
    expectNoPlatformLink(container)
  })

  it('offers Set up as a button that asks the host and closes the dialog', async () => {
    const { user, ports, emitted, container } = renderDialog({
      hostOpensBilling: true,
    })
    ports.autoTopUpSetupUrl = () => Promise.resolve(AUTO_TOP_UP_SETUP_URL)
    await user.click(continueButton())
    ports.landed?.()

    await user.click(await screen.findByRole('button', { name: 'Set up' }))

    expect(emitted().setUpAutoTopUp).toHaveLength(1)
    expect(emitted().close).toHaveLength(1)
    expectNoPlatformLink(container)
  })

  it('turns a shown Set up link into a button once the host starts opening billing itself', async () => {
    const { user, ports, emitted, rerender, container } = renderDialog({
      autoTopUp: {
        kind: 'checkbox',
        rules: {
          minReloadCredits: 1055,
          maxReloadCredits: 12_660_000,
          maxMonthlyBudgetCents: 6_000_000,
        },
        defaultCard: null,
      },
      billingUrl: BILLING_URL,
    })
    ports.autoTopUpSetupUrl = () => Promise.resolve(AUTO_TOP_UP_SETUP_URL)
    await user.click(
      screen.getByRole('checkbox', { name: /Turn on auto top-up/ }),
    )
    await user.click(continueButton())
    ports.landed?.({ status: 'failed' })
    await screen.findByRole('link', { name: 'Set up' })

    await rerender({ hostOpensBilling: true })
    await user.click(screen.getByRole('button', { name: 'Set up' }))

    expect(emitted().openBilling).toHaveLength(1)
    expectNoPlatformLink(container)
  })

  it('does not ask the host to open a plain link', async () => {
    const { user, emitted } = renderDialog({
      autoTopUp: { kind: 'on' },
      billingUrl: BILLING_URL,
    })
    const manage = screen.getByRole('link', { name: 'Manage' })
    manage.addEventListener('click', (event) => event.preventDefault())

    await user.click(manage)

    expect(manage).toHaveAttribute('href', BILLING_URL)
    expect(emitted().openBilling).toBeUndefined()
  })
})
