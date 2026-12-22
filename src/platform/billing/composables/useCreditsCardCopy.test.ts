import {
  addCreditsAvailability,
  deriveCreditsCard,
} from '@comfyorg/account-core/billing'
import type {
  AddCreditsAvailability,
  CreditsCardFacts,
} from '@comfyorg/account-core/billing'
import { BillingCreditsCard } from '@comfyorg/account-ui/billing'
import type { PlanRequiredNote } from '@comfyorg/account-ui/billing'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json'
import type { BalanceInfo } from '@/platform/billing/composables/types'

import { useCreditsCardCopy } from './useCreditsCardCopy'

function balanceOf(cents: {
  effective: number
  plan: number
  topUp: number
}): BalanceInfo {
  return {
    amountMicros: cents.plan + cents.topUp,
    currency: 'usd',
    effectiveBalanceMicros: cents.effective,
    effectiveBalanceAuthoritative: true,
    prepaidBalanceMicros: cents.topUp,
    cloudCreditBalanceMicros: cents.plan,
  }
}

const activeFacts: CreditsCardFacts = {
  balance: balanceOf({ effective: 700, plan: 400, topUp: 300 }),
  planKind: 'active',
  billingStatus: 'paid',
  periodCreditGrant: null,
  planPoolCredits: 1000,
  nextCreditRefillAt: null,
  endDate: null,
}

const SUBSCRIBE_NOTE: PlanRequiredNote = {
  title: 'You need a Cloud plan to run workflows on Cloud',
  body: "Buying credits doesn't start a plan.",
  action: 'Choose a plan',
}

const CARD_NOTES = [
  'You used 211 more credits than you had. Add credits to keep running.',
  'Already subtracts 286 credits from recent runs',
  SUBSCRIBE_NOTE.title,
  "Couldn't load your balance.",
]

const ENABLED: AddCreditsAvailability = { kind: 'enabled' }

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

function renderCard(
  facts: CreditsCardFacts,
  addCredits: AddCreditsAvailability = ENABLED,
  planCreditNote: PlanRequiredNote | null = null,
) {
  const onRetry = vi.fn()
  const onAddCredits = vi.fn()
  render(
    {
      setup() {
        const copy = useCreditsCardCopy()
        return () =>
          h(BillingCreditsCard, {
            state: deriveCreditsCard(facts),
            addCredits,
            planCreditNote,
            copy: copy.value,
            locale: 'en',
            onRetry,
            onAddCredits,
          })
      },
    },
    { global: { plugins: [i18n] } },
  )
  return { onRetry, onAddCredits }
}

describe('BillingCreditsCard with the app copy', () => {
  it.for<{
    case: string
    facts: Partial<CreditsCardFacts>
    availability?: AddCreditsAvailability
    planCreditNote?: PlanRequiredNote
    available: string
    plan: string | null
    topUp: string | null
    inUse: boolean
    addCredits: boolean
    notes: string[]
  }>([
    {
      case: 'an active plan with both pools',
      facts: {},
      available: '1,477',
      plan: '844 of 1,000',
      topUp: '633',
      inUse: false,
      addCredits: true,
      notes: [],
    },
    {
      case: 'an active plan with pending usage deducted from Available',
      facts: {
        balance: {
          ...balanceOf({ effective: 564.5, plan: 400, topUp: 300 }),
          pendingChargesCents: 135.5,
        },
      },
      available: '1,191',
      plan: '844 of 1,000',
      topUp: '633',
      inUse: false,
      addCredits: true,
      notes: ['Already subtracts 286 credits from recent runs'],
    },
    {
      case: 'plan credits used up while top-up remains',
      facts: { balance: balanceOf({ effective: 1000, plan: 0, topUp: 1000 }) },
      available: '2,110',
      plan: '0 of 1,000',
      topUp: '2,110',
      inUse: true,
      addCredits: true,
      notes: [],
    },
    {
      case: 'a plan whose credit grant is unknown',
      facts: { planPoolCredits: null },
      available: '1,477',
      plan: '844',
      topUp: '633',
      inUse: false,
      addCredits: true,
      notes: [],
    },
    {
      case: 'a paused plan keeps the real balance and empties the plan line',
      facts: { billingStatus: 'paused', planKind: 'paused' },
      available: '1,477',
      plan: '0 of 1,000',
      topUp: '633',
      inUse: false,
      addCredits: true,
      notes: [],
    },
    {
      case: 'a negative balance with pools held at zero',
      facts: { balance: balanceOf({ effective: -100, plan: 0, topUp: 50 }) },
      available: '-211',
      plan: '0 of 1,000',
      topUp: '0',
      inUse: false,
      addCredits: true,
      notes: [
        'You used 211 more credits than you had. Add credits to keep running.',
      ],
    },
    {
      case: 'a served split with pending usage already taken out of the rows',
      facts: {
        balance: {
          ...balanceOf({ effective: 824.5, plan: 260, topUp: 700 }),
          pendingChargesCents: 135.5,
          spendableBalance: {
            plan_cents: 124.5,
            top_up_cents: 700,
            uncovered_usage_cents: 0,
          },
        },
      },
      available: '1,740',
      plan: '263 of 1,000',
      topUp: '1,477',
      inUse: false,
      addCredits: true,
      notes: [],
    },
    {
      case: 'a served split with uncovered usage said once',
      facts: {
        balance: {
          ...balanceOf({ effective: -100, plan: 260, topUp: 700 }),
          pendingChargesCents: 1060,
          spendableBalance: {
            plan_cents: 0,
            top_up_cents: 0,
            uncovered_usage_cents: 100,
          },
        },
      },
      available: '-211',
      plan: '0 of 1,000',
      topUp: '0',
      inUse: false,
      addCredits: true,
      notes: [
        'You used 211 more credits than you had. Add credits to keep running.',
      ],
    },
    {
      case: 'a served split on a paused plan as received',
      facts: {
        billingStatus: 'paused',
        planKind: 'paused',
        balance: {
          ...balanceOf({ effective: 700, plan: 400, topUp: 300 }),
          spendableBalance: {
            plan_cents: 400,
            top_up_cents: 300,
            uncovered_usage_cents: 0,
          },
        },
      },
      available: '1,477',
      plan: '844 of 1,000',
      topUp: '633',
      inUse: false,
      addCredits: true,
      notes: [],
    },
    {
      case: 'no plan with the served plan-required note',
      facts: {
        planKind: 'noPlan',
        balance: balanceOf({ effective: 200, plan: 0, topUp: 200 }),
      },
      planCreditNote: SUBSCRIBE_NOTE,
      available: '422',
      plan: null,
      topUp: null,
      inUse: false,
      addCredits: true,
      notes: [SUBSCRIBE_NOTE.title],
    },
    {
      case: 'an ended plan without a note',
      facts: {
        planKind: 'ended',
        balance: balanceOf({ effective: 200, plan: 0, topUp: 200 }),
      },
      available: '422',
      plan: null,
      topUp: null,
      inUse: false,
      addCredits: true,
      notes: [],
    },
    {
      case: 'a Free plan with the served plan-required note',
      facts: {},
      planCreditNote: SUBSCRIBE_NOTE,
      available: '1,477',
      plan: '844 of 1,000',
      topUp: '633',
      inUse: false,
      addCredits: true,
      notes: [SUBSCRIBE_NOTE.title],
    },
    {
      case: 'a server that refuses top-up to a member',
      facts: {},
      availability: { kind: 'hidden' },
      available: '1,477',
      plan: '844 of 1,000',
      topUp: '633',
      inUse: false,
      addCredits: false,
      notes: [],
    },
    {
      case: 'a balance whose pending charges were not read',
      facts: {
        balance: {
          ...balanceOf({ effective: 700, plan: 400, topUp: 300 }),
          effectiveBalanceAuthoritative: false,
        },
      },
      available: '—',
      plan: null,
      topUp: null,
      inUse: false,
      addCredits: false,
      notes: ["Couldn't load your balance."],
    },
    {
      case: 'a failed balance read',
      facts: { balance: null },
      available: '—',
      plan: null,
      topUp: null,
      inUse: false,
      addCredits: false,
      notes: ["Couldn't load your balance."],
    },
  ])('renders $case', (row) => {
    renderCard(
      { ...activeFacts, ...row.facts },
      row.availability ?? ENABLED,
      row.planCreditNote ?? null,
    )

    expect(
      screen.getByTestId('billing-credits-available').textContent.trim(),
    ).toBe(row.available)
    expect(
      screen.queryByTestId('billing-credits-plan')?.textContent.trim() ?? null,
    ).toBe(row.plan)
    expect(
      screen.queryByTestId('billing-credits-top-up')?.textContent.trim() ??
        null,
    ).toBe(row.topUp)
    expect(screen.queryByText('In use now') !== null).toBe(row.inUse)
    expect(screen.queryByRole('button', { name: 'Add credits' }) !== null).toBe(
      row.addCredits,
    )
    expect(CARD_NOTES.filter((note) => screen.queryByText(note))).toEqual(
      row.notes,
    )
  })

  it.for<{
    case: string
    facts: Partial<CreditsCardFacts>
    reasonKey: string
    reason: string
  }>([
    {
      case: 'paused top-up purchases on a plan',
      facts: {},
      reasonKey: 'credits.addCreditsRefusal.topupPurchasesPaused',
      reason: "Buying credits isn't available right now. Try again later.",
    },
    {
      case: 'a past-due payment on a plan',
      facts: {},
      reasonKey: 'credits.addCreditsRefusal.paymentPastDue',
      reason: 'Update your payment method to add credits.',
    },
    {
      case: 'another refusal without a plan',
      facts: {
        planKind: 'noPlan',
        balance: balanceOf({ effective: 200, plan: 0, topUp: 200 }),
      },
      reasonKey: 'credits.addCreditsRefusal.unavailable',
      reason: "Adding credits isn't available for this workspace right now.",
    },
  ])(
    'shows Add credits disabled with the reason for $case',
    async ({ facts, reasonKey, reason }) => {
      const { onAddCredits } = renderCard(
        { ...activeFacts, ...facts },
        { kind: 'disabled', reasonKey },
      )

      const addCredits = screen.getByRole('button', { name: 'Add credits' })
      expect(addCredits).toBeDisabled()
      expect(addCredits).toHaveAccessibleDescription(reason)
      await userEvent.click(addCredits)
      expect(onAddCredits).not.toHaveBeenCalled()
    },
  )

  it.for<{
    case: string
    facts: Partial<CreditsCardFacts>
    amount: string
    date: string
    used: string | null
    meter: string | null
  }>([
    {
      case: 'an active plan refills on the served refill date',
      facts: { nextCreditRefillAt: '2026-10-01T00:00:00Z' },
      amount: '844 of 1,000',
      date: 'Refills October 1, 2026',
      used: '16% used',
      meter: '16',
    },
    {
      case: 'an active plan without a served refill date',
      facts: { nextCreditRefillAt: null },
      amount: '844 of 1,000',
      date: '',
      used: '16% used',
      meter: '16',
    },
    {
      case: 'a sales-managed plan refills on the served refill date',
      facts: {
        planKind: 'salesManaged',
        nextCreditRefillAt: '2026-10-01T00:00:00Z',
      },
      amount: '844 of 1,000',
      date: 'Refills October 1, 2026',
      used: '16% used',
      meter: '16',
    },
    {
      case: 'a sales-managed plan without a served refill date',
      facts: { planKind: 'salesManaged', nextCreditRefillAt: null },
      amount: '844 of 1,000',
      date: '',
      used: '16% used',
      meter: '16',
    },
    {
      case: 'a paused plan the row cannot name refills after payment',
      facts: {
        planKind: 'unknown',
        billingStatus: 'paused',
        nextCreditRefillAt: '2026-10-01T00:00:00Z',
      },
      amount: '0 of 1,000',
      date: 'Refills when the payment goes through',
      used: null,
      meter: null,
    },
    {
      case: 'an ending plan is available until its end date',
      facts: {
        planKind: 'ending',
        nextCreditRefillAt: '2026-10-01T00:00:00Z',
        endDate: '2026-12-31T12:00:00Z',
      },
      amount: '844 of 1,000',
      date: 'Available until December 31, 2026',
      used: '16% used',
      meter: '16',
    },
    {
      case: 'a plan with no known total shows no meter',
      facts: {
        planPoolCredits: null,
        nextCreditRefillAt: '2026-10-01T00:00:00Z',
      },
      amount: '844',
      date: 'Refills October 1, 2026',
      used: null,
      meter: null,
    },
    {
      case: 'a paused plan keeps the pool but shows no usage',
      facts: {
        billingStatus: 'paused',
        planKind: 'paused',
        nextCreditRefillAt: '2026-10-01T00:00:00Z',
      },
      amount: '0 of 1,000',
      date: 'Refills when the payment goes through',
      used: null,
      meter: null,
    },
    {
      case: 'used-up plan credits fill the meter',
      facts: { balance: balanceOf({ effective: 300, plan: 0, topUp: 300 }) },
      amount: '0 of 1,000',
      date: '',
      used: '100% used',
      meter: '100',
    },
  ])('splits the plan cell for $case', (row) => {
    renderCard({ ...activeFacts, ...row.facts })

    expect(screen.getByTestId('billing-credits-plan').textContent.trim()).toBe(
      row.amount,
    )
    expect(
      screen.queryByTestId('billing-credits-plan-date')?.textContent.trim() ??
        '',
    ).toBe(row.date)
    expect(
      screen.queryByTestId('billing-credits-plan-used')?.textContent.trim() ??
        null,
    ).toBe(row.used)
    expect(
      screen.queryByRole('meter')?.getAttribute('aria-valuenow') ?? null,
    ).toBe(row.meter)
  })

  it.for<{
    case: string
    grant: CreditsCardFacts['periodCreditGrant']
    plan: string | null
    topUp: string | null
    meter: string | null
  }>([
    {
      case: 'an amount grant as the plan total',
      grant: { state: 'amount', credits: 2000, period: 'MONTHLY' },
      plan: '844 of 2,000',
      topUp: '633',
      meter: '58',
    },
    {
      case: 'an unknown grant without a total or meter',
      grant: { state: 'unknown' },
      plan: '844',
      topUp: '633',
      meter: null,
    },
    {
      case: 'a none grant as Available alone',
      grant: { state: 'none' },
      plan: null,
      topUp: null,
      meter: null,
    },
    {
      case: 'an absent grant with the plan pool fallback',
      grant: null,
      plan: '844 of 1,000',
      topUp: '633',
      meter: '16',
    },
  ])('renders $case', ({ grant, plan, topUp, meter }) => {
    renderCard({ ...activeFacts, periodCreditGrant: grant })

    expect(
      screen.getByTestId('billing-credits-available').textContent.trim(),
    ).toBe('1,477')
    expect(
      screen.queryByTestId('billing-credits-plan')?.textContent.trim() ?? null,
    ).toBe(plan)
    expect(
      screen.queryByTestId('billing-credits-top-up')?.textContent.trim() ??
        null,
    ).toBe(topUp)
    expect(
      screen.queryByRole('meter')?.getAttribute('aria-valuenow') ?? null,
    ).toBe(meter)
    expect(screen.getByRole('button', { name: 'Add credits' })).toBeVisible()
  })

  it.for<{
    case: string
    display: number | undefined
    plan: number
    planLine: string
    inUse: boolean
  }>([
    {
      case: 'a served display balance below the raw plan balance',
      display: 200,
      plan: 400,
      planLine: '422 of 1,000',
      inUse: false,
    },
    {
      case: 'a served zero display balance over a raw plan balance',
      display: 0,
      plan: 400,
      planLine: '0 of 1,000',
      inUse: true,
    },
    {
      case: 'an omitted display balance keeps the raw plan balance',
      display: undefined,
      plan: 400,
      planLine: '844 of 1,000',
      inUse: false,
    },
    {
      case: 'an omitted display balance keeps a raw plan balance above the grant',
      display: undefined,
      plan: 600,
      planLine: '1,266 of 1,000',
      inUse: false,
    },
  ])(
    'shows the plan amount for $case',
    ({ display, plan, planLine, inUse }) => {
      renderCard({
        ...activeFacts,
        planPoolCredits: 1000,
        balance: {
          ...balanceOf({ effective: plan + 300, plan, topUp: 300 }),
          cloudCreditDisplayBalanceCents: display,
        },
      })

      expect(
        screen.getByTestId('billing-credits-plan').textContent.trim(),
      ).toBe(planLine)
      expect(screen.queryByText('In use now') !== null).toBe(inUse)
    },
  )

  it('shows nothing under the amount without a date or a total', () => {
    renderCard({ ...activeFacts, planPoolCredits: null })

    expect(screen.queryByTestId('billing-credits-plan-date')).toBeNull()
    expect(screen.queryByRole('meter')).toBeNull()
  })

  it('waits for the payment instead of the served refill date on a paused plan', () => {
    renderCard({
      ...activeFacts,
      billingStatus: 'paused',
      planKind: 'paused',
      nextCreditRefillAt: '2026-11-23T00:00:00Z',
    })

    expect(
      screen.getByTestId('billing-credits-plan-date').textContent.trim(),
    ).toBe('Refills when the payment goes through')
    expect(screen.queryByRole('meter')).toBeNull()
  })

  it('puts the credits title above a 12px card', () => {
    renderCard(activeFacts)

    expect(screen.getByRole('heading', { name: /^Credits/ })).toHaveClass(
      'text-base',
      'font-medium',
      'gap-1.5',
    )
    expect(screen.getByTestId('billing-credits-surface')).toHaveClass(
      'rounded-xl',
      'border-border',
    )
    expect(screen.getByTestId('billing-credits-available')).toHaveClass(
      'text-2xl',
      'font-medium',
    )
    expect(screen.getByText('844')).toHaveClass('font-semibold')
  })

  it('asks for the balance again from Try again', async () => {
    const { onRetry } = renderCard({ ...activeFacts, balance: null })

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(onRetry).toHaveBeenCalledOnce()
  })

  it.for<{
    reason: 'topup_purchases_paused' | 'not_workspace_owner' | undefined
    addCreditsDisabled: boolean[]
    pausedNotes: number
  }>([
    {
      reason: 'topup_purchases_paused',
      addCreditsDisabled: [true],
      pausedNotes: 1,
    },
    { reason: 'not_workspace_owner', addCreditsDisabled: [], pausedNotes: 0 },
    { reason: undefined, addCreditsDisabled: [false], pausedNotes: 0 },
  ])(
    'shows the top-up row for reason $reason with Add credits disabled $addCreditsDisabled',
    ({ reason, addCreditsDisabled, pausedNotes }) => {
      renderCard(
        activeFacts,
        addCreditsAvailability({
          resolved: true,
          canTopUp: reason === undefined,
          denial: reason,
        }),
      )

      expect(
        screen
          .queryAllByRole<HTMLButtonElement>('button', { name: 'Add credits' })
          .map((addCredits) => addCredits.disabled),
      ).toEqual(addCreditsDisabled)
      expect(
        screen.queryAllByText(
          "Buying credits isn't available right now. Try again later.",
        ),
      ).toHaveLength(pausedNotes)
    },
  )

  it('opens the top-up flow from Add credits', async () => {
    const { onAddCredits } = renderCard(activeFacts)

    await userEvent.click(screen.getByRole('button', { name: 'Add credits' }))

    expect(onAddCredits).toHaveBeenCalledOnce()
  })
})
