import type {
  BillingEventsResponse,
  BillingTopUpDenial,
  TeamCreditStopSummary,
} from '@comfyorg/billing-core'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, reactive, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useErrorHandling } from '@/composables/useErrorHandling'
import { paymentRecoveryAvailableFact } from '@/platform/billing/composables/__mocks__/useBillingCapabilities'
import { readWorkspaceBillingEvents } from '@/platform/billing/composables/readWorkspaceBillingEvents'
import type {
  BalanceInfo,
  SubscriptionInfo,
} from '@/platform/billing/composables/types'
import { usePrefetchAddCreditsAutoTopUpOffer } from '@/platform/billing/composables/useAddCreditsAutoTopUpOffer'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'
import { useBillingRouting } from '@/platform/billing/composables/useBillingRouting'
import CreditsTile from '@/platform/billing/subscription/components/CreditsTile.vue'
import { useSubscription } from '@/platform/billing/subscription/composables/useSubscription'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import type { WorkspaceIdentityAccess } from '@/platform/workspace/ports/workspaceIdentity'

type Balance = Pick<
  BalanceInfo,
  | 'amountMicros'
  | 'cloudCreditBalanceMicros'
  | 'prepaidBalanceMicros'
  | 'effectiveBalanceMicros'
>
type Subscription = Pick<SubscriptionInfo, 'duration' | 'renewalDate'> & {
  tier: SubscriptionInfo['tier'] | 'TEAM'
}
type TeamStop = TeamCreditStopSummary

const eventsPage = (
  events: Partial<BillingEventsResponse['events'][number]>[],
) =>
  fromPartial<Awaited<ReturnType<typeof readWorkspaceBillingEvents>>>({
    events,
  })

const state = vi.hoisted(() => ({
  balance: null as Balance | null,
  subscription: null as Subscription | null,
  personalIsYearly: false,
  canAccessSubscriptionFeatures: false,
  subscriptionStatus: null as 'active' | 'ended' | 'canceled' | null,
  isFreeTier: false,
  isTeamPlan: false,
  tier: null as SubscriptionInfo['tier'],
  currentTeamCreditStop: null as TeamStop | null,
  isLoading: false,
  balanceReadFailed: false,
  type: 'workspace' as 'workspace' | 'unknown',
  telemetryUnavailable: false,
}))

vi.mock(import('@/composables/useErrorHandling'))

vi.mock(import('@/platform/billing/composables/useBillingContext'))

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

vi.mock(import('@/platform/billing/composables/useAddCreditsAutoTopUpOffer'))

vi.mock(import('@/platform/billing/subscription/composables/useSubscription'))

vi.mock(import('@/platform/billing/composables/useBillingDialogs'))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@/platform/billing/composables/readWorkspaceBillingEvents'))

vi.mock(import('@/platform/billing/composables/useBillingRouting'))

vi.mock(import('@/platform/workspace/ports/workspaceIdentity'))

const mockIsCloud = vi.hoisted(() => ({ value: true }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockIsCloud.value
  },
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      credits: {
        addCreditsRefusal: {
          topupPurchasesPaused:
            "Buying credits isn't available right now. Try again later.",
          paymentPastDue: 'Update your payment method to add credits.',
          unavailable:
            "Adding credits isn't available for this workspace right now.",
        },
      },
      workspacePanel: {
        billingStatus: { updatePayment: 'Update payment' },
        billingTab: { tryAgain: 'Try again' },
      },
      profileMenu: {
        balanceUnavailable: "Couldn't load your balance.",
        balanceHiddenFromMembers:
          'Only workspace owners and workspace admins can see the balance.',
      },
      subscription: {
        totalCredits: 'Total credits',
        remaining: 'remaining',
        refreshCredits: 'Refresh credits',
        monthly: 'Monthly',
        yearly: 'Yearly',
        refillsDate: 'Refills {date}',
        refillsNextCycle: 'Refills next cycle',
        creditsUsed: '{used} used',
        creditsLeftOfTotal: '{remaining} left of {total}',
        monthlyUsageProgress: '{used} of {total} monthly credits used',
        yearlyUsageProgress: '{used} of {total} yearly credits used',
        additionalCreditsInfo: 'About additional credits',
        additionalCreditsTooltip: 'Credits you add on top of your plan.',
        additionalCredits: 'Additional credits',
        additionalCreditsInUse: 'In use',
        usedAfterMonthly: 'Used after monthly runs out',
        usedAfterYearly: 'Used after yearly runs out',
        reactivateToUseCredits: 'Reactivate your plan to use these credits',
        salesManagedInactiveCreditsNote:
          'Spendable once your plan is restored.',
        salesManagedCreditsEndedNote:
          'Plan credits ended with your subscription.',
        monthlyCreditsUsedUpTitle:
          'Monthly credits are used up. Refills {date}',
        yearlyCreditsUsedUpTitle: 'Yearly credits are used up. Refills {date}',
        monthlyCreditsUsedUpTitleNoDate: 'Monthly credits are used up',
        yearlyCreditsUsedUpTitleNoDate: 'Yearly credits are used up',
        monthlyCreditsUsedUpDescription:
          "You're now spending additional credits.",
        outOfCreditsTitle: "You're out of credits. Credits refill {date}",
        outOfCreditsTitleNoDate: "You're out of credits",
        outOfCreditsDescription: 'Add more credits to continue generating.',
        addCredits: 'Add credits',
        subscribeToUseCredits: 'Subscribe to use credits on Cloud.',
        resubscribeToUseCredits: 'Resubscribe to use credits on Cloud.',
      },
    },
  },
})

function renderTile(props: Record<string, unknown> = {}) {
  return render(CreditsTile, {
    props,
    global: {
      plugins: [i18n],
    },
  })
}

function activeProSubscription() {
  state.canAccessSubscriptionFeatures = true
  state.tier = 'PRO'
  state.subscription = {
    tier: 'PRO',
    duration: 'MONTHLY',
    renewalDate: '2026-02-20T12:00:00Z',
  }
  // amountMicros are cents; centsToCredits multiplies by 2.11.
  state.balance = {
    amountMicros: 500, // -> 1,055 total
    cloudCreditBalanceMicros: 200, // -> 422 monthly remaining
    prepaidBalanceMicros: 300, // -> 633 additional
  }
}

function createDeferred() {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

describe('CreditsTile', () => {
  const workspaceIdentity = reactive({
    workspaces: [],
    activeWorkspace: null as WorkspaceIdentityAccess['activeWorkspace'],
    activeWorkspaceId: null as string | null,
    initSettled: true,
    isInPersonalWorkspace: false,
    workspaceTransitionGeneration: 0,
    identityGeneration: 0,
  })

  beforeEach(() => {
    workspaceIdentity.activeWorkspaceId = null
    vi.mocked(useWorkspaceIdentity).mockReturnValue(workspaceIdentity)
    const errorHandling = useErrorHandling()
    errorHandling.wrapWithErrorHandlingAsync =
      (action, errorHandler) =>
      async (...args) => {
        try {
          return await action(...args)
        } catch (error) {
          ;(errorHandler ?? errorHandling.toastErrorHandler)(error)
        }
      }
    const billing = useBillingContext()
    vi.mocked(useBillingContext).mockReturnValue(billing)
    billing.balance = computed(() =>
      state.balance ? { currency: 'USD', ...state.balance } : null,
    )
    billing.subscription = computed(() =>
      state.subscription
        ? {
            isActive: state.canAccessSubscriptionFeatures,
            planSlug: null,
            scheduledChange: null,
            endDate: null,
            isCancelled: false,
            hasFunds: true,
            agentHasFunds: true,
            ...state.subscription,
          }
        : null,
    )
    billing.canAccessSubscriptionFeatures = computed(
      () => state.canAccessSubscriptionFeatures,
    )
    billing.subscriptionStatus = computed(() => state.subscriptionStatus)
    billing.isFreeTier = computed(() => state.isFreeTier)
    billing.isTeamPlan = computed(() => state.isTeamPlan)
    billing.tier = computed(() => state.tier)
    billing.currentTeamCreditStop = computed(() => state.currentTeamCreditStop)
    billing.isLoading = computed(() => state.isLoading)
    billing.balanceReadFailed = computed(() => state.balanceReadFailed)
    billing.type = computed(() => state.type)
    useSubscription().isYearlySubscription = computed(
      () => state.personalIsYearly,
    )
    const telemetry = useTelemetry()
    if (!telemetry) throw new Error('Expected telemetry mock')
    vi.mocked(useTelemetry).mockImplementation(() =>
      state.telemetryUnavailable ? null : telemetry,
    )
    state.balance = null
    state.subscription = null
    state.personalIsYearly = false
    state.canAccessSubscriptionFeatures = false
    state.subscriptionStatus = null
    state.isFreeTier = false
    state.isTeamPlan = false
    state.tier = null
    state.currentTeamCreditStop = null
    state.isLoading = false
    state.balanceReadFailed = false

    state.type = 'workspace'
    state.telemetryUnavailable = false
    mockIsCloud.value = true
    useBillingCapabilities().topUpDenial = computed(() => 'not_workspace_owner')
  })

  it('renders the total balance (cents converted to credits) with the remaining suffix', () => {
    activeProSubscription()
    const { container } = renderTile()
    expect(container.textContent).toContain('1,055')
    expect(container.textContent).toContain('remaining')
  })

  it('renders the monthly usage bar and additional breakdown', () => {
    activeProSubscription()
    const { container } = renderTile()
    // PRO monthly allowance = 21,100; remaining 422 -> used 20,678.
    expect(container.textContent).toContain('Monthly')
    expect(container.textContent).toMatch(/Refills Feb/)
    expect(container.textContent).toContain('20,678 used')
    expect(container.textContent).toContain('422 left of 21,100')
    expect(container.textContent).toContain('Additional credits')
    expect(container.textContent).toContain('633')
    expect(container.textContent).toContain('Used after monthly runs out')
  })

  it('renders yearly wording for an annual subscription', () => {
    activeProSubscription()
    state.subscription = {
      tier: 'PRO',
      duration: 'ANNUAL',
      renewalDate: '2026-02-20T12:00:00Z',
    }
    const { container } = renderTile()
    expect(container.textContent).toContain('Yearly')
    expect(container.textContent).not.toContain('Monthly')
    expect(container.textContent).toContain('Used after yearly runs out')
    expect(container.textContent).not.toContain('Used after monthly runs out')
    expect(
      screen.getByRole('progressbar').getAttribute('aria-valuetext'),
    ).toContain('yearly credits used')
  })

  it('takes the cycle wording from the workspace plan, not the personal one', () => {
    state.canAccessSubscriptionFeatures = true
    state.subscription = {
      tier: 'TEAM',
      duration: 'ANNUAL',
      renewalDate: '2026-02-20T12:00:00Z',
    }
    state.currentTeamCreditStop = {
      id: 'team_700',
      credits_monthly: 147700,
      stop_usd: 700,
    }
    state.balance = { amountMicros: 840000, cloudCreditBalanceMicros: 840000 }
    state.personalIsYearly = false

    const { container } = renderTile()

    expect(container.textContent).toContain('1,772,400 left of 1,772,400')
    expect(container.textContent).toContain('Yearly')
    expect(container.textContent).not.toContain('Monthly')
    expect(container.textContent).toContain('Used after yearly runs out')
  })

  it('renders the yearly depletion notice when the annual allowance is used up', () => {
    activeProSubscription()
    state.subscription = {
      tier: 'PRO',
      duration: 'ANNUAL',
      renewalDate: '2026-02-20T12:00:00Z',
    }
    state.balance = {
      amountMicros: 300,
      cloudCreditBalanceMicros: 0,
      prepaidBalanceMicros: 300,
    }
    const { container } = renderTile()
    expect(container.textContent).toContain(
      'Yearly credits are used up. Refills Feb 20',
    )
    expect(container.textContent).not.toContain('Monthly credits are used up')
  })

  it('hides the monthly usage bar on Local', () => {
    mockIsCloud.value = false
    activeProSubscription()
    renderTile()

    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.queryByText('Monthly')).toBeNull()
    expect(screen.getByText('Additional credits')).toBeTruthy()
  })

  it('renders a compact monthly summary for narrow containers', () => {
    activeProSubscription()
    const { container } = renderTile()
    expect(container.textContent).toContain('422 left of 21K')
  })

  // 1991 cents is what the backend grants for STANDARD's 4,200-credit
  // allowance; reconstructing it yields 4,201, one above the plan (FE-1451).
  it('clamps monthly remaining to the allowance instead of exceeding it', () => {
    state.canAccessSubscriptionFeatures = true
    state.tier = 'STANDARD'
    state.subscription = {
      tier: 'STANDARD',
      duration: 'MONTHLY',
      renewalDate: '2026-08-30T12:00:00Z',
    }
    state.balance = {
      amountMicros: 1991,
      cloudCreditBalanceMicros: 1991,
      prepaidBalanceMicros: 0,
    }

    const { container } = renderTile()

    expect(container.textContent).toContain('4,200 left of 4,200')
    expect(container.textContent).not.toContain('4,201 left of')
    expect(container.textContent).toContain('0 used')
    expect(container.textContent).toContain('4.2K left of 4.2K')
  })

  it('uses the Founder allowance fallback when clamping reconstructed credits', () => {
    state.canAccessSubscriptionFeatures = true
    state.tier = 'FOUNDERS_EDITION'
    state.subscription = {
      tier: 'FOUNDERS_EDITION',
      duration: 'MONTHLY',
      renewalDate: '2026-08-30T12:00:00Z',
    }
    state.balance = {
      amountMicros: 2589,
      cloudCreditBalanceMicros: 2589,
      prepaidBalanceMicros: 0,
    }

    const { container } = renderTile()

    expect(container.textContent).toContain('5,463')
    expect(container.textContent).toContain('5,461 left of 5,461')
    expect(container.textContent).toContain('0 used')
  })

  it('uses the full annual Team grant for the credit pool total', () => {
    state.canAccessSubscriptionFeatures = true
    state.subscription = {
      tier: 'TEAM',
      duration: 'ANNUAL',
      renewalDate: '2026-02-20T12:00:00Z',
    }
    state.currentTeamCreditStop = {
      id: 'team_700',
      credits_monthly: 147700,
      stop_usd: 700,
    }
    state.balance = {
      amountMicros: 840000,
      cloudCreditBalanceMicros: 840000,
    }
    const { container } = renderTile()
    expect(container.textContent).toContain('1,772,400 left of 1,772,400')
  })

  it('keeps the monthly Team grant as the monthly credit pool total', () => {
    state.canAccessSubscriptionFeatures = true
    state.subscription = {
      tier: 'TEAM',
      duration: 'MONTHLY',
      renewalDate: '2026-02-20T12:00:00Z',
    }
    state.currentTeamCreditStop = {
      id: 'team_700',
      credits_monthly: 147700,
      stop_usd: 700,
    }
    state.balance = {
      amountMicros: 70000,
      cloudCreditBalanceMicros: 70000,
    }
    const { container } = renderTile()
    expect(container.textContent).toContain('147,700 left of 147,700')
  })

  it('uses the full annual grant for a personal tier credit pool', () => {
    state.canAccessSubscriptionFeatures = true
    state.subscription = {
      tier: 'PRO',
      duration: 'ANNUAL',
      renewalDate: '2026-02-20T12:00:00Z',
    }
    state.balance = {
      amountMicros: 120000,
      cloudCreditBalanceMicros: 120000,
    }
    const { container } = renderTile()
    expect(container.textContent).toContain('253,200 left of 253,200')
  })

  it('shows no credit pool total or allowance bar when the duration is unknown', () => {
    state.canAccessSubscriptionFeatures = true
    state.subscription = {
      tier: 'PRO',
      duration: null,
      renewalDate: '2026-02-20T12:00:00Z',
    }
    state.balance = {
      amountMicros: 120000,
      cloudCreditBalanceMicros: 120000,
    }
    const { container } = renderTile()
    expect(container.textContent).not.toContain('left of')
    expect(container.textContent).not.toContain('Used after')
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('still flags an exhausted allowance when the duration is unknown', () => {
    state.canAccessSubscriptionFeatures = true
    state.subscription = {
      tier: 'PRO',
      duration: null,
      renewalDate: '2026-02-20T12:00:00Z',
    }
    state.balance = {
      amountMicros: 0,
      cloudCreditBalanceMicros: 0,
      prepaidBalanceMicros: 0,
    }
    const { container } = renderTile()
    expect(container.textContent).toContain("You're out of credits")
    expect(container.textContent).not.toContain('left of')
  })

  it('formats the renewal date in the local timezone, not UTC', () => {
    activeProSubscription()
    expect(renderTile().container.textContent).toContain('Refills Feb 20')

    // The suite is pinned to TZ=UTC, so opt this render into a UTC+13 viewer.
    vi.stubEnv('TZ', 'Pacific/Auckland')
    expect(renderTile().container.textContent).toContain('Refills Feb 21')
  })

  it('falls back to a dateless refills label when renewal date is missing', () => {
    activeProSubscription()
    state.subscription = { tier: 'PRO', duration: 'MONTHLY', renewalDate: null }
    const { container } = renderTile()
    expect(container.textContent).toContain('Refills next cycle')
    expect(container.textContent).not.toContain('Refills Feb')
  })

  it('uses a dateless out-of-credits notice when renewal date is invalid', () => {
    activeProSubscription()
    state.subscription = {
      tier: 'PRO',
      duration: 'MONTHLY',
      renewalDate: 'not-a-date',
    }
    state.balance = {
      amountMicros: 0,
      cloudCreditBalanceMicros: 0,
      prepaidBalanceMicros: 0,
    }
    const { container } = renderTile()
    expect(container.textContent).toContain("You're out of credits")
    expect(container.textContent).not.toContain('Credits refill')
  })

  it('hides the plan breakdown in the zero state and keeps the server balance', () => {
    activeProSubscription()
    renderTile({ zeroState: true })
    expect(screen.getByText('1,055')).toBeInTheDocument()
    expect(screen.queryByText(/left of/)).not.toBeInTheDocument()
    expect(screen.queryByText('Additional credits')).not.toBeInTheDocument()
    expect(screen.getByText('Add credits')).toBeInTheDocument()
    expect(screen.queryByText(/to use credits on Cloud/)).toBeNull()
  })

  it('shows the effective balance in the zero state when it differs from amount', () => {
    activeProSubscription()
    state.balance = {
      amountMicros: 0,
      effectiveBalanceMicros: 3_000,
      cloudCreditBalanceMicros: 0,
      prepaidBalanceMicros: 3_000,
    }
    renderTile({ zeroState: true })
    expect(screen.getByText('6,330')).toBeInTheDocument()
  })

  it('shows disabled credit details for an inactive plan and still renders add-credits from can_top_up', () => {
    activeProSubscription()
    const { container } = renderTile({ inactivePlan: true })

    expect(container.textContent).toContain('0remaining')
    expect(container.textContent).toContain('Additional credits')
    expect(container.textContent).toContain(
      'Reactivate your plan to use these credits',
    )
    expect(screen.getByText('Add credits')).toBeInTheDocument()
    expect(screen.queryByText(/to use credits on Cloud/)).toBeNull()
  })

  it.for([{ inactivePlan: true }, { zeroState: true }])(
    'renders nothing to add when can_top_up is false (%o)',
    (props) => {
      activeProSubscription()
      useBillingCapabilities().canTopUp = computed(() => false)
      renderTile(props)

      expect(screen.queryByText('Add credits')).toBeNull()
      expect(screen.queryByText(/to use credits on Cloud/)).toBeNull()
    },
  )

  it.for<{ denial: BillingTopUpDenial | undefined; reason: string }>([
    {
      denial: 'topup_purchases_paused',
      reason: "Buying credits isn't available right now. Try again later.",
    },
    {
      denial: 'payment_past_due',
      reason: 'Update your payment method to add credits.',
    },
    {
      denial: 'creator_only_provisioning',
      reason: "Adding credits isn't available for this workspace right now.",
    },
    {
      denial: undefined,
      reason: "Adding credits isn't available for this workspace right now.",
    },
  ])(
    'shows Add credits disabled with the reason for a $denial refusal',
    ({ denial, reason }) => {
      activeProSubscription()
      useBillingCapabilities().canTopUp = computed(() => false)
      useBillingCapabilities().topUpDenial = computed(() => denial)
      renderTile()

      const addCredits = screen.getByRole('button', { name: 'Add credits' })
      expect(addCredits).toBeDisabled()
      expect(addCredits).toHaveAccessibleDescription(reason)
    },
  )

  it.for(['not_workspace_owner', 'not_a_member'] as const)(
    'hides Add credits for a %s refusal',
    (denial) => {
      activeProSubscription()
      useBillingCapabilities().canTopUp = computed(() => false)
      useBillingCapabilities().topUpDenial = computed(() => denial)
      renderTile()

      expect(
        screen.queryByRole('button', { name: 'Add credits' }),
      ).not.toBeInTheDocument()
    },
  )

  it('enables Add credits when the server allows a top-up', () => {
    activeProSubscription()
    useBillingCapabilities().canTopUp = computed(() => true)
    renderTile()

    expect(screen.getByRole('button', { name: 'Add credits' })).toBeEnabled()
  })

  it('keeps a past-due owner a way to update payment', async () => {
    activeProSubscription()
    useBillingCapabilities().canTopUp = computed(() => false)
    useBillingCapabilities().topUpDenial = computed(() => 'payment_past_due')
    useBillingCapabilities().paymentRecoveryAvailable =
      paymentRecoveryAvailableFact(true)
    renderTile()

    await userEvent.click(
      screen.getByRole('button', { name: 'Update payment' }),
    )

    expect(useBillingContext().manageSubscription).toHaveBeenCalledOnce()
    expect(
      useTelemetry()?.trackPaymentRecoveryClicked,
    ).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ surface: 'credits_tile' }),
    )
    expect(useBillingDialogs().showTopUpCreditsDialog).not.toHaveBeenCalled()
  })

  it('reports the payment recovery offer as shown once it is available', async () => {
    activeProSubscription()
    useBillingCapabilities().canTopUp = computed(() => false)
    useBillingCapabilities().topUpDenial = computed(() => 'payment_past_due')
    const available = ref(false)
    useBillingCapabilities().paymentRecoveryAvailable =
      paymentRecoveryAvailableFact(available)
    renderTile()

    expect(useTelemetry()?.trackPaymentRecoveryShown).not.toHaveBeenCalled()

    available.value = true
    await nextTick()

    expect(
      screen.getByRole('button', { name: 'Update payment' }),
    ).toBeInTheDocument()
    expect(
      useTelemetry()?.trackPaymentRecoveryShown,
    ).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ surface: 'credits_tile' }),
    )
  })

  it('gives an inactive sales-managed plan the disabled shape with account-manager copy', () => {
    activeProSubscription()
    state.tier = 'ENTERPRISE'
    state.subscription = {
      tier: 'ENTERPRISE',
      duration: 'MONTHLY',
      renewalDate: '2026-02-20T12:00:00Z',
    }
    const { container } = renderTile({ inactivePlan: true })

    expect(container.textContent).toContain('Additional credits')
    // The retained prepaid balance stays visible — a note promising the
    // credits are spendable once restored must not sit beside a zero.
    expect(container.textContent).toContain('633')
    expect(container.textContent).toContain(
      'Spendable once your plan is restored.',
    )
    expect(container.textContent).not.toContain(
      'Reactivate your plan to use these credits',
    )
    expect(screen.getByText('Add credits')).toBeInTheDocument()
    expect(screen.queryByText(/to use credits on Cloud/)).toBeNull()
  })

  it('states the ending plainly when an inactive sales-managed plan retains nothing', () => {
    activeProSubscription()
    state.tier = 'ENTERPRISE'
    state.subscription = {
      tier: 'ENTERPRISE',
      duration: 'MONTHLY',
      renewalDate: '2026-02-20T12:00:00Z',
    }
    state.balance = {
      amountMicros: 0,
      cloudCreditBalanceMicros: 0,
      prepaidBalanceMicros: 0,
    }
    const { container } = renderTile({ inactivePlan: true })

    expect(container.textContent).toContain(
      'Plan credits ended with your subscription.',
    )
    expect(screen.getByText('Add credits')).toBeInTheDocument()
    expect(screen.queryByText(/to use credits on Cloud/)).toBeNull()
  })

  it('does not borrow a catalog monthly pool for an Enterprise plan', () => {
    activeProSubscription()
    state.tier = 'ENTERPRISE'
    state.subscription = {
      tier: 'ENTERPRISE',
      duration: 'MONTHLY',
      renewalDate: '2026-02-20T12:00:00Z',
    }
    const { container } = renderTile()

    expect(container.textContent).not.toContain('left of')
  })

  it('does not borrow a catalog monthly pool for an unrecognized tier', () => {
    activeProSubscription()
    const galactic = fromAny<SubscriptionInfo['tier'], unknown>('GALACTIC')
    state.tier = galactic
    state.subscription = {
      tier: galactic,
      duration: 'MONTHLY',
      renewalDate: '2026-02-20T12:00:00Z',
    }
    const { container } = renderTile()

    expect(container.textContent).not.toContain('left of')
  })

  it('keeps top-up available without an active subscription', () => {
    state.canAccessSubscriptionFeatures = false
    state.balance = { amountMicros: 500 }
    const { container } = renderTile()
    expect(container.textContent).toContain('1,055')
    expect(container.textContent).not.toContain('left of')
    expect(container.textContent).not.toContain('Additional credits')
    expect(screen.getByText('Add credits')).toBeInTheDocument()
    expect(
      screen.getByText('Subscribe to use credits on Cloud.'),
    ).toBeInTheDocument()
  })

  it('keeps add-credits available on local without an active subscription', async () => {
    mockIsCloud.value = false
    state.canAccessSubscriptionFeatures = false
    state.balance = { amountMicros: 500 }
    renderTile()
    expect(screen.queryByText(/to use credits on Cloud/)).toBeNull()
    await userEvent.click(screen.getByText('Add credits'))
    expect(useBillingDialogs().showTopUpCreditsDialog).toHaveBeenCalledOnce()
  })

  it('keeps add-credits available on local for an unsubscribed team workspace', async () => {
    mockIsCloud.value = false
    state.canAccessSubscriptionFeatures = false
    state.isTeamPlan = true
    state.balance = { amountMicros: 500 }
    renderTile()
    await userEvent.click(screen.getByText('Add credits'))
    expect(useBillingDialogs().showTopUpCreditsDialog).toHaveBeenCalledOnce()
  })

  it('shows no depletion notice or in-use badge while monthly credits remain', () => {
    activeProSubscription()
    const { container } = renderTile()
    expect(container.textContent).not.toContain('Monthly credits are used up')
    expect(container.textContent).not.toContain("You're out of credits")
    expect(screen.queryByText('In use')).toBeNull()
  })

  it('flags spending of additional credits once the monthly allowance is depleted', () => {
    activeProSubscription()
    state.balance = {
      amountMicros: 300,
      cloudCreditBalanceMicros: 0,
      prepaidBalanceMicros: 300,
    }
    const { container } = renderTile()
    expect(container.textContent).toContain(
      'Monthly credits are used up. Refills Feb 20',
    )
    expect(container.textContent).toContain(
      "You're now spending additional credits.",
    )
    expect(screen.getByText('In use')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add credits' })).toHaveClass(
      'bg-muted',
      'hover:bg-accent',
    )
  })

  it('emphasizes add-credits when fully out of credits', () => {
    activeProSubscription()
    state.balance = {
      amountMicros: 0,
      cloudCreditBalanceMicros: 0,
      prepaidBalanceMicros: 0,
    }
    const { container } = renderTile()
    expect(container.textContent).toContain(
      "You're out of credits. Credits refill Feb 20",
    )
    expect(container.textContent).toContain(
      'Add more credits to continue generating.',
    )
    expect(screen.queryByText('In use')).toBeNull()
    expect(screen.getByRole('button', { name: 'Add credits' })).toHaveClass(
      'bg-foreground',
    )
  })

  it('shows a failed balance read as unavailable, not as 0 credits', () => {
    activeProSubscription()
    state.balance = null
    state.balanceReadFailed = true
    renderTile()
    expect(screen.getByTestId('credits-total-unavailable')).toHaveTextContent(
      '—',
    )
    expect(screen.getByText("Couldn't load your balance.")).toBeInTheDocument()
    expect(screen.queryByText('0')).not.toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.queryByText(/left of/)).not.toBeInTheDocument()
    expect(screen.queryByText('Additional credits')).not.toBeInTheDocument()
  })

  it('shows the balance once Try again reads it', async () => {
    activeProSubscription()
    const loaded = state.balance
    const readBalance = ref<Balance | null>(null)
    const readFailed = ref(true)
    const billing = useBillingContext()
    billing.balance = computed(() =>
      readBalance.value ? { currency: 'USD', ...readBalance.value } : null,
    )
    billing.balanceReadFailed = computed(() => readFailed.value)
    renderTile()
    vi.mocked(billing.fetchBalance).mockImplementation(async () => {
      readBalance.value = loaded
      readFailed.value = false
    })

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('1,055')).toBeInTheDocument()
    expect(
      screen.queryByText("Couldn't load your balance."),
    ).not.toBeInTheDocument()
  })

  it('tells a member who may not see the balance why it is missing, with no retry', () => {
    Object.assign(useBillingCapabilities(), {
      canViewWorkspaceUsage: computed(() =>
        receiveServerFact('can_view_workspace_usage', false),
      ),
    })
    activeProSubscription()
    state.balance = null
    renderTile()

    expect(screen.getByTestId('credits-total-unavailable')).toHaveTextContent(
      '—',
    )
    expect(
      screen.getByText(
        'Only workspace owners and workspace admins can see the balance.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Try again' }),
    ).not.toBeInTheDocument()
  })

  it('holds the balance behind a skeleton until the capability is known', () => {
    Object.assign(useBillingCapabilities(), {
      canViewWorkspaceUsage: computed(() =>
        receiveServerFact('can_view_workspace_usage', false),
      ),
      hasResolvedCapabilities: computed(() => false),
    })
    activeProSubscription()
    renderTile()

    expect(
      screen.queryByTestId('credits-total-unavailable'),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(
        'Only workspace owners and workspace admins can see the balance.',
      ),
    ).not.toBeInTheDocument()
  })

  it('shows a hidden member no credit figures on an inactive plan', () => {
    Object.assign(useBillingCapabilities(), {
      canViewWorkspaceUsage: computed(() =>
        receiveServerFact('can_view_workspace_usage', false),
      ),
    })
    activeProSubscription()
    state.balance = null
    const { container } = renderTile({ inactivePlan: true })

    expect(screen.getByTestId('credits-total-unavailable')).toBeInTheDocument()
    expect(container.textContent).not.toContain('Additional credits')
  })

  it('does not report an unread balance as failed before any read failed', () => {
    activeProSubscription()
    state.balance = null
    renderTile()
    expect(
      screen.queryByTestId('credits-total-unavailable'),
    ).not.toBeInTheDocument()
  })

  it('shows a failed balance read as unavailable in the zero state too', () => {
    activeProSubscription()
    state.balance = null
    state.balanceReadFailed = true
    renderTile({ zeroState: true })
    expect(screen.getByTestId('credits-total-unavailable')).toHaveTextContent(
      '—',
    )
  })

  it('does not tell an inactive plan its credits ended when the read failed', () => {
    activeProSubscription()
    state.balance = null
    state.balanceReadFailed = true
    renderTile({ inactivePlan: true })
    expect(screen.getByTestId('credits-total-unavailable')).toBeInTheDocument()
    expect(
      screen.queryByText('Reactivate your plan to use these credits'),
    ).not.toBeInTheDocument()
  })

  it('keeps the skeleton, not the unavailable state, while the balance loads', () => {
    activeProSubscription()
    state.balance = null
    state.balanceReadFailed = true
    state.isLoading = true
    renderTile()
    expect(
      screen.queryByTestId('credits-total-unavailable'),
    ).not.toBeInTheDocument()
  })

  it('keeps a known zero balance as 0', () => {
    activeProSubscription()
    state.balance = {
      amountMicros: 0,
      cloudCreditBalanceMicros: 0,
      prepaidBalanceMicros: 0,
    }
    renderTile()
    expect(
      screen.queryByTestId('credits-total-unavailable'),
    ).not.toBeInTheDocument()
    expect(screen.getAllByText('0').length).toBeGreaterThan(0)
  })

  it('suppresses the depletion notice until the balance has loaded', () => {
    activeProSubscription()
    state.balance = null
    state.isLoading = true
    const { container } = renderTile()
    expect(container.textContent).not.toContain('Monthly credits are used up')
    expect(container.textContent).not.toContain("You're out of credits")
  })

  it('routes add-credits through telemetry + the top-up dialog', async () => {
    activeProSubscription()
    renderTile()
    await userEvent.click(screen.getByText('Add credits'))
    expect(
      useTelemetry()?.trackAddApiCreditButtonClicked,
    ).toHaveBeenCalledOnce()
    expect(
      useBillingDialogs().showTopUpCreditsDialog,
    ).toHaveBeenCalledExactlyOnceWith({ source: 'settings_billing_panel' })
  })

  it.for([
    {
      plan: 'active',
      canAccess: true,
      status: 'active',
      canTopUp: true,
      note: null,
    },
    {
      plan: 'active',
      canAccess: true,
      status: 'active',
      canTopUp: false,
      note: null,
    },
    {
      plan: 'none',
      canAccess: false,
      status: null,
      canTopUp: true,
      note: 'Subscribe to use credits on Cloud.',
    },
    {
      plan: 'none',
      canAccess: false,
      status: null,
      canTopUp: false,
      note: null,
    },
    {
      plan: 'ended',
      canAccess: false,
      status: 'ended',
      canTopUp: true,
      note: 'Resubscribe to use credits on Cloud.',
    },
    {
      plan: 'ended',
      canAccess: false,
      status: 'ended',
      canTopUp: false,
      note: null,
    },
  ] as const)(
    'renders add-credits and the note from can_top_up=$canTopUp on a $plan plan',
    ({ canAccess, status, canTopUp, note }) => {
      state.canAccessSubscriptionFeatures = canAccess
      state.subscriptionStatus = status
      state.balance = { amountMicros: 500 }
      useBillingCapabilities().canTopUp = computed(() => canTopUp)
      useBillingCapabilities().canSubscribeSelfServe = computed(() => true)
      renderTile()

      expect(screen.queryByText('Add credits') !== null).toBe(canTopUp)
      expect(screen.queryByText(/to use credits on Cloud/)?.textContent).toBe(
        note ?? undefined,
      )
    },
  )

  it('keeps offering add-credits on the free tier for non-cloud distributions', () => {
    mockIsCloud.value = false
    activeProSubscription()
    state.tier = 'FREE'
    renderTile()
    expect(screen.queryByText(/to use credits on Cloud/)).toBeNull()
    expect(screen.getByText('Add credits')).toBeInTheDocument()
  })

  it('uses the fail-open capability fallback before the billing type loads', () => {
    activeProSubscription()
    renderTile()
    expect(screen.getByText('Add credits')).toBeInTheDocument()
  })

  it('refreshes balance and status from the facade on mount and on demand', async () => {
    activeProSubscription()
    renderTile()
    expect(useBillingContext().fetchBalance).toHaveBeenCalledOnce()
    expect(useBillingContext().fetchStatus).toHaveBeenCalledOnce()
    await userEvent.click(
      screen.getByRole('button', { name: 'Refresh credits' }),
    )
    expect(useBillingContext().fetchBalance).toHaveBeenCalledTimes(2)
    expect(useBillingContext().fetchStatus).toHaveBeenCalledTimes(2)
  })

  it('keeps refreshing on focus until a pending top-up is confirmed', async () => {
    activeProSubscription()
    localStorage.setItem('pending_topup_timestamp', Date.now().toString())
    renderTile()

    window.dispatchEvent(new Event('focus'))
    await waitFor(() =>
      expect(useBillingContext().fetchBalance).toHaveBeenCalledTimes(2),
    )

    window.dispatchEvent(new Event('focus'))
    await waitFor(() =>
      expect(useBillingContext().fetchBalance).toHaveBeenCalledTimes(3),
    )
    expect(useBillingContext().fetchStatus).toHaveBeenCalledTimes(3)
    expect(localStorage.getItem('pending_topup_timestamp')).not.toBeNull()
  })

  it('runs a trailing refresh when focus returns during an active refresh', async () => {
    activeProSubscription()
    renderTile()
    await waitFor(() =>
      expect(useBillingContext().fetchBalance).toHaveBeenCalledOnce(),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    vi.clearAllMocks()

    const balanceRefresh = createDeferred()
    const statusRefresh = createDeferred()
    vi.mocked(useBillingContext().fetchBalance)
      .mockImplementationOnce(() => balanceRefresh.promise)
      .mockResolvedValue(undefined)
    vi.mocked(useBillingContext().fetchStatus)
      .mockImplementationOnce(() => statusRefresh.promise)
      .mockResolvedValue(undefined)
    localStorage.setItem('pending_topup_timestamp', Date.now().toString())

    window.dispatchEvent(new Event('focus'))
    await waitFor(() =>
      expect(useBillingContext().fetchBalance).toHaveBeenCalledOnce(),
    )
    window.dispatchEvent(new Event('focus'))
    expect(useBillingContext().fetchBalance).toHaveBeenCalledOnce()

    balanceRefresh.resolve()
    statusRefresh.resolve()

    await waitFor(() =>
      expect(useBillingContext().fetchBalance).toHaveBeenCalledTimes(2),
    )
    expect(useBillingContext().fetchStatus).toHaveBeenCalledTimes(2)
    expect(readWorkspaceBillingEvents).toHaveBeenCalledTimes(2)
  })

  it('waits for a failed refresh to settle before its trailing refresh', async () => {
    activeProSubscription()
    renderTile()
    await waitFor(() =>
      expect(useBillingContext().fetchBalance).toHaveBeenCalledOnce(),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    vi.clearAllMocks()

    const statusRefresh = createDeferred()
    vi.mocked(useBillingContext().fetchBalance)
      .mockRejectedValueOnce(new Error('balance unavailable'))
      .mockResolvedValue(undefined)
    vi.mocked(useBillingContext().fetchStatus)
      .mockImplementationOnce(() => statusRefresh.promise)
      .mockResolvedValue(undefined)
    localStorage.setItem('pending_topup_timestamp', Date.now().toString())

    window.dispatchEvent(new Event('focus'))
    await waitFor(() =>
      expect(useBillingContext().fetchBalance).toHaveBeenCalledOnce(),
    )
    window.dispatchEvent(new Event('focus'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(useBillingContext().fetchBalance).toHaveBeenCalledOnce()

    statusRefresh.resolve()

    await waitFor(() =>
      expect(useBillingContext().fetchBalance).toHaveBeenCalledTimes(2),
    )
    expect(useBillingContext().fetchStatus).toHaveBeenCalledTimes(2)
    expect(readWorkspaceBillingEvents).toHaveBeenCalledOnce()
  })

  it('clears a confirmed top-up before the next focus', async () => {
    activeProSubscription()
    localStorage.setItem('pending_topup_timestamp', Date.now().toString())
    const events = [
      {
        event_type: 'credit_added',
        createdAt: new Date(Date.now() + 1000).toISOString(),
      },
    ]
    vi.mocked(readWorkspaceBillingEvents).mockResolvedValueOnce(
      eventsPage(events),
    )

    renderTile()

    await waitFor(() =>
      expect(localStorage.getItem('pending_topup_timestamp')).toBeNull(),
    )
    expect(useTelemetry()?.trackApiCreditTopupSucceeded).toHaveBeenCalled()
    vi.clearAllMocks()

    window.dispatchEvent(new Event('focus'))

    await waitFor(() =>
      expect(useBillingContext().fetchBalance).not.toHaveBeenCalled(),
    )
    expect(readWorkspaceBillingEvents).not.toHaveBeenCalled()
  })

  it('drops a reply that lands after the active workspace changed', async () => {
    activeProSubscription()
    workspaceIdentity.activeWorkspaceId = 'ws-1'
    localStorage.setItem('pending_topup_timestamp', Date.now().toString())
    let resolveReply!: (
      value: Awaited<ReturnType<typeof readWorkspaceBillingEvents>>,
    ) => void
    const reply = new Promise<
      Awaited<ReturnType<typeof readWorkspaceBillingEvents>>
    >((resolve) => {
      resolveReply = resolve
    })
    vi.mocked(readWorkspaceBillingEvents).mockReturnValueOnce(reply)

    renderTile()
    await waitFor(() => expect(readWorkspaceBillingEvents).toHaveBeenCalled())
    workspaceIdentity.activeWorkspaceId = 'ws-2'
    resolveReply(
      eventsPage([
        {
          event_type: 'topup_completed',
          createdAt: new Date(Date.now() + 1000).toISOString(),
        },
      ]),
    )
    await reply

    expect(localStorage.getItem('pending_topup_timestamp')).not.toBeNull()
    expect(useTelemetry()?.trackApiCreditTopupSucceeded).not.toHaveBeenCalled()
  })

  it('closes a confirmed top-up with one succeeded event measured from its start', async () => {
    const confirmedAtMs = Date.parse('2024-06-15T12:30:00Z')
    vi.spyOn(Date, 'now').mockReturnValue(confirmedAtMs)
    activeProSubscription()
    localStorage.setItem(
      'pending_topup_timestamp',
      String(confirmedAtMs - 90_000),
    )
    vi.mocked(readWorkspaceBillingEvents).mockResolvedValueOnce(
      eventsPage([
        {
          event_type: 'credit_added',
          createdAt: new Date(confirmedAtMs - 1000).toISOString(),
        },
      ]),
    )

    renderTile()

    await waitFor(() =>
      expect(localStorage.getItem('pending_topup_timestamp')).toBeNull(),
    )
    const telemetry = useTelemetry()
    assert.exists(telemetry)
    expect(vi.mocked(telemetry.trackBillingEvent).mock.calls).toEqual([
      [
        {
          operation: 'topup',
          stage: 'succeeded',
          outcome: 'success',
          duration_ms: 90_000,
        },
      ],
    ])
  })

  it('refreshes and reconciles a pending top-up when telemetry is unavailable', async () => {
    activeProSubscription()
    const telemetry = useTelemetry()
    assert.exists(telemetry, 'Expected telemetry mock')
    state.telemetryUnavailable = true
    localStorage.setItem('pending_topup_timestamp', Date.now().toString())
    const events = [
      {
        event_type: 'credit_added',
        createdAt: new Date(Date.now() + 1000).toISOString(),
      },
    ]
    vi.mocked(readWorkspaceBillingEvents).mockResolvedValueOnce(
      eventsPage(events),
    )

    renderTile()

    await waitFor(() =>
      expect(localStorage.getItem('pending_topup_timestamp')).toBeNull(),
    )
    expect(useBillingContext().fetchBalance).toHaveBeenCalled()
    expect(telemetry.trackApiCreditTopupSucceeded).not.toHaveBeenCalled()
  })

  it('retries completion reconciliation after a request failure', async () => {
    activeProSubscription()
    localStorage.setItem('pending_topup_timestamp', Date.now().toString())
    const retryEvents = [
      {
        event_type: 'credit_added',
        createdAt: new Date(Date.now() + 1000).toISOString(),
      },
    ]
    vi.mocked(readWorkspaceBillingEvents)
      .mockRejectedValueOnce(new Error('events unavailable'))
      .mockResolvedValueOnce(eventsPage(retryEvents))

    renderTile()
    await waitFor(() =>
      expect(useErrorHandling().toastErrorHandler).toHaveBeenCalledWith(
        new Error('events unavailable'),
      ),
    )
    expect(localStorage.getItem('pending_topup_timestamp')).not.toBeNull()

    window.dispatchEvent(new Event('focus'))

    await waitFor(() =>
      expect(localStorage.getItem('pending_topup_timestamp')).toBeNull(),
    )
    expect(readWorkspaceBillingEvents).toHaveBeenCalledTimes(2)
  })

  it('keeps a pending top-up and reads no events while routing is unknown', async () => {
    activeProSubscription()
    useBillingRouting().shouldUseWorkspaceBilling = computed(() => false)
    localStorage.setItem('pending_topup_timestamp', Date.now().toString())

    renderTile()

    await waitFor(() =>
      expect(useBillingContext().fetchBalance).toHaveBeenCalled(),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(readWorkspaceBillingEvents).not.toHaveBeenCalled()
    expect(localStorage.getItem('pending_topup_timestamp')).not.toBeNull()
  })

  it('reconciles a pending top-up once routing becomes known', async () => {
    activeProSubscription()
    const workspaceBilling = ref(false)
    useBillingRouting().shouldUseWorkspaceBilling = computed(
      () => workspaceBilling.value,
    )
    localStorage.setItem('pending_topup_timestamp', Date.now().toString())
    vi.mocked(readWorkspaceBillingEvents).mockResolvedValueOnce(
      eventsPage([
        {
          event_type: 'topup_completed',
          createdAt: new Date(Date.now() + 1000).toISOString(),
        },
      ]),
    )

    renderTile()
    await waitFor(() =>
      expect(useBillingContext().fetchBalance).toHaveBeenCalled(),
    )
    expect(readWorkspaceBillingEvents).not.toHaveBeenCalled()

    workspaceBilling.value = true

    await waitFor(() =>
      expect(localStorage.getItem('pending_topup_timestamp')).toBeNull(),
    )
  })

  it('surfaces a failure toast when a refresh rejects', async () => {
    activeProSubscription()
    const failure = new Error('network down')
    vi.mocked(useBillingContext().fetchBalance).mockRejectedValueOnce(failure)
    renderTile()
    await waitFor(() =>
      expect(useErrorHandling().toastErrorHandler).toHaveBeenCalledWith(
        failure,
      ),
    )
  })

  it('starts the Add credits auto top-up reads before Add credits is clicked', () => {
    renderTile()

    expect(usePrefetchAddCreditsAutoTopUpOffer).toHaveBeenCalledOnce()
  })
})
