import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { billingApi } from '@/platform/billing/api/billingApi'
import type { SubscriptionInfo } from '@/platform/billing/composables/types'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingOperationStore } from '@/platform/billing/stores/billingOperationStore'
import type { RetentionOfferOutcome } from '@/platform/billing/subscription/utils/retentionOffer'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

import RetentionOfferStep from './RetentionOfferStep.vue'

vi.mock(import('@/platform/billing/composables/useBillingContext'))
vi.mock(import('@/platform/billing/api/billingApi'))

type TerminalOperation = Awaited<
  ReturnType<ReturnType<typeof useBillingOperationStore>['startOperation']>
>

function settlesAs(status: TerminalOperation['status']) {
  vi.mocked(useBillingOperationStore().startOperation).mockImplementation(
    async (opId, type): Promise<TerminalOperation> => ({
      opId,
      type,
      status,
      errorMessage: null,
      paymentMethodUrl: null,
      startedAt: 0,
      operationStartedAt: 0,
      actionUrl: null,
      authenticationState: null,
      isAuthenticating: false,
      canRetryAuthentication: false,
      authenticationRequiredSeen: false,
      blockedOnCustomerSeen: false,
      workspaceId: 'workspace-1',
      phase: null,
      dismissed: false,
    }),
  )
}

function onPlan(tier: SubscriptionInfo['tier']) {
  const billing = useBillingContext()
  billing.tier = computed(() => tier)
  billing.subscription = computed(() => ({
    isActive: true,
    tier,
    duration: 'MONTHLY',
    planSlug: null,
    scheduledChange: null,
    renewalDate: null,
    endDate: null,
    isCancelled: false,
    hasFunds: true,
    agentHasFunds: true,
  }))
  vi.mocked(useBillingContext).mockReturnValue(billing)
}

function renderOffer({
  isScopeCurrent = (): boolean => true,
  unitAmount = 10000,
  periodEnd = Date.UTC(2026, 10, 12, 12) / 1000,
}: {
  isScopeCurrent?: () => boolean
  unitAmount?: number
  periodEnd?: number
} = {}) {
  const onDecide = vi.fn<(outcome: RetentionOfferOutcome) => void>()
  render(RetentionOfferStep, {
    props: {
      offer: {
        id: 'save_30_next_3_v1',
        percent_off: 30,
        duration_in_months: 3,
      },
      subscription: {
        currency: 'usd',
        unit_amount: unitAmount,
        quantity: 1,
        period_end: periodEnd,
      },
      sessionId: 'session-1',
      workspaceId: 'workspace-1',
      isScopeCurrent,
      onDecide,
    },
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: enMessages },
        }),
      ],
    },
  })
  return { onDecide, user: userEvent.setup() }
}

describe('RetentionOfferStep', () => {
  beforeEach(() => {
    onPlan('PRO')
  })

  it('shows the offer for the plan and records that it was displayed', () => {
    renderOffer()

    expect(
      screen.getByRole('heading', { name: 'Before you go' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Stay on Pro')).toBeInTheDocument()
    expect(screen.getByText('30% off')).toBeInTheDocument()
    expect(screen.getByText('$70')).toBeInTheDocument()
    expect(screen.getByText('$100')).toBeInTheDocument()
    expect(
      screen.getByText('for your next 3 payments, then $100/mo'),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Keep your 21,100 monthly credits, custom LoRAs, and everything else in Pro.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'One-time offer. After 3 renewals, Pro returns to $100/mo. Cancel anytime.',
      ),
    ).toBeInTheDocument()
    expect(billingApi.recordRetentionFlowEvent).toHaveBeenCalledExactlyOnceWith(
      {
        session_id: 'session-1',
        event: 'offer_shown',
      },
    )
  })

  it('leaves custom LoRAs out for a plan without them', () => {
    onPlan('STANDARD')
    renderOffer({ unitAmount: 2000 })

    expect(
      screen.getByText(
        'Keep your 4,200 monthly credits and everything else in Standard.',
      ),
    ).toBeInTheDocument()
  })

  it('keeps cents in a price that is not a whole amount', () => {
    renderOffer({ unitAmount: 3499 })

    expect(screen.getByText('$24.49')).toBeInTheDocument()
    expect(screen.getByText('$34.99')).toBeInTheDocument()
  })

  it.for([
    { action: 'Continue canceling', outcome: 'continueToCancel' },
    { action: 'Close', outcome: 'dismissed' },
  ] as const)(
    '$action before accepting decides $outcome',
    async ({ action, outcome }) => {
      const { onDecide, user } = renderOffer()

      await user.click(screen.getByRole('button', { name: action }))

      expect(onDecide).toHaveBeenCalledExactlyOnceWith(outcome)
      expect(billingApi.acceptRetentionOffer).not.toHaveBeenCalled()
    },
  )

  it('confirms the kept plan with the discounted payments once applied', async () => {
    settlesAs('succeeded')
    const { onDecide, user } = renderOffer()

    await user.click(
      screen.getByRole('button', { name: 'Keep Pro and save 30%' }),
    )

    expect(
      await screen.findByRole('heading', { name: "You're staying on Pro" }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        '30% off is applied to your next 3 payments, starting November 12, 2026.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('$70.00/mo')).toBeInTheDocument()
    expect(
      screen.getByText("You'll save $90.00 across these 3 payments."),
    ).toBeInTheDocument()
    expect(
      screen.getByText('After the offer ends, your plan renews at $100.00/mo.'),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Done' }))

    expect(onDecide).toHaveBeenCalledExactlyOnceWith('retained')
  })

  it.for([
    { periodEnd: Date.UTC(2027, 1, 28, 12), starting: 'February 28, 2027' },
    { periodEnd: Date.UTC(2028, 1, 29, 12), starting: 'February 29, 2028' },
    { periodEnd: Date.UTC(2027, 3, 30, 12), starting: 'April 30, 2027' },
  ])(
    'renders no full-price date after a renewal on $starting',
    async ({ periodEnd, starting }) => {
      settlesAs('succeeded')
      const { user } = renderOffer({ periodEnd: periodEnd / 1000 })

      await user.click(
        screen.getByRole('button', { name: 'Keep Pro and save 30%' }),
      )

      expect(
        await screen.findByText(
          `30% off is applied to your next 3 payments, starting ${starting}.`,
        ),
      ).toBeInTheDocument()
      expect(
        screen.getByText(
          'After the offer ends, your plan renews at $100.00/mo.',
        ),
      ).toBeInTheDocument()
      expect(
        screen.queryByText(/renews at \$100\.00 on/i),
      ).not.toBeInTheDocument()
    },
  )

  it('offers to check again, but not to cancel, when the outcome is unconfirmed', async () => {
    settlesAs('timeout')
    const { onDecide, user } = renderOffer()

    await user.click(
      screen.getByRole('button', { name: 'Keep Pro and save 30%' }),
    )
    await screen.findByRole('button', { name: 'Check again' })

    expect(
      screen.queryByRole('button', { name: 'Continue canceling' }),
    ).not.toBeInTheDocument()

    await user.click(screen.getAllByRole('button', { name: 'Close' })[0])

    expect(onDecide).toHaveBeenCalledExactlyOnceWith('pending')
  })

  it('lets the owner retry or continue canceling after the discount is refused', async () => {
    vi.mocked(billingApi.acceptRetentionOffer).mockRejectedValueOnce(
      new WorkspaceApiError('busy', 409, 'SUBSCRIPTION_CHANGE_IN_PROGRESS'),
    )
    const { onDecide, user } = renderOffer()

    await user.click(
      screen.getByRole('button', { name: 'Keep Pro and save 30%' }),
    )
    await screen.findByRole('heading', {
      name: "We couldn't apply your discount",
    })
    expect(
      screen.getByText(
        'If this keeps happening, contact support with code DISCOUNT_NOT_APPLIED.',
      ),
    ).toBeInTheDocument()

    settlesAs('succeeded')
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(
      await screen.findByRole('heading', { name: "You're staying on Pro" }),
    ).toBeInTheDocument()
    expect(billingApi.acceptRetentionOffer).toHaveBeenCalledTimes(2)
    expect(onDecide).not.toHaveBeenCalled()
  })

  it('continues cancelling after the discount is refused', async () => {
    vi.mocked(billingApi.acceptRetentionOffer).mockRejectedValueOnce(
      new WorkspaceApiError('busy', 409, 'SUBSCRIPTION_CHANGE_IN_PROGRESS'),
    )
    const { onDecide, user } = renderOffer()

    await user.click(
      screen.getByRole('button', { name: 'Keep Pro and save 30%' }),
    )
    await screen.findByRole('button', { name: 'Try again' })
    await user.click(screen.getByRole('button', { name: 'Continue canceling' }))

    expect(onDecide).toHaveBeenCalledExactlyOnceWith('continueToCancel')
  })

  it.for([
    {
      name: 'the discount is declined',
      refuse: () => settlesAs('failed'),
      heading: "We couldn't apply your discount",
    },
    {
      name: 'the session expired',
      refuse: () =>
        vi
          .mocked(billingApi.acceptRetentionOffer)
          .mockRejectedValue(
            new WorkspaceApiError('stale', 409, 'RETENTION_SESSION_STALE'),
          ),
      heading: 'This offer is no longer available',
    },
  ])('offers no retry when $name', async ({ refuse, heading }) => {
    refuse()
    const { onDecide, user } = renderOffer()

    await user.click(
      screen.getByRole('button', { name: 'Keep Pro and save 30%' }),
    )
    await screen.findByRole('heading', { name: heading })

    expect(
      screen.queryByRole('button', { name: 'Try again' }),
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Continue canceling' }))
    await user.click(screen.getByRole('button', { name: 'Keep my plan' }))

    expect(onDecide.mock.calls).toEqual([['continueToCancel'], ['dismissed']])
    expect(billingApi.acceptRetentionOffer).toHaveBeenCalledOnce()
  })

  it('withdraws an offer whose session expired before it was shown', async () => {
    vi.mocked(billingApi.recordRetentionFlowEvent).mockRejectedValue(
      new WorkspaceApiError('stale', 409, 'RETENTION_SESSION_STALE'),
    )
    renderOffer()

    expect(
      await screen.findByRole('heading', {
        name: 'This offer is no longer available',
      }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Keep Pro and save 30%' }),
    ).not.toBeInTheDocument()
  })

  it('does not redeem after the active workspace changed', async () => {
    const { onDecide, user } = renderOffer({ isScopeCurrent: () => false })

    await user.click(
      screen.getByRole('button', { name: 'Keep Pro and save 30%' }),
    )

    expect(billingApi.acceptRetentionOffer).not.toHaveBeenCalled()
    expect(useToast().toasts).toContainEqual(
      expect.objectContaining({ kind: 'warning' }),
    )
    expect(onDecide).toHaveBeenCalledExactlyOnceWith('dismissed')
  })
})
