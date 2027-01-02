import type {
  BillingStatus,
  BillingStatusResponse,
  Plan,
  PreviewSubscribeResponse,
} from '@comfyorg/billing-core'
import { useTelemetry } from '@comfyorg/telemetry'
import type { PaymentIntentSource } from '@comfyorg/telemetry/types'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, reactive, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { stubFirebaseAuthHarness } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import SubscriptionRequiredDialogContentUnified from '@/platform/billing/components/SubscriptionRequiredDialogContentUnified.vue'
import SubscriptionRequiredDialogContentWorkspace from '@/platform/billing/components/SubscriptionRequiredDialogContentWorkspace.vue'
import type { SubscriptionCheckoutSelection } from '@/platform/billing/composables/types'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import type { BillingReadRail } from '@/platform/billing/composables/useBillingReadRail'
import {
  isUnsettled,
  needsCustomerAttention,
} from '@/platform/billing/customerAttention'
import type { BillingOperationRecordView } from '@/platform/billing/sdk/operationRecordView'
import type {
  SettledSubscribeResponse,
  SubscriptionRailOutcome,
} from '@/platform/billing/sdk/subscriptionOperationView'
import { useBillingOperationStore } from '@/platform/billing/stores/billingOperationStore'
import { provideBillingDialogs } from '@/platform/billing/subscription/composables/billingDialogsAccess'
import {
  clearCheckoutJourney,
  getActiveCheckoutJourney,
  resolveCheckoutJourney,
} from '@/platform/billing/utils/checkoutJourney'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import { billingOperation } from './billingOperationTestUtils'
import type { BillingOperation } from './billingOperationTestUtils'
import {
  findPlanSlug,
  useSubscriptionCheckout,
} from './useSubscriptionCheckout'

vi.mock(import('firebase/auth'), { spy: true })

beforeEach(() => {
  stubFirebaseAuthHarness()
})

function makeStandardYearly(): Plan {
  return {
    slug: 'standard-yearly',
    tier: 'STANDARD',
    duration: 'ANNUAL',
    price_cents: 1600,
    credits_cents: 4200,
    max_seats: 1,
    action: 'subscribe',
    availability: { available: true },
    seat_summary: {
      seat_count: 1,
      total_cost_cents: 1600,
      total_credits_cents: 4200,
    },
  }
}

function makeCreatorMonthly(): Plan {
  return {
    slug: 'creator-monthly',
    tier: 'CREATOR',
    duration: 'MONTHLY',
    price_cents: 3500,
    credits_cents: 7400,
    max_seats: 5,
    action: 'subscribe',
    availability: { available: true },
    seat_summary: {
      seat_count: 1,
      total_cost_cents: 3500,
      total_credits_cents: 7400,
    },
  }
}

function allPlans(): Plan[] {
  return [makeStandardYearly(), makeCreatorMonthly()]
}

function errorWithCode(code: string, message = 'error') {
  return Object.assign(new Error(message), { code })
}

interface ReactivationPreviewPlanInput {
  slug: string
  tier: PreviewSubscribeResponse['new_plan']['tier']
  duration: PreviewSubscribeResponse['new_plan']['duration']
  priceCents: number
  creditsCents: number
  periodEnd: string
}

interface ReactivationPreviewInput {
  effectiveAt: string
  costTodayCents: number
  costNextPeriodCents: number
  creditsTodayCents: number
  creditsNextPeriodCents: number
  currentPlan: ReactivationPreviewPlanInput
  newPlan: ReactivationPreviewPlanInput
}

function makeReactivationAuthorityPreview({
  effectiveAt,
  costTodayCents,
  costNextPeriodCents,
  creditsTodayCents,
  creditsNextPeriodCents,
  currentPlan,
  newPlan,
}: ReactivationPreviewInput): PreviewSubscribeResponse {
  const makePlan = ({
    slug,
    tier,
    duration,
    priceCents,
    creditsCents,
    periodEnd,
  }: ReactivationPreviewPlanInput): PreviewSubscribeResponse['new_plan'] => ({
    slug,
    tier,
    duration,
    price_cents: priceCents,
    credits_cents: creditsCents,
    period_end: periodEnd,
    seat_summary: {
      seat_count: 1,
      total_cost_cents: priceCents,
      total_credits_cents: creditsCents,
    },
  })

  return {
    allowed: true,
    transition_type: 'upgrade',
    effective_at: effectiveAt,
    is_immediate: true,
    cost_today_cents: costTodayCents,
    cost_next_period_cents: costNextPeriodCents,
    credits_today_cents: creditsTodayCents,
    credits_next_period_cents: creditsNextPeriodCents,
    proration_at: '2026-07-30T00:00:00Z',
    requires_reactivation_confirmation: true,
    current_plan: makePlan(currentPlan),
    new_plan: makePlan(newPlan),
  }
}

beforeEach(() => {
  vi.mocked(useBillingOperationStore().startOperation).mockResolvedValue(
    billingOperation(),
  )
  vi.mocked(useBillingOperationStore().getOperation).mockReturnValue(undefined)
})

describe('findPlanSlug', () => {
  it('finds an annual plan by tier key and yearly billing cycle', () => {
    expect(findPlanSlug(allPlans(), 'standard', 'yearly')).toBe(
      'standard-yearly',
    )
  })

  it('finds a monthly plan by tier key and monthly billing cycle', () => {
    expect(findPlanSlug(allPlans(), 'creator', 'monthly')).toBe(
      'creator-monthly',
    )
  })

  it('returns null when no plan matches', () => {
    expect(findPlanSlug(allPlans(), 'standard', 'monthly')).toBeNull()
  })

  it('returns null for empty plans', () => {
    expect(findPlanSlug([], 'standard', 'yearly')).toBeNull()
  })
})

const {
  mockSubscribe,
  mockPreviewSubscribe,
  mockFetchPlans,
  mockFetchStatus,
  mockFetchBalance,
  mockOpen,
  mockGetBillingStatus,
  mockGetPaymentPortalUrl,
  mockReportError,
  mockPlans,
  mockResubscribe,
  mockShowDowngradeToPersonalDialog,
  mockIsTeamPlan,
  mockShouldUseWorkspaceBilling,
  mockPermissions,
  mockCanReactivatePlan,
  mockSubscription,
  mockBillingStatus,
  mockSubscriptionRail,
  mockOpenHostedBillingTab,
} = vi.hoisted(() => {
  return {
    mockSubscribe: vi.fn(),
    mockPreviewSubscribe: vi.fn(),
    mockFetchPlans: vi.fn(),
    mockFetchStatus: vi.fn(),
    mockFetchBalance: vi.fn(),
    mockOpen: vi.fn(),
    mockGetBillingStatus: vi.fn(),
    mockGetPaymentPortalUrl: vi.fn(),
    mockReportError: vi.fn(),
    mockPlans: { value: [] as Plan[] },
    mockResubscribe: vi.fn(),
    mockShowDowngradeToPersonalDialog: vi.fn(),
    mockIsTeamPlan: { value: false },
    mockShouldUseWorkspaceBilling: { value: true },
    mockPermissions: {
      value: {
        canManageSubscription: true,
        canManageSubscriptionLifecycle: true,
        canDowngradeToPersonal: true,
      },
    },
    mockCanReactivatePlan: { value: true },
    mockSubscription: {
      value: null as {
        isCancelled: boolean
      } | null,
    },
    mockBillingStatus: { value: null as BillingStatus | null },
    mockSubscriptionRail: {
      value: null as SubscriptionRailStub | null,
    },
    mockOpenHostedBillingTab: vi.fn(() => false),
  }
})

vi.mock<unknown>(import('@/platform/billing/openHostedBillingTab'), () => ({
  openHostedBillingTab: mockOpenHostedBillingTab,
}))

/** The reads the checkout takes off the rail, as the store answers them. */
interface SubscriptionRailStub {
  subscriptionActionUrl: string | null
  subscriptionRouteAvailable: boolean
  subscriptionActionOperation?: RailOperation
  unsettledSubscriptionOperation?: RailOperation
  getOperation: (opId: string) => RailOperation | undefined
  openPaymentPortal?: (
    returnUrl: string,
  ) => Promise<SubscriptionRailOutcome<string>>
  cancelOperation?: (opId: string) => Promise<SubscriptionRailOutcome>
}

/**
 * A rail that holds nothing unless the row says otherwise. `getOperation` is
 * never optional on the real rail, and a rail that answers `undefined` for an
 * operation the legacy transport issued is the case the 404 fallback turns on.
 */
function railStub(
  overrides: Partial<SubscriptionRailStub> = {},
): SubscriptionRailStub {
  return {
    subscriptionActionUrl: null,
    subscriptionRouteAvailable: true,
    getOperation: () => undefined,
    ...overrides,
  }
}

/**
 * The rail hands back the production record, so the stub uses it rather than a
 * widened copy — a fixture cannot then encode a state the real projection
 * could never produce.
 */
type RailOperation = BillingOperationRecordView

async function previewSubscribe(...args: unknown[]) {
  const response = await mockPreviewSubscribe(...args)
  const reactivationDescriptor = Object.getOwnPropertyDescriptor(
    response,
    'requires_reactivation_confirmation',
  )
  if (
    !response.allowed ||
    (reactivationDescriptor?.enumerable &&
      response.requires_reactivation_confirmation !== undefined)
  ) {
    return response
  }
  Object.defineProperty(response, 'requires_reactivation_confirmation', {
    configurable: true,
    value: mockSubscription.value?.isCancelled ?? false,
  })
  return response
}

vi.mock<unknown>(
  import('@/platform/billing/composables/useBillingContext'),
  () => ({
    useBillingContext: () => ({
      subscribe: mockSubscribe,
      previewSubscribe,
      plans: mockPlans,
      fetchPlans: mockFetchPlans,
      fetchStatus: mockFetchStatus,
      fetchBalance: mockFetchBalance,
      isTeamPlan: computed(() => mockIsTeamPlan.value),
      resubscribe: mockResubscribe,
      subscription: computed(() => mockSubscription.value),
      billingStatus: {
        get value() {
          return mockBillingStatus.value
        },
      },
    }),
  }),
)

vi.mock<unknown>(
  import('@/platform/billing/composables/useBillingRouting'),
  () => ({
    useBillingRouting: () => ({
      shouldUseWorkspaceBilling: computed(
        () => mockShouldUseWorkspaceBilling.value,
      ),
    }),
  }),
)

vi.mock<unknown>(import('@/platform/billing/composables/useBillingUI'), () => ({
  useBillingUI: () => ({
    permissions: {
      get value() {
        return mockPermissions.value
      },
    },
    canReactivatePlan: {
      get value() {
        return mockCanReactivatePlan.value
      },
    },
  }),
}))

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true,
  isDesktop: false,
}))

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

vi.mock<unknown>(
  import('@/platform/billing/composables/useBillingDialogs'),
  () => ({
    useBillingDialogs: () => ({
      showDowngradeToPersonalDialog: mockShowDowngradeToPersonalDialog,
    }),
  }),
)

provideBillingDialogs(() => ({
  showSubscriptionRequiredDialog: vi.fn(),
  showDowngradeToPersonalDialog: mockShowDowngradeToPersonalDialog,
  showTopUpCreditsDialog: vi.fn(),
}))

vi.mock<unknown>(import('@/platform/billing/api/billingApi'), () => ({
  billingApi: {
    resubscribe: mockResubscribe,
    getBillingStatus: mockGetBillingStatus,
    getPaymentPortalUrl: mockGetPaymentPortalUrl,
  },
  WorkspaceApiError: class WorkspaceApiError extends Error {
    constructor(
      message: string,
      public readonly status?: number,
      public readonly code?: string,
    ) {
      super(message)
      this.name = 'WorkspaceApiError'
    }
  },
}))

vi.mock<unknown>(
  import('@/platform/billing/composables/useSubscriptionRail'),
  () => ({ useSubscriptionRail: () => mockSubscriptionRail.value }),
)

type ReadRail = Pick<BillingReadRail, 'readStatus'>

/** Null is the legacy client; a rail is what the SDK store would hand back. */
const railState = vi.hoisted(() => ({
  rail: null as Partial<ReadRail> | null,
}))
vi.mock<unknown>(
  import('@/platform/billing/composables/useBillingReadRail'),
  () => ({
    useBillingReadRail: () => railState.rail,
    provideBillingSdkStore: () => {},
  }),
)

vi.mock(import('@/config/comfyApi'), () => ({
  getComfyPlatformBaseUrl: () => 'https://platform.comfy.org',
}))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError,
}))

function latestPaymentRecoveryAction() {
  const toast = useToast().toasts.at(-1)
  assert(toast?.kind === 'warning' && toast.actions[0])
  return toast.actions[0].onClick
}

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: { error: 'Error', warning: 'Warning' },
      subscription: {
        planLoadErrorRetry: 'Try again',
        planNotAvailable: 'This plan is not available',
        resubscribeSuccess: 'Subscription restored',
        subscribeFailed: 'Subscription failed',
        unableToSubscribe: 'Unable to subscribe',
        tiers: {
          standard: { name: 'Standard' },
          creator: { name: 'Creator' },
        },
        teamPlan: {
          name: 'Team plan',
          unavailable: 'Team plan unavailable',
        },
        preview: {
          paymentPopupBlocked: 'Payment popup blocked',
          stripeUnavailable: 'Stripe unavailable',
          reactivation: {
            amountChanged: 'Reactivation amount changed',
            confirmationRequired: 'Reactivation confirmation required',
            unavailable: 'Reactivation unavailable',
          },
        },
      },
      billingOperation: {
        subscriptionSuccess: 'Subscription updated',
      },
      toastMessages: {
        failedToAccessBillingPortal: 'Billing portal unavailable',
        invalidBillingPortalUrl: 'Invalid billing portal URL',
      },
    },
  },
})

describe('useSubscriptionCheckout', () => {
  const emit = vi.fn<Parameters<typeof useSubscriptionCheckout>[0]>()

  function setup(
    paymentIntentSource?: PaymentIntentSource,
    tierPlanType: 'personal' | 'team' = 'personal',
  ) {
    return mountCheckout(paymentIntentSource, tierPlanType).checkout
  }

  function mountCheckout(
    paymentIntentSource?: PaymentIntentSource,
    tierPlanType: 'personal' | 'team' = 'personal',
  ) {
    let checkout!: ReturnType<typeof useSubscriptionCheckout>
    const { unmount } = render(
      {
        setup() {
          checkout = useSubscriptionCheckout(emit, paymentIntentSource, {
            tierPlanType,
          })
          return () => null
        },
      },
      { global: { plugins: [i18n] } },
    )
    return { checkout, unmount }
  }

  function activeJourneyId(): string {
    const journey = getActiveCheckoutJourney()
    assert.exists(journey)
    return journey.journey_id
  }

  function holdOperation(...held: Partial<BillingOperation>[]) {
    const store = useBillingOperationStore()
    store.operations = new Map(
      held
        .map(billingOperation)
        .map((operation) => [operation.opId, operation]),
    )
    vi.mocked(store.getOperation).mockImplementation((opId) =>
      store.operations.get(opId),
    )
  }

  function holdRailOperation(
    ...held: Pick<Partial<BillingOperation>, 'opId' | 'status' | 'phase'>[]
  ) {
    const operations = held.map(({ opId, status, phase }): RailOperation => ({
      opId: opId ?? 'op-1',
      kind: 'subscription',
      status: status ?? 'pending',
      workspaceId: 'workspace-1',
      actionUrl: null,
      phase: status && status !== 'pending' ? null : (phase ?? null),
      authenticationState:
        status === 'reconciliation_needed' ? 'reconciliation_needed' : null,
      isAuthenticating: false,
      canRetryAuthentication: false,
      errorMessage: null,
      cancelable: false,
    }))
    mockSubscriptionRail.value ??= reactive(railStub())
    Object.assign(mockSubscriptionRail.value, {
      subscriptionActionOperation: operations.find(needsCustomerAttention),
      unsettledSubscriptionOperation: operations.find(isUnsettled),
      getOperation: (opId: string) =>
        operations.find((operation) => operation.opId === opId),
    })
  }

  async function setupWithApprovedPreview(
    paymentIntentSource?: PaymentIntentSource,
  ) {
    holdOperation({ opId: 'op-parked', phase: 'awaiting_payment_method' })
    const checkout = await setup(paymentIntentSource)
    checkout.previewData.value = {
      allowed: true,
      transition_type: 'new_subscription',
      requires_reactivation_confirmation: false,
    } as PreviewSubscribeResponse
    return checkout
  }

  it('records selection intent even when the preview fails before payment', async () => {
    const checkout = await setup()
    mockPreviewSubscribe.mockRejectedValueOnce(new Error('preview unavailable'))
    await checkout.handleSubscribeClick({
      tierKey: 'standard',
      billingCycle: 'yearly',
    })
    expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
      operation: 'subscription_checkout',
      stage: 'intent',
      outcome: 'pending',
      tier: 'standard',
      cycle: 'yearly',
      payment_intent_source: undefined,
    })
    expect(mockSubscribe).not.toHaveBeenCalled()
  })

  it('does not record selection intent when capabilities block checkout', async () => {
    useBillingCapabilities().canSubscribeSelfServe = computed(() => false)
    useBillingCapabilities().canChangeSeats = computed(() => false)
    const checkout = await setup()
    await checkout.handleSubscribeClick({
      tierKey: 'standard',
      billingCycle: 'yearly',
    })
    expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalled()
    expect(mockPreviewSubscribe).not.toHaveBeenCalled()
  })

  async function submitRejectedPreview(code: string, message = 'error') {
    const checkout = await setup()
    mockPreviewSubscribe.mockRejectedValueOnce(errorWithCode(code, message))
    await checkout.handleSubscribeClick({
      tierKey: 'standard',
      billingCycle: 'yearly',
    })
    return checkout
  }

  beforeEach(() => {
    mockFetchStatus.mockResolvedValue(undefined)
    vi.mocked(useBillingOperationStore().startOperation).mockReset()
    mockOpenHostedBillingTab.mockReturnValue(false)
    railState.rail = null
    Object.assign(useBillingOperationStore(), {
      operations: new Map(),
      subscriptionActionOperation: undefined,
    })
    mockPlans.value = allPlans()
    mockFetchPlans.mockResolvedValue(undefined)
    mockPreviewSubscribe.mockResolvedValue({
      allowed: true,
      transition_type: 'upgrade',
      is_immediate: true,
      requires_reactivation_confirmation: false,
    })
    vi.mocked(useBillingOperationStore().startOperation).mockResolvedValue(
      billingOperation({
        status: 'succeeded',
        workspaceId: 'workspace-1',
      }),
    )
    vi.mocked(useBillingOperationStore().getOperation).mockReturnValue(
      undefined,
    )
    mockShowDowngradeToPersonalDialog.mockResolvedValue(null)
    Object.assign(useAuthStore(), { userId: 'user-1' })
    mockIsTeamPlan.value = false
    mockBillingStatus.value = null
    mockOpen.mockReturnValue({})
    mockGetBillingStatus.mockResolvedValue({ billing_status: 'paid' })
    mockGetPaymentPortalUrl.mockResolvedValue({
      url: 'https://billing.stripe.com/portal',
    })
    vi.stubGlobal('location', {
      href: 'https://app.test/subscribe?invite=secret#token',
      origin: 'https://app.test',
      pathname: '/subscribe',
    })
    vi.stubGlobal('open', mockOpen)
    mockShouldUseWorkspaceBilling.value = true
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'workspace-1' })
    mockPermissions.value = {
      canManageSubscription: true,
      canManageSubscriptionLifecycle: true,
      canDowngradeToPersonal: true,
    }
    useBillingCapabilities().canSubscribeSelfServe = computed(() => true)
    useBillingCapabilities().canReactivate = computed(() => true)
    useBillingCapabilities().canChangeSeats = computed(() => true)
    useBillingCapabilities().canDowngradeToPersonal = computed(() => true)
    mockCanReactivatePlan.value = true
    mockSubscription.value = null
    mockSubscriptionRail.value = null
    sessionStorage.clear()
    clearCheckoutJourney()
  })

  it.for([
    { planMode: 'personal', tierKey: 'standard', billingCycle: 'yearly' },
    {
      planMode: 'team',
      stop: { id: 'team_700', usd: 700, credits: 147700, discountedUsd: 665 },
      billingCycle: 'monthly',
      isChange: true,
    },
  ] as const)(
    'completes a cancelled $planMode plan change from the confirmation dialog',
    async (initialCheckout) => {
      mockSubscription.value = { isCancelled: true }
      mockPreviewSubscribe.mockResolvedValue({
        allowed: true,
        transition_type: 'upgrade',
        effective_at: '2026-10-27T00:00:00Z',
        is_immediate: true,
        cost_today_cents: 1500,
        cost_next_period_cents: 1600,
        credits_today_cents: 3150,
        credits_next_period_cents: 4200,
        requires_reactivation_confirmation: true,
        requires_reactivation_charge_confirmation: false,
        cancel_at: '2026-11-20T00:00:00Z',
        current_plan: {
          ...makeCreatorMonthly(),
          period_end: '2026-11-27T00:00:00Z',
        },
        new_plan: {
          ...makeStandardYearly(),
          period_end: '2027-10-27T00:00:00Z',
        },
      })
      mockSubscribe.mockResolvedValue({
        status: 'subscribed',
        billing_op_id: 'op-dialog-reactivation',
      })
      render(SubscriptionRequiredDialogContentUnified, {
        props: {
          onClose: vi.fn(),
          initialCheckout,
          paymentIntentSource: undefined,
        },
        global: {
          plugins: [i18n],
          stubs: {
            UnifiedPricingTable: true,
            SubscriptionSuccessWorkspace: {
              template: '<p>Plan change completed</p>',
            },
          },
        },
      })

      await userEvent.click(
        await screen.findByRole('button', {
          name: 'subscription.preview.reactivation.confirmButtonWithCharge',
        }),
      )

      expect(await screen.findByText('Plan change completed')).toBeVisible()
    },
  )

  describe('checkout journey instrumentation', () => {
    function journeyEvents() {
      return (
        vi.mocked(useTelemetry()?.trackCheckoutJourneyEvent)?.mock.calls ?? []
      ).map(([event]) => event)
    }

    function journeyPhases() {
      return journeyEvents().map((event) => event.phase)
    }

    it.for([
      { paymentIntentSource: 'agent_paywall', entrySource: 'agent_paywall' },
      { paymentIntentSource: undefined, entrySource: 'pricing' },
    ] as const)(
      'derives the $entrySource entry source from $paymentIntentSource',
      async ({ paymentIntentSource, entrySource }) => {
        const checkout = await setup(paymentIntentSource)

        await checkout.handleSubscribeClick({
          tierKey: 'standard',
          billingCycle: 'yearly',
        })

        expect(journeyEvents().map((event) => event.entry_source)).toEqual([
          entrySource,
          entrySource,
        ])
      },
    )

    it('keeps the source on the journey so an operation recovered after reload can report it', async () => {
      const checkout = await setup('upgrade_to_add_credits')

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(getActiveCheckoutJourney()).toMatchObject({
        entry_source: 'pricing',
        payment_intent_source: 'upgrade_to_add_credits',
      })
    })

    // Resume matches on actor, workspace, flow and intent — not source. An
    // abandoned pricing preview for the same plan would otherwise be resumed
    // by an agent-paywall entry and keep reporting `pricing`, so the agent's
    // purchase would be credited to the surface the user walked away from.
    it('does not inherit an abandoned journey entered from another source', async () => {
      // Seeded with the bare tier:cycle intent the rail used before it keyed
      // by source, so this is the record an abandoned pricing preview actually
      // leaves behind.
      resolveCheckoutJourney({
        actorUid: 'user-1',
        workspaceId: 'workspace-1',
        entryFlow: 'initial_subscription',
        entrySource: 'pricing',
        intent: 'standard:yearly',
        assignment: { status: 'unavailable' },
      })

      const checkout = await setup('agent_paywall')
      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(journeyEvents().map((event) => event.entry_source)).toEqual([
        'agent_paywall',
        'agent_paywall',
      ])
    })

    it('emits entered, submitted, and operation_linked across a subscribe', async () => {
      const checkout = await setup()

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-1',
      })
      await checkout.handleConfirmTransition()

      const phases = journeyPhases()
      expect(phases).toContain('entered')
      expect(phases).toContain('preview_ready')
      expect(phases.indexOf('entered')).toBeLessThan(
        phases.indexOf('submitted'),
      )
      expect(phases.indexOf('submitted')).toBeLessThan(
        phases.indexOf('operation_linked'),
      )

      const events = (
        vi.mocked(useTelemetry()?.trackCheckoutJourneyEvent)?.mock.calls ?? []
      ).map(([event]) => event)
      const opLinked = events.find(
        (event) => event.phase === 'operation_linked',
      )
      expect(opLinked).toMatchObject({
        billing_op_id: 'op-1',
        assignment_status: 'unavailable',
      })

      // Every phase must share one journey identity.
      const journeyIds = new Set(
        events.map((event) => event.checkout_journey_id),
      )
      expect(journeyIds.size).toBe(1)
    })

    it('emits preview_ready once per accepted quote revision', async () => {
      const quote = (version: number) => ({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        requires_reactivation_confirmation: false,
        quote_id: 'q1',
        quote_version: version,
      })
      // First revision, then the same revision again (suppressed), then a new
      // accepted revision (emitted): two preview_ready across three installs.
      mockPreviewSubscribe.mockResolvedValueOnce(quote(1))
      mockPreviewSubscribe.mockResolvedValueOnce(quote(1))
      mockPreviewSubscribe.mockResolvedValueOnce(quote(2))
      const checkout = await setup()

      for (let i = 0; i < 3; i++) {
        await checkout.handleSubscribeClick({
          tierKey: 'standard',
          billingCycle: 'yearly',
        })
      }

      const previews = journeyPhases().filter(
        (phase) => phase === 'preview_ready',
      )
      expect(previews).toHaveLength(2)
    })

    it('does not re-enter when the same journey resumes', async () => {
      const checkout = await setup()

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })
      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      const entered = journeyPhases().filter((phase) => phase === 'entered')
      expect(entered).toHaveLength(1)
    })

    it('does not link the operation to a journey that superseded the submitting one', async () => {
      const checkout = await setup()

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      mockSubscribe.mockImplementationOnce(async () => {
        // A different intent starts a new journey while the request is in flight.
        resolveCheckoutJourney({
          actorUid: 'user-1',
          workspaceId: 'ws-1',
          entryFlow: 'initial_subscription',
          entrySource: 'pricing',
          intent: 'creator:yearly',
          assignment: { status: 'unavailable' },
        })
        return { status: 'subscribed', billing_op_id: 'op-1' }
      })
      await checkout.handleConfirmTransition()

      const events = (
        vi.mocked(useTelemetry()?.trackCheckoutJourneyEvent)?.mock.calls ?? []
      ).map(([event]) => event)
      expect(events.some((event) => event.phase === 'operation_linked')).toBe(
        false,
      )
    })

    it('records a correlated preview failure with no operation id', async () => {
      await submitRejectedPreview('PREVIEW_FAILED')

      const events = (
        vi.mocked(useTelemetry()?.trackCheckoutJourneyEvent)?.mock.calls ?? []
      ).map(([event]) => event)
      const entered = events.find((event) => event.phase === 'entered')
      const failed = events.find((event) => event.phase === 'preview_failed')
      assert.exists(entered)
      assert.exists(failed)
      expect(events.some((event) => event.phase === 'operation_linked')).toBe(
        false,
      )
      // The failure must carry the entered journey's identity and no operation.
      expect(failed.checkout_journey_id).toBe(entered.checkout_journey_id)
      expect('billing_op_id' in failed).toBe(false)
    })

    describe('checkout exit', () => {
      function abandonedEvents() {
        return journeyEvents().filter((event) => event.phase === 'abandoned')
      }

      it.for([
        { exit: 'dialog_close', leave: (unmount: () => void) => unmount() },
        {
          exit: 'page_exit',
          leave: () => window.dispatchEvent(new Event('pagehide')),
        },
      ] as const)(
        'reports a $exit after the quote with no operation',
        async ({ exit, leave }) => {
          const { checkout, unmount } = mountCheckout()
          await checkout.handleSubscribeClick({
            tierKey: 'standard',
            billingCycle: 'yearly',
          })

          leave(unmount)

          expect(abandonedEvents()).toEqual([
            expect.objectContaining({
              checkout_journey_id: activeJourneyId(),
              entry_flow: 'initial_subscription',
              last_phase: 'preview_ready',
              exit,
            }),
          ])
        },
      )

      it('reports no exit when the dialog closes after the operation was linked', async () => {
        const { checkout, unmount } = mountCheckout()
        await checkout.handleSubscribeClick({
          tierKey: 'standard',
          billingCycle: 'yearly',
        })
        mockSubscribe.mockResolvedValueOnce({
          status: 'subscribed',
          billing_op_id: 'op-1',
        })
        await checkout.handleConfirmTransition()

        unmount()

        expect(journeyPhases()).toContain('operation_linked')
        expect(abandonedEvents()).toEqual([])
      })

      it('reports no exit when the dialog closes for the hosted checkout', async () => {
        mockOpenHostedBillingTab.mockReturnValue(true)
        const { checkout, unmount } = mountCheckout()
        await checkout.handleSubscribeClick({
          tierKey: 'standard',
          billingCycle: 'yearly',
        })

        unmount()

        expect(emit).toHaveBeenCalledWith('close', false)
        expect(abandonedEvents()).toEqual([])
      })

      it('reports a reopened journey again only after new progress', async () => {
        const first = mountCheckout()
        await first.checkout.handleSubscribeClick({
          tierKey: 'standard',
          billingCycle: 'yearly',
        })
        first.unmount()

        const idle = mountCheckout()
        idle.unmount()

        const resumed = mountCheckout()
        await resumed.checkout.handleSubscribeClick({
          tierKey: 'standard',
          billingCycle: 'yearly',
        })
        resumed.unmount()

        expect(
          abandonedEvents().map((event) => [
            event.checkout_journey_id,
            event.last_phase,
          ]),
        ).toEqual([
          [activeJourneyId(), 'preview_ready'],
          [activeJourneyId(), 'preview_ready'],
        ])
      })
    })
  })

  describe('handleSubscribeClick', () => {
    it('previews the plan once and submits with the platform return URLs', async () => {
      const checkout = await setup()

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-legacy',
      })

      await checkout.handleConfirmTransition()

      expect(mockPreviewSubscribe).toHaveBeenCalledOnce()
      expect(mockPreviewSubscribe).toHaveBeenCalledWith('standard-yearly')
      expect(mockSubscribe).toHaveBeenCalledWith(
        'standard-yearly',
        expect.objectContaining({
          returnUrl: 'https://platform.comfy.org/payment/success',
          cancelUrl: 'https://platform.comfy.org/payment/failed',
        }),
      )
    })

    it('transitions to preview on successful preview', async () => {
      const checkout = await setup()
      const preview = {
        allowed: true,
        transition_type: 'upgrade' as const,
        effective_at: '2025-01-01',
        is_immediate: true,
        cost_today_cents: 1600,
        cost_next_period_cents: 1600,
        credits_today_cents: 4200,
        credits_next_period_cents: 4200,
        new_plan: makeStandardYearly().seat_summary,
      }
      mockPreviewSubscribe.mockResolvedValueOnce(preview)

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(checkout.checkoutStep.value).toBe('preview')
      expect(checkout.previewData.value).toStrictEqual(preview)
      expect(mockSubscribe).not.toHaveBeenCalled()
    })

    it('subscribes after a failed plan-picker preview leaves no preview installed', async () => {
      mockSubscription.value = null
      mockPreviewSubscribe.mockRejectedValueOnce(
        errorWithCode('BILLING_UNAVAILABLE', 'Billing system unavailable'),
      )
      const checkout = await setup()

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(checkout.previewData.value).toBeNull()

      mockPreviewSubscribe.mockResolvedValue({
        allowed: true,
        transition_type: 'new_subscription',
        is_immediate: true,
      })

      await checkout.handleConfirmTransition()

      expect(mockSubscribe).toHaveBeenCalled()
    })

    it.for([
      {
        plan: 'Standard',
        choose: (checkout: ReturnType<typeof setup>) =>
          checkout.handleSubscribeClick({
            tierKey: 'standard',
            billingCycle: 'yearly',
          }),
        confirm: (checkout: ReturnType<typeof setup>) =>
          checkout.handleConfirmTransition(),
      },
      {
        plan: 'Team',
        choose: (checkout: ReturnType<typeof setup>) =>
          checkout.handleSubscribeTeamClick({
            stop: {
              id: 'team_700',
              usd: 700,
              credits: 147_700,
              discountedUsd: 665,
            },
            billingCycle: 'monthly',
          }),
        confirm: (checkout: ReturnType<typeof setup>) =>
          checkout.handleTeamSubscribe(),
      },
    ])(
      'sends a $plan change to Plans when the plan ended while it was being confirmed',
      async ({ choose, confirm }) => {
        const checkout = setup()
        await choose(checkout)
        expect(checkout.checkoutStep.value).toBe('preview')
        mockSubscribe.mockRejectedValueOnce(
          errorWithCode(
            'REACTIVATION_CONFIRMATION_REQUIRED',
            'Reactivate first',
          ),
        )
        mockPreviewSubscribe.mockResolvedValueOnce({
          allowed: true,
          transition_type: 'new_subscription',
          is_immediate: true,
          requires_reactivation_confirmation: false,
        })

        await confirm(checkout)

        expect(mockSubscribe).toHaveBeenCalledOnce()
        expect(checkout.signupPlansLink.value).not.toBeNull()
        expect(useToast().toasts).toEqual([])
      },
    )

    it('returns to confirmation without an error when a subscribe reactivation block stands', async () => {
      mockSubscription.value = { isCancelled: true }
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        requires_reactivation_confirmation: false,
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })
      const checkout = await setup()

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })
      mockSubscribe.mockRejectedValueOnce(
        errorWithCode('REACTIVATION_CONFIRMATION_REQUIRED', 'Reactivate first'),
      )
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        requires_reactivation_confirmation: true,
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })

      await checkout.handleConfirmTransition()

      expect(checkout.reactivationRequired.value).toBe(true)
      expect(useToast().toasts).not.toContainEqual(
        expect.objectContaining({ description: 'Reactivate first' }),
      )
    })

    it('shows error toast when preview is disallowed', async () => {
      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: false,
        reason: 'Not allowed',
      })

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(checkout.checkoutStep.value).toBe('pricing')
      expect(useToast().error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ description: 'Not allowed' }),
      )
    })

    it.for([
      ['SUBSCRIPTION_PAYMENT_REQUIRED', null],
      ['OUTSTANDING_PAYMENT_REQUIRED', null],
      ['TRANSITION_NOT_ALLOWED', 'payment_failed'],
      ['TRANSITION_NOT_ALLOWED', 'paused'],
    ] as const)(
      'routes %s previews to the billing portal when billing status is %s',
      async ([code, status]) => {
        if (status) {
          mockGetBillingStatus.mockResolvedValueOnce({ billing_status: status })
        }
        await submitRejectedPreview(code)
        expect(mockGetBillingStatus).toHaveBeenCalledTimes(status ? 1 : 0)
        expect(mockGetPaymentPortalUrl).toHaveBeenCalledWith(
          'https://app.test/subscribe',
        )
        expect(mockOpen).toHaveBeenCalledWith(
          'https://billing.stripe.com/portal',
          '_blank',
        )
        expect(globalThis.location.href).toBe(
          'https://app.test/subscribe?invite=secret#token',
        )
        expect(mockFetchStatus).not.toHaveBeenCalled()

        window.dispatchEvent(new Event('focus'))
        await vi.waitFor(() => expect(mockFetchStatus).toHaveBeenCalledOnce())
        window.dispatchEvent(new Event('focus'))
        expect(mockFetchStatus).toHaveBeenCalledOnce()
      },
    )

    it('re-reads capabilities when the user returns from the recovery portal', async () => {
      await submitRejectedPreview('OUTSTANDING_PAYMENT_REQUIRED')
      expect(useBillingCapabilities().refresh).not.toHaveBeenCalled()

      window.dispatchEvent(new Event('focus'))

      await vi.waitFor(() =>
        expect(useBillingCapabilities().refresh).toHaveBeenCalledOnce(),
      )
      expect(mockFetchStatus).toHaveBeenCalledOnce()
    })

    it('warns when the billing portal popup is blocked', async () => {
      mockOpen.mockReturnValueOnce(null)
      const checkout = await submitRejectedPreview(
        'SUBSCRIPTION_PAYMENT_REQUIRED',
      )

      expect(checkout.selectedTierKey.value).toBe('standard')
      expect(globalThis.location.href).toBe(
        'https://app.test/subscribe?invite=secret#token',
      )
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          actions: [{ label: 'Try again', onClick: expect.any(Function) }],
          description: 'Payment popup blocked',
          kind: 'warning',
          title: 'Warning',
        }),
      ])
    })

    describe('when the host renders the past-due notice', () => {
      function mountWithNotice(rendersNotice = true) {
        let checkout!: ReturnType<typeof useSubscriptionCheckout>
        render(
          {
            setup() {
              checkout = useSubscriptionCheckout(emit, undefined, {
                rendersPastDueNotice: () => rendersNotice,
              })
              return () => null
            },
          },
          { global: { plugins: [i18n] } },
        )
        return checkout
      }

      async function submitRejectedPreviewWithNotice(code: string) {
        const checkout = mountWithNotice()
        mockPreviewSubscribe.mockRejectedValueOnce(errorWithCode(code))
        await checkout.handleSubscribeClick({
          tierKey: 'standard',
          billingCycle: 'yearly',
        })
        return checkout
      }

      async function confirmRejectedSubscribe() {
        const checkout = mountWithNotice()
        await checkout.handleSubscribeClick({
          tierKey: 'standard',
          billingCycle: 'yearly',
        })
        expect(checkout.checkoutStep.value).toBe('preview')
        mockSubscribe.mockRejectedValueOnce(
          errorWithCode('OUTSTANDING_PAYMENT_REQUIRED'),
        )
        await checkout.handleConfirmTransition()
        return checkout
      }

      it('keeps the error toast for a refusal on the confirm step', async () => {
        mockGetPaymentPortalUrl.mockRejectedValueOnce(new Error('portal down'))
        const checkout = await confirmRejectedSubscribe()

        expect(checkout.outstandingPaymentRefusals.value).toBe(0)
        expect(useToast().error).toHaveBeenCalled()
      })

      it('keeps the popup-blocked toast for a refusal on the confirm step', async () => {
        mockOpen.mockReturnValueOnce(null)
        const checkout = await confirmRejectedSubscribe()

        expect(checkout.outstandingPaymentRefusals.value).toBe(0)
        expect(useToast().toasts).toEqual([
          expect.objectContaining({ kind: 'warning' }),
        ])
      })

      it('counts a typed refusal and skips the popup-blocked toast', async () => {
        mockOpen.mockReturnValueOnce(null)
        const checkout = await submitRejectedPreviewWithNotice(
          'OUTSTANDING_PAYMENT_REQUIRED',
        )

        expect(checkout.outstandingPaymentRefusals.value).toBe(1)
        expect(useToast().toasts).toEqual([])
      })

      it('counts a typed refusal and skips the error toast when the portal fails', async () => {
        mockGetPaymentPortalUrl.mockRejectedValueOnce(new Error('portal down'))
        const checkout = await submitRejectedPreviewWithNotice(
          'OUTSTANDING_PAYMENT_REQUIRED',
        )

        expect(checkout.outstandingPaymentRefusals.value).toBe(1)
        expect(useToast().error).not.toHaveBeenCalled()
      })

      it('keeps the toast when the host reports no owner action', async () => {
        const checkout = mountWithNotice(false)
        mockOpen.mockReturnValueOnce(null)
        mockPreviewSubscribe.mockRejectedValueOnce(
          errorWithCode('OUTSTANDING_PAYMENT_REQUIRED'),
        )
        await checkout.handleSubscribeClick({
          tierKey: 'standard',
          billingCycle: 'yearly',
        })

        expect(checkout.outstandingPaymentRefusals.value).toBe(1)
        expect(useToast().toasts).toEqual([
          expect.objectContaining({ kind: 'warning' }),
        ])
      })

      it('keeps the existing toast for other recovery codes', async () => {
        mockOpen.mockReturnValueOnce(null)
        const checkout = await submitRejectedPreviewWithNotice(
          'SUBSCRIPTION_PAYMENT_REQUIRED',
        )

        expect(checkout.outstandingPaymentRefusals.value).toBe(0)
        expect(useToast().toasts).toEqual([
          expect.objectContaining({ kind: 'warning' }),
        ])
      })

      it('still toasts on hosts without the notice', async () => {
        mockGetPaymentPortalUrl.mockRejectedValueOnce(new Error('portal down'))
        const checkout = await submitRejectedPreview(
          'OUTSTANDING_PAYMENT_REQUIRED',
        )

        expect(checkout.outstandingPaymentRefusals.value).toBe(1)
        expect(useToast().error).toHaveBeenCalled()
      })
    })

    it('opens the portal and arms the focus refresh when the retry action is clicked', async () => {
      mockOpen.mockReturnValueOnce(null)
      await submitRejectedPreview('SUBSCRIPTION_PAYMENT_REQUIRED')
      const onAction = latestPaymentRecoveryAction()

      mockOpen.mockReturnValueOnce({})
      onAction()

      expect(mockOpen).toHaveBeenLastCalledWith(
        'https://billing.stripe.com/portal',
        '_blank',
      )
      window.dispatchEvent(new Event('focus'))
      await vi.waitFor(() => expect(mockFetchStatus).toHaveBeenCalledOnce())
    })

    it('removes the retry toast when returning to pricing', async () => {
      mockOpen.mockReturnValueOnce(null)
      const checkout = await submitRejectedPreview(
        'SUBSCRIPTION_PAYMENT_REQUIRED',
      )
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          actions: [expect.any(Object)],
          kind: 'warning',
        }),
      ])

      checkout.handleBackToPricing()

      expect(useToast().toasts).toEqual([])
    })

    it('removes the retry toast when the checkout composable is disposed', async () => {
      mockOpen.mockReturnValueOnce(null)
      mockPreviewSubscribe.mockRejectedValueOnce(
        errorWithCode('SUBSCRIPTION_PAYMENT_REQUIRED', 'error'),
      )
      let checkout!: ReturnType<typeof useSubscriptionCheckout>
      const { unmount } = render(
        {
          setup() {
            checkout = useSubscriptionCheckout(emit)
            return () => null
          },
        },
        { global: { plugins: [i18n] } },
      )
      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          actions: [expect.any(Object)],
          kind: 'warning',
        }),
      ])

      unmount()

      expect(useToast().toasts).toEqual([])
    })

    it('refreshes status on return even after checkout is disposed', async () => {
      mockOpen.mockReturnValueOnce(null)
      mockPreviewSubscribe.mockRejectedValueOnce(
        errorWithCode('SUBSCRIPTION_PAYMENT_REQUIRED', 'error'),
      )
      let checkout!: ReturnType<typeof useSubscriptionCheckout>
      const { unmount } = render(
        {
          setup() {
            checkout = useSubscriptionCheckout(emit)
            return () => null
          },
        },
        { global: { plugins: [i18n] } },
      )
      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })
      const onAction = latestPaymentRecoveryAction()

      // Click retry (a real gesture opens the popup this time), then close
      // checkout — completing payment in that popup and returning must still
      // refresh status even though the checkout that armed this is gone.
      mockOpen.mockReturnValueOnce({})
      onAction()
      unmount()

      window.dispatchEvent(new Event('focus'))
      await vi.waitFor(() => expect(mockFetchStatus).toHaveBeenCalledOnce())
    })

    it('refreshes status on return after checkout is disposed when the portal opened first time', async () => {
      mockOpen.mockReturnValueOnce({})
      mockPreviewSubscribe.mockRejectedValueOnce(
        errorWithCode('SUBSCRIPTION_PAYMENT_REQUIRED', 'error'),
      )
      let checkout!: ReturnType<typeof useSubscriptionCheckout>
      const { unmount } = render(
        {
          setup() {
            checkout = useSubscriptionCheckout(emit)
            return () => null
          },
        },
        { global: { plugins: [i18n] } },
      )
      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })
      expect(mockOpen).toHaveBeenCalledOnce()
      unmount()

      window.dispatchEvent(new Event('focus'))
      await vi.waitFor(() => expect(mockFetchStatus).toHaveBeenCalledOnce())
    })

    it('keeps the original error path for non-payment transition failures', async () => {
      await submitRejectedPreview(
        'TRANSITION_NOT_ALLOWED',
        'Plan change is unavailable',
      )
      expect(mockGetPaymentPortalUrl).not.toHaveBeenCalled()
      expect(useToast().error).toHaveBeenCalledWith(
        'Error',
        expect.objectContaining({ description: 'Plan change is unavailable' }),
      )
    })

    it('shows the server guidance when payment recovery cannot open', async () => {
      const portalError = new Error('Portal unavailable')
      mockGetPaymentPortalUrl.mockRejectedValueOnce(portalError)
      await submitRejectedPreview(
        'SUBSCRIPTION_PAYMENT_REQUIRED',
        'Update your payment method before changing plans',
      )
      expect(mockReportError).toHaveBeenCalledWith(portalError, {
        surface: 'workspace',
        errorType: 'billing_portal_open_failure',
      })
      expect(globalThis.location.href).toBe(
        'https://app.test/subscribe?invite=secret#token',
      )
      expect(useToast().error).toHaveBeenCalledWith(
        'Error',
        expect.objectContaining({
          description: 'Update your payment method before changing plans',
        }),
      )
    })

    it('keeps the portal error for legacy transition recovery', async () => {
      mockGetBillingStatus.mockResolvedValueOnce({
        billing_status: 'payment_failed',
      })
      const portalError = new Error('Portal unavailable')
      mockGetPaymentPortalUrl.mockRejectedValueOnce(portalError)

      await submitRejectedPreview(
        'TRANSITION_NOT_ALLOWED',
        'Plan change is unavailable',
      )

      expect(mockReportError).toHaveBeenCalledWith(portalError, {
        surface: 'workspace',
        errorType: 'billing_portal_open_failure',
      })
      expect(useToast().error).toHaveBeenCalledWith(
        'Error',
        expect.objectContaining({ description: 'Portal unavailable' }),
      )
    })

    it('opens the Stripe custom-domain portal returned in production', async () => {
      const portalUrl =
        'https://checkout.comfy.org/p/session?secret=live_portal_session'
      mockGetPaymentPortalUrl.mockResolvedValueOnce({ url: portalUrl })

      await submitRejectedPreview('SUBSCRIPTION_PAYMENT_REQUIRED')

      expect(mockOpen).toHaveBeenCalledWith(portalUrl, '_blank')
    })

    it.for([
      undefined,
      '',
      'javascript:alert(1)',
      'https://billing.stripe.com.evil.test/portal',
      'https://checkout.comfy.org.evil.test/portal',
    ])('rejects an unsafe billing portal URL: %s', async (url) => {
      mockGetPaymentPortalUrl.mockResolvedValueOnce({ url })
      await submitRejectedPreview(
        'SUBSCRIPTION_PAYMENT_REQUIRED',
        'Update your payment method before changing plans',
      )
      // The load-bearing half of "rejected": a look-alike origin must not be
      // handed to a tab either. Asserting only the unchanged location and the
      // toast would still pass if the URL were opened alongside them.
      expect(mockOpen).not.toHaveBeenCalled()
      expect(globalThis.location.href).toBe(
        'https://app.test/subscribe?invite=secret#token',
      )
      expect(useToast().error).toHaveBeenCalledWith(
        'Error',
        expect.objectContaining({
          description: 'Update your payment method before changing plans',
        }),
      )
    })

    describe('payment recovery on the SDK rail', () => {
      const RAIL_PORTAL = 'https://billing.stripe.com/rail-portal'

      function railStatus(
        billing_status: BillingStatus,
      ): BillingStatusResponse {
        return {
          billing_status,
          ended_at: null,
          has_funds: true,
          is_active: true,
          max_seats: 1,
          occupied_seats: 1,
          scheduled_change: null,
          team_credit_stop: null,
        }
      }

      function readStatusOnRail(
        result: Awaited<ReturnType<ReadRail['readStatus']>>,
      ) {
        const readStatus = vi
          .fn<ReadRail['readStatus']>()
          .mockResolvedValue(result)
        railState.rail = { readStatus }
        return readStatus
      }

      function railPortal(outcome: SubscriptionRailOutcome<string>) {
        const openPaymentPortal = vi
          .fn<NonNullable<SubscriptionRailStub['openPaymentPortal']>>()
          .mockResolvedValue(outcome)
        mockSubscriptionRail.value = railStub({ openPaymentPortal })
        return openPaymentPortal
      }

      it('reads the second TRANSITION_NOT_ALLOWED check off the rail', async () => {
        const readStatus = readStatusOnRail({
          status: 'ok',
          value: railStatus('payment_failed'),
        })

        await submitRejectedPreview('TRANSITION_NOT_ALLOWED')

        expect(readStatus).toHaveBeenCalledOnce()
        expect(mockGetBillingStatus).not.toHaveBeenCalled()
        expect(mockOpen).toHaveBeenCalledWith(
          'https://billing.stripe.com/portal',
          '_blank',
        )
      })

      // The legacy client says `payment_failed` throughout, so recovering
      // nothing is only possible if the rail's answer is the one being read.
      it.for([
        [
          'reports a healthy status',
          { status: 'ok', value: railStatus('paid') },
        ],
        [
          'has left the scope the read was for',
          { status: 'error', code: 'SUPERSEDED' },
        ],
        ['cannot answer at all', { status: 'error', code: 'REQUEST_FAILED' }],
      ] as const)('recovers nothing when the rail %s', async ([, result]) => {
        mockGetBillingStatus.mockResolvedValue({
          billing_status: 'payment_failed',
        })
        readStatusOnRail(result)

        await submitRejectedPreview('TRANSITION_NOT_ALLOWED', 'Not allowed')

        expect(mockGetBillingStatus).not.toHaveBeenCalled()
        expect(mockGetPaymentPortalUrl).not.toHaveBeenCalled()
        expect(mockOpen).not.toHaveBeenCalled()
      })

      it('opens the portal URL the rail hands back', async () => {
        const openPaymentPortal = railPortal({
          status: 'ok',
          value: RAIL_PORTAL,
        })

        await submitRejectedPreview('SUBSCRIPTION_PAYMENT_REQUIRED')

        expect(openPaymentPortal).toHaveBeenCalledWith(
          'https://app.test/subscribe',
        )
        expect(mockGetPaymentPortalUrl).not.toHaveBeenCalled()
        expect(mockOpen).toHaveBeenCalledWith(RAIL_PORTAL, '_blank')
      })

      it('falls back to the legacy client when the route is not deployed', async () => {
        const openPaymentPortal = railPortal({ status: 'unavailable' })

        await submitRejectedPreview('SUBSCRIPTION_PAYMENT_REQUIRED')

        expect(openPaymentPortal).toHaveBeenCalledWith(
          'https://app.test/subscribe',
        )
        expect(mockGetPaymentPortalUrl).toHaveBeenCalledWith(
          'https://app.test/subscribe',
        )
        expect(mockOpen).toHaveBeenCalledWith(
          'https://billing.stripe.com/portal',
          '_blank',
        )
      })

      it('reports a rail portal failure where a legacy throw lands', async () => {
        const portalError = new Error('Portal unavailable')
        railPortal({ status: 'error', error: portalError })

        await submitRejectedPreview(
          'SUBSCRIPTION_PAYMENT_REQUIRED',
          'Update your payment method before changing plans',
        )

        expect(mockGetPaymentPortalUrl).not.toHaveBeenCalled()
        expect(mockReportError).toHaveBeenCalledWith(portalError, {
          surface: 'workspace',
          errorType: 'billing_portal_open_failure',
        })
        expect(useToast().error).toHaveBeenCalledWith(
          'Error',
          expect.objectContaining({
            description: 'Update your payment method before changing plans',
          }),
        )
      })
    })

    describe('payment recovery portal telemetry', () => {
      function portalEvents() {
        return (vi.mocked(useTelemetry()?.trackBillingEvent)?.mock.calls ?? [])
          .map(([event]) => event)
          .filter((event) => event.operation === 'portal')
      }

      function leaveAndReturn() {
        window.dispatchEvent(new Event('blur'))
        window.dispatchEvent(new Event('focus'))
      }

      function useRailPortal(outcome: SubscriptionRailOutcome<string>) {
        mockSubscriptionRail.value = railStub({
          openPaymentPortal: vi
            .fn<NonNullable<SubscriptionRailStub['openPaymentPortal']>>()
            .mockResolvedValue(outcome),
        })
      }

      it.for<{
        name: string
        arrange: () => void
        billingClient: 'sdk' | 'legacy'
      }>([
        {
          name: 'the legacy client',
          arrange: () => {},
          billingClient: 'legacy',
        },
        {
          name: 'the SDK rail',
          arrange: () =>
            useRailPortal({
              status: 'ok',
              value: 'https://billing.stripe.com/rail-portal',
            }),
          billingClient: 'sdk',
        },
        {
          name: 'the legacy client when the rail route is not deployed',
          arrange: () => useRailPortal({ status: 'unavailable' }),
          billingClient: 'legacy',
        },
      ])(
        'reports the recovery portal opening from $name and one return',
        async ({ arrange, billingClient }) => {
          arrange()

          await submitRejectedPreview('SUBSCRIPTION_PAYMENT_REQUIRED')
          leaveAndReturn()
          leaveAndReturn()

          expect(portalEvents()).toEqual([
            {
              operation: 'portal',
              stage: 'opened',
              outcome: 'pending',
              target: 'payment_recovery',
              billing_client: billingClient,
            },
            {
              operation: 'portal',
              stage: 'returned',
              outcome: 'pending',
              target: 'payment_recovery',
              billing_client: billingClient,
            },
          ])
        },
      )

      it('reports a blocked recovery tab as a failed open and the retry as the open', async () => {
        mockOpen.mockReturnValueOnce(null)
        await submitRejectedPreview('SUBSCRIPTION_PAYMENT_REQUIRED')

        expect(portalEvents()).toEqual([
          {
            operation: 'portal',
            stage: 'failed',
            outcome: 'failure',
            target: 'payment_recovery',
            billing_client: 'legacy',
            failure_category: 'redirect',
            error_code: 'payment_popup_blocked',
          },
        ])

        const onAction = latestPaymentRecoveryAction()
        mockOpen.mockReturnValueOnce({})
        onAction()
        leaveAndReturn()

        expect(portalEvents().slice(1)).toEqual([
          {
            operation: 'portal',
            stage: 'opened',
            outcome: 'pending',
            target: 'payment_recovery',
            billing_client: 'legacy',
          },
          {
            operation: 'portal',
            stage: 'returned',
            outcome: 'pending',
            target: 'payment_recovery',
            billing_client: 'legacy',
          },
        ])
      })

      it('reports a retry that is blocked again as a second failed open', async () => {
        mockOpen.mockReturnValueOnce(null)
        await submitRejectedPreview('SUBSCRIPTION_PAYMENT_REQUIRED')

        const onAction = latestPaymentRecoveryAction()
        mockOpen.mockReturnValueOnce(null)
        onAction()
        leaveAndReturn()

        const blocked = {
          operation: 'portal',
          stage: 'failed',
          outcome: 'failure',
          target: 'payment_recovery',
          billing_client: 'legacy',
          failure_category: 'redirect',
          error_code: 'payment_popup_blocked',
        }
        expect(portalEvents()).toEqual([blocked, blocked])
      })

      it.for<{
        name: string
        arrange: () => void
        failure: Record<string, unknown>
      }>([
        {
          name: 'a refused legacy portal request',
          arrange: () =>
            mockGetPaymentPortalUrl.mockRejectedValueOnce(
              new WorkspaceApiError('Forbidden', 403),
            ),
          failure: { failure_category: 'api_rejected' },
        },
        {
          name: 'a legacy portal request that never reached the server',
          arrange: () =>
            mockGetPaymentPortalUrl.mockRejectedValueOnce(
              new WorkspaceApiError('Network down'),
            ),
          failure: { failure_category: 'network' },
        },
        {
          name: 'a rail portal failure',
          arrange: () =>
            useRailPortal({
              status: 'error',
              error: new WorkspaceApiError('Forbidden', 403),
            }),
          failure: { failure_category: 'api_rejected' },
        },
        {
          name: 'a portal address that fails validation',
          arrange: () =>
            mockGetPaymentPortalUrl.mockResolvedValueOnce({
              url: 'https://billing.stripe.com.evil.test/portal',
            }),
          failure: { billing_client: 'legacy', failure_category: 'unknown' },
        },
      ])(
        'reports $name as a failed open and keeps the error report',
        async ({ arrange, failure }) => {
          arrange()

          await submitRejectedPreview('SUBSCRIPTION_PAYMENT_REQUIRED')
          leaveAndReturn()

          expect(portalEvents()).toEqual([
            {
              operation: 'portal',
              stage: 'failed',
              outcome: 'failure',
              target: 'payment_recovery',
              ...failure,
            },
          ])
          expect(mockReportError).toHaveBeenCalledWith(expect.any(Error), {
            surface: 'workspace',
            errorType: 'billing_portal_open_failure',
          })
        },
      )

      it('reports nothing when the rejection needs no payment recovery', async () => {
        await submitRejectedPreview('TRANSITION_NOT_ALLOWED')

        expect(portalEvents()).toEqual([])
      })
    })

    it('shows error toast when plan slug is not found', async () => {
      const checkout = await setup()
      mockPlans.value = []

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(useToast().error).toHaveBeenCalledWith(
        'Unable to subscribe',
        expect.objectContaining({ description: 'This plan is not available' }),
      )
      expect(mockFetchPlans).toHaveBeenCalledOnce()
    })

    it('waits for plans before opening a deep-linked confirmation', async () => {
      const checkout = await setup()
      mockPlans.value = []
      let resolvePlans = () => {}
      mockFetchPlans.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolvePlans = () => {
              mockPlans.value = [makeCreatorMonthly()]
              resolve()
            }
          }),
      )
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        effective_at: '2025-01-01',
        is_immediate: true,
        cost_today_cents: 3500,
        cost_next_period_cents: 3500,
        credits_today_cents: 7400,
        credits_next_period_cents: 7400,
        new_plan: makeCreatorMonthly().seat_summary,
      })

      const checkoutPromise = checkout.handleSubscribeClick({
        tierKey: 'creator',
        billingCycle: 'monthly',
      })

      expect(checkout.checkoutStep.value).toBe('pricing')
      expect(mockPreviewSubscribe).not.toHaveBeenCalled()
      resolvePlans()
      await checkoutPromise

      expect(mockFetchPlans).toHaveBeenCalledOnce()
      expect(mockPreviewSubscribe).toHaveBeenCalledWith('creator-monthly')
      expect(checkout.checkoutStep.value).toBe('preview')
      expect(mockSubscribe).not.toHaveBeenCalled()
    })

    it('shows error toast on network failure', async () => {
      const checkout = await setup()
      mockPreviewSubscribe.mockRejectedValueOnce(new Error('Network error'))

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(useToast().error).toHaveBeenCalledWith(
        'Error',
        expect.objectContaining({ description: 'Network error' }),
      )
    })

    it('resolves monthly billing cycle to correct plan slug', async () => {
      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'new_subscription',
      })

      await checkout.handleSubscribeClick({
        tierKey: 'creator',
        billingCycle: 'monthly',
      })

      expect(mockPreviewSubscribe).toHaveBeenCalledWith('creator-monthly')
    })

    it('does not preview a plan for a member', async () => {
      mockPermissions.value = {
        canManageSubscription: false,
        canManageSubscriptionLifecycle: false,
        canDowngradeToPersonal: false,
      }
      useBillingCapabilities().canSubscribeSelfServe = computed(() => false)
      useBillingCapabilities().canReactivate = computed(() => false)
      useBillingCapabilities().canChangeSeats = computed(() => false)
      useBillingCapabilities().canDowngradeToPersonal = computed(() => false)
      const checkout = await setup()

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(mockPreviewSubscribe).not.toHaveBeenCalled()
      expect(checkout.checkoutStep.value).toBe('pricing')
    })

    it('does not preview a plan when the server denies checkout to a client-side owner', async () => {
      useBillingCapabilities().canSubscribeSelfServe = computed(() => false)
      useBillingCapabilities().canChangeSeats = computed(() => false)
      const checkout = await setup()

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(mockPreviewSubscribe).not.toHaveBeenCalled()
      expect(checkout.checkoutStep.value).toBe('pricing')
    })

    it('does not preview a personal plan for a promoted owner on a team plan', async () => {
      mockIsTeamPlan.value = true
      mockPermissions.value.canDowngradeToPersonal = false
      useBillingCapabilities().canDowngradeToPersonal = computed(() => false)
      const checkout = await setup()

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(mockShowDowngradeToPersonalDialog).not.toHaveBeenCalled()
      expect(mockPreviewSubscribe).not.toHaveBeenCalled()
      expect(checkout.checkoutStep.value).toBe('pricing')
    })

    it('does not start the Team-to-personal downgrade when the server denies it to a client-side owner', async () => {
      mockIsTeamPlan.value = true
      useBillingCapabilities().canDowngradeToPersonal = computed(() => false)
      const checkout = await setup()

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(mockShowDowngradeToPersonalDialog).not.toHaveBeenCalled()
      expect(mockPreviewSubscribe).not.toHaveBeenCalled()
      expect(checkout.checkoutStep.value).toBe('pricing')
    })

    it('allows a promoted owner to preview a legacy Team-plan change', async () => {
      mockIsTeamPlan.value = true
      mockPermissions.value.canDowngradeToPersonal = false
      useBillingCapabilities().canDowngradeToPersonal = computed(() => false)
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
      })
      const checkout = await setup(undefined, 'team')

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(mockPreviewSubscribe).toHaveBeenCalledWith('standard-yearly')
      expect(checkout.checkoutStep.value).toBe('preview')
    })

    it('routes an original-owner Team-to-personal change through member removal', async () => {
      mockIsTeamPlan.value = true
      const checkout = await setup()

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(mockShowDowngradeToPersonalDialog).toHaveBeenCalledWith({
        planName: 'Standard',
        planSlug: 'standard-yearly',
      })
      expect(mockPreviewSubscribe).not.toHaveBeenCalled()
      expect(checkout.checkoutStep.value).toBe('pricing')
    })

    it('names the surface the checkout was opened from when it opens the downgrade', async () => {
      mockIsTeamPlan.value = true
      const checkout = await setup('team_members_panel')

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(mockShowDowngradeToPersonalDialog).toHaveBeenCalledWith({
        planName: 'Standard',
        planSlug: 'standard-yearly',
        paymentIntentSource: 'team_members_panel',
      })
    })

    it('shows success without conversion telemetry for a scheduled Team downgrade', async () => {
      const preview = {
        allowed: true,
        transition_type: 'downgrade' as const,
        effective_at: '2099-02-20T00:00:00Z',
        is_immediate: false,
        cost_today_cents: 0,
        cost_next_period_cents: 33_600,
        credits_today_cents: 0,
        credits_next_period_cents: 7_400,
        new_plan: {
          slug: 'creator-monthly',
          tier: 'CREATOR' as const,
          duration: 'MONTHLY' as const,
          price_cents: 3_500,
          credits_cents: 7_400,
          seat_summary: {
            seat_count: 1,
            total_cost_cents: 3_500,
            total_credits_cents: 7_400,
          },
        },
      }
      const response = {
        status: 'subscribed' as const,
        billing_op_id: 'existing-downgrade',
      }
      mockIsTeamPlan.value = true
      mockShowDowngradeToPersonalDialog.mockResolvedValue({ preview, response })
      const checkout = await setup()

      await checkout.handleSubscribeClick({
        tierKey: 'creator',
        billingCycle: 'monthly',
      })

      expect(checkout.previewData.value).toStrictEqual(preview)
      expect(checkout.checkoutStep.value).toBe('success')
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ stage: 'intent', outcome: 'pending' }),
      )
      expect(useToast().toasts).toEqual([])
      expect(useTelemetry()?.trackBeginCheckout).toHaveBeenCalledWith(
        expect.objectContaining({
          tier: 'creator',
          cycle: 'monthly',
          checkout_type: 'change',
          billing_op_id: 'existing-downgrade',
        }),
      )
    })

    it('announces a charged Team downgrade without counting it as a conversion', async () => {
      const preview = {
        allowed: true,
        transition_type: 'downgrade' as const,
        effective_at: '2099-02-20T00:00:00Z',
        is_immediate: false,
        cost_today_cents: 0,
        cost_next_period_cents: 33_600,
        credits_today_cents: 0,
        credits_next_period_cents: 7_400,
        new_plan: {
          slug: 'creator-monthly',
          tier: 'CREATOR' as const,
          duration: 'MONTHLY' as const,
          price_cents: 3_500,
          credits_cents: 7_400,
          seat_summary: {
            seat_count: 1,
            total_cost_cents: 3_500,
            total_credits_cents: 7_400,
          },
        },
      }
      // The rail's own shape: the server charged for this downgrade, so the
      // announcement the poller made is still owed, while the conversion the
      // downgrade orchestration owns stays excluded.
      const response = {
        status: 'subscribed' as const,
        billing_op_id: 'charged-downgrade',
        requiredPayment: true,
      }
      mockIsTeamPlan.value = true
      mockShowDowngradeToPersonalDialog.mockResolvedValue({ preview, response })
      const checkout = await setup()

      await checkout.handleSubscribeClick({
        tierKey: 'creator',
        billingCycle: 'monthly',
      })

      expect(checkout.checkoutStep.value).toBe('success')
      expect(
        useTelemetry()?.trackMonthlySubscriptionSucceeded,
      ).not.toHaveBeenCalled()
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ stage: 'intent', outcome: 'pending' }),
      )
      expect(useToast().success).toHaveBeenCalledWith('Subscription updated', {
        duration: 5000,
      })
    })

    it('does not duplicate telemetry owned by the Team downgrade orchestration', async () => {
      mockIsTeamPlan.value = true
      mockShowDowngradeToPersonalDialog.mockResolvedValue({
        preview: { is_immediate: true },
        response: {
          status: 'subscribed',
          billing_op_id: 'immediate-downgrade',
        },
      })
      const checkout = await setup()

      await checkout.handleSubscribeClick({
        tierKey: 'creator',
        billingCycle: 'monthly',
      })

      expect(checkout.checkoutStep.value).toBe('success')
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ stage: 'intent', outcome: 'pending' }),
      )
    })

    describe('hosted billing handoff', () => {
      it('opens billing-web with the plan slug, click-time source and checkout journey, and closes without subscribing', async () => {
        mockOpenHostedBillingTab.mockReturnValue(true)
        const checkout = await setup('subscribe_to_run')

        await checkout.handleSubscribeClick({
          tierKey: 'standard',
          billingCycle: 'yearly',
        })

        expect(mockOpenHostedBillingTab).toHaveBeenCalledWith('checkout', {
          plan: 'standard-yearly',
          source: 'subscribe_to_run',
          journeyId: activeJourneyId(),
        })
        expect(mockPreviewSubscribe).not.toHaveBeenCalled()
        expect(emit).toHaveBeenCalledWith('close', false)
      })

      it('falls back to the in-app preview step when the opener returns false', async () => {
        mockOpenHostedBillingTab.mockReturnValue(false)
        const checkout = await setup()

        await checkout.handleSubscribeClick({
          tierKey: 'standard',
          billingCycle: 'yearly',
        })

        expect(mockOpenHostedBillingTab).toHaveBeenCalledWith('checkout', {
          plan: 'standard-yearly',
          journeyId: activeJourneyId(),
        })
        expect(mockPreviewSubscribe).toHaveBeenCalledOnce()
        expect(checkout.checkoutStep.value).toBe('preview')
      })

      it('opens the hosted tab before any await, so the click gesture survives', async () => {
        mockOpenHostedBillingTab.mockReturnValue(true)
        const checkout = await setup()

        const pending = checkout.handleSubscribeClick({
          tierKey: 'standard',
          billingCycle: 'yearly',
        })

        expect(mockOpenHostedBillingTab).toHaveBeenCalledWith('checkout', {
          plan: 'standard-yearly',
          journeyId: activeJourneyId(),
        })

        await pending
      })
    })
  })

  describe('handleSubscribeTeamClick', () => {
    const teamStop = {
      id: 'team_1400',
      usd: 1400,
      credits: 295_400,
      discountedUsd: 1295,
    }

    async function startTeamPaymentRecovery(message = 'error') {
      mockPreviewSubscribe.mockRejectedValueOnce(
        errorWithCode('SUBSCRIPTION_PAYMENT_REQUIRED', message),
      )
      const checkout = await setup()
      const selection = checkout.handleSubscribeTeamClick({
        stop: teamStop,
        billingCycle: 'monthly',
        isChange: true,
      })
      return { checkout, selection }
    }

    describe('with the team tier plan type', () => {
      const setupTeamTier = () => setup(undefined, 'team')

      it('prices a new team subscription from the server preview', async () => {
        const checkout = await setupTeamTier()

        await checkout.handleSubscribeTeamClick({
          stop: teamStop,
          billingCycle: 'monthly',
        })

        expect(mockPreviewSubscribe).toHaveBeenCalledWith(
          'team_per_credit_monthly',
          { teamCreditStopId: 'team_1400' },
        )
        expect(checkout.previewData.value?.allowed).toBe(true)
        expect(checkout.checkoutStep.value).toBe('preview')
      })

      it('holds the pricing table until the preview resolves', async () => {
        let resolvePreview!: (
          preview: Partial<PreviewSubscribeResponse>,
        ) => void
        mockPreviewSubscribe.mockImplementationOnce(
          () =>
            new Promise<Partial<PreviewSubscribeResponse>>((resolve) => {
              resolvePreview = resolve
            }),
        )
        const checkout = await setupTeamTier()

        const selection = checkout.handleSubscribeTeamClick({
          stop: teamStop,
          billingCycle: 'monthly',
        })

        expect(checkout.checkoutStep.value).toBe('pricing')
        expect(checkout.previewData.value).toBeNull()

        resolvePreview({ allowed: true, transition_type: 'upgrade' })
        await selection

        expect(checkout.checkoutStep.value).toBe('preview')
        expect(checkout.previewData.value).not.toBeNull()
      })

      it.for([false, true])(
        'reports a stop the backend cannot quote rather than confirming it (isChange: %s)',
        async (isChange) => {
          const checkout = await setupTeamTier()

          await checkout.handleSubscribeTeamClick({
            stop: { usd: 1400, credits: 295_400, discountedUsd: 1295 },
            billingCycle: 'monthly',
            isChange,
          })

          expect(mockPreviewSubscribe).not.toHaveBeenCalled()
          expect(checkout.checkoutStep.value).toBe('pricing')
          expect(checkout.selectedTeamStop.value).toBeNull()
          expect(useToast().toasts).toEqual([
            expect.objectContaining({ kind: 'error' }),
          ])
        },
      )
    })

    it('transitions to preview with the selected team stop and cycle', async () => {
      const checkout = await setup()

      await checkout.handleSubscribeTeamClick({
        stop: { id: 'team_400', usd: 400, credits: 84_400, discountedUsd: 380 },
        billingCycle: 'yearly',
      })

      expect(checkout.checkoutStep.value).toBe('preview')
      expect(checkout.selectedTeamStop.value).toStrictEqual({
        id: 'team_400',
        usd: 400,
        credits: 84_400,
        discountedUsd: 380,
      })
      expect(checkout.selectedBillingCycle.value).toBe('yearly')
      expect(checkout.previewData.value?.transition_type).toBe('upgrade')
      expect(checkout.selectedTierKey.value).toBeNull()
    })

    it('previews a prorated transition when an existing subscriber changes stop', async () => {
      const checkout = await setup()
      const transition = {
        allowed: true,
        transition_type: 'upgrade' as const,
        is_immediate: true,
        cost_today_cents: 105_000,
      }
      mockPreviewSubscribe.mockResolvedValueOnce(transition)

      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_1400',
          usd: 1400,
          credits: 295_400,
          discountedUsd: 1295,
        },
        billingCycle: 'monthly',
        isChange: true,
      })

      expect(mockPreviewSubscribe).toHaveBeenCalledWith(
        'team_per_credit_monthly',
        { teamCreditStopId: 'team_1400' },
      )
      expect(checkout.previewData.value).toStrictEqual(transition)
    })

    it('does not expose Team confirmation until its preview resolves', async () => {
      let resolvePreview!: (preview: Partial<PreviewSubscribeResponse>) => void
      mockPreviewSubscribe.mockImplementationOnce(
        () =>
          new Promise<Partial<PreviewSubscribeResponse>>((resolve) => {
            resolvePreview = resolve
          }),
      )
      const checkout = await setup()

      const selectionPromise = checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_1400',
          usd: 1400,
          credits: 295_400,
          discountedUsd: 1295,
        },
        billingCycle: 'monthly',
        isChange: true,
      })

      expect(checkout.checkoutStep.value).toBe('pricing')
      expect(checkout.isLoadingPreview.value).toBe(true)
      await checkout.handleTeamSubscribe()
      expect(mockSubscribe).not.toHaveBeenCalled()

      resolvePreview({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 105_000,
      })
      await selectionPromise

      expect(checkout.isLoadingPreview.value).toBe(false)
      expect(checkout.checkoutStep.value).toBe('preview')
      expect(checkout.previewVariant.value).toBe('team-change')
    })

    it('does not expose payment collection while a new Team preview loads', async () => {
      mockPreviewSubscribe.mockImplementationOnce(() => new Promise(() => {}))
      const checkout = await setup()

      void checkout.handleSubscribeTeamClick({
        stop: teamStop,
        billingCycle: 'monthly',
        isChange: false,
      })

      expect(checkout.previewVariant.value).toBe('team-new')
      expect(checkout.checkoutStep.value).toBe('pricing')
      expect(checkout.isLoadingPreview.value).toBe(true)
    })

    it('discards a Team preview for a superseded stop and cycle', async () => {
      let resolveStalePreview!: (
        preview: Partial<PreviewSubscribeResponse>,
      ) => void
      mockPreviewSubscribe
        .mockImplementationOnce(
          () =>
            new Promise<Partial<PreviewSubscribeResponse>>((resolve) => {
              resolveStalePreview = resolve
            }),
        )
        .mockResolvedValueOnce({
          allowed: true,
          transition_type: 'downgrade',
          is_immediate: false,
          cost_today_cents: 0,
        })
      const checkout = await setup()

      const staleSelection = checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_1400',
          usd: 1400,
          credits: 295_400,
          discountedUsd: 1295,
        },
        billingCycle: 'monthly',
        isChange: true,
      })
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 630,
        },
        billingCycle: 'yearly',
        isChange: true,
      })

      resolveStalePreview({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 105_000,
      })
      await staleSelection

      expect(checkout.selectedTeamStop.value?.id).toBe('team_700')
      expect(checkout.selectedBillingCycle.value).toBe('yearly')
      expect(checkout.previewData.value).toMatchObject({
        transition_type: 'downgrade',
        cost_today_cents: 0,
      })
      expect(checkout.isLoadingPreview.value).toBe(false)
    })

    it('ignores a stale Team payment recovery after returning to pricing', async () => {
      let resolvePortal!: (portal: { url: string }) => void
      mockGetPaymentPortalUrl.mockImplementationOnce(
        () =>
          new Promise<{ url: string }>((resolve) => {
            resolvePortal = resolve
          }),
      )
      const { checkout, selection } = await startTeamPaymentRecovery()
      await vi.waitFor(() => expect(mockGetPaymentPortalUrl).toHaveBeenCalled())
      expect(checkout.isLoadingPreview.value).toBe(true)

      checkout.handleBackToPricing()
      resolvePortal({ url: 'https://billing.stripe.com/portal' })
      await selection

      expect(globalThis.location.href).toBe(
        'https://app.test/subscribe?invite=secret#token',
      )
      expect(checkout.checkoutStep.value).toBe('pricing')
      expect(mockOpen).not.toHaveBeenCalled()
      expect(useToast().toasts).toEqual([])
    })

    it('does nothing when the retry action is clicked after returning to pricing', async () => {
      mockOpen.mockReturnValueOnce(null)
      const { checkout, selection } = await startTeamPaymentRecovery()
      await selection
      const onAction = latestPaymentRecoveryAction()

      // The retry toast can survive a reset that raced ahead of removing it;
      // its action must still refuse to reopen a URL from the old attempt.
      checkout.handleBackToPricing()
      mockOpen.mockClear()
      onAction()

      expect(mockOpen).not.toHaveBeenCalled()
    })

    it('returns a failed Team payment recovery to pricing', async () => {
      mockGetPaymentPortalUrl.mockRejectedValueOnce(
        new Error('Portal unavailable'),
      )
      const { checkout, selection } = await startTeamPaymentRecovery(
        'Update your payment method before changing plans',
      )
      await selection

      expect(checkout.checkoutStep.value).toBe('pricing')
      expect(checkout.selectedTeamStop.value).toBeNull()
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          description: 'Update your payment method before changing plans',
          kind: 'error',
          title: 'Error',
        }),
      ])
    })

    it('returns to pricing when the exact preview request fails', async () => {
      const checkout = await setup()
      mockPreviewSubscribe.mockRejectedValueOnce(new Error('not supported'))

      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_1400',
          usd: 1400,
          credits: 295_400,
          discountedUsd: 1295,
        },
        billingCycle: 'monthly',
        isChange: true,
      })

      expect(checkout.previewData.value).toBeNull()
      expect(checkout.checkoutStep.value).toBe('pricing')
    })

    it('previews a fresh team subscribe for exact billing terms', async () => {
      const checkout = await setup()

      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 665,
        },
        billingCycle: 'monthly',
        isChange: false,
      })

      expect(mockPreviewSubscribe).toHaveBeenCalledWith(
        'team_per_credit_monthly',
        {
          teamCreditStopId: 'team_700',
        },
      )
      expect(checkout.previewData.value?.transition_type).toBe('upgrade')
    })

    it('previews a cancelled personal subscriber choosing Team, even though nothing existing is changing', async () => {
      mockSubscription.value = { isCancelled: true }
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 70_000,
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })
      const checkout = await setup()

      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 665,
        },
        billingCycle: 'monthly',
        isChange: false,
      })

      expect(mockPreviewSubscribe).toHaveBeenCalledWith(
        'team_per_credit_monthly',
        {
          teamCreditStopId: 'team_700',
        },
      )
      expect(checkout.previewData.value).not.toBeNull()
      expect(checkout.previewVariant.value).toBe('team-change')
    })

    it('shows the reactivation preview for a cancelled Team downgrade scheduled at period end', async () => {
      mockSubscription.value = { isCancelled: true }
      const preview = {
        allowed: true,
        transition_type: 'downgrade' as const,
        is_immediate: false,
        cost_today_cents: 0,
        proration_at: '2026-07-29T12:00:00Z',
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      }
      mockPreviewSubscribe.mockResolvedValueOnce(preview)
      const checkout = await setup()

      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 665,
        },
        billingCycle: 'monthly',
        isChange: true,
      })

      expect(checkout.previewData.value).toEqual(preview)
      expect(checkout.previewVariant.value).toBe('team-change')
      expect(useToast().toasts).toEqual([])

      mockPreviewSubscribe.mockResolvedValueOnce({
        ...preview,
        proration_at: '2026-07-29T12:01:00Z',
      })
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-team-scheduled-reactivation',
      })
      await checkout.handleTeamSubscribe(true)

      expect(mockSubscribe).toHaveBeenCalledWith(
        'team_per_credit_monthly',
        expect.objectContaining({
          confirmReactivation: true,
          prorationAt: undefined,
        }),
      )
    })

    it('bounces a cancelled subscriber back to pricing when the preview does not qualify', async () => {
      mockSubscription.value = { isCancelled: true }
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
      })
      const checkout = await setup()

      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 665,
        },
        billingCycle: 'monthly',
        isChange: false,
      })

      expect(checkout.previewData.value).toBeNull()
      expect(checkout.checkoutStep.value).toBe('pricing')
      expect(checkout.selectedTeamStop.value).toBeNull()
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({ kind: 'error' }),
      )
    })

    it('bounces a cancelled subscriber back to pricing when the preview request fails', async () => {
      mockSubscription.value = { isCancelled: true }
      mockPreviewSubscribe.mockRejectedValueOnce(new Error('not supported'))
      const checkout = await setup()

      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 665,
        },
        billingCycle: 'monthly',
        isChange: false,
      })

      expect(checkout.previewData.value).toBeNull()
      expect(checkout.checkoutStep.value).toBe('pricing')
      expect(useToast().error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ description: 'not supported' }),
      )
    })

    it('does not prepare a team checkout for a member', async () => {
      mockPermissions.value.canManageSubscription = false
      useBillingCapabilities().canChangeSeats = computed(() => false)
      useBillingCapabilities().canSubscribeSelfServe = computed(() => false)
      const checkout = await setup()

      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 665,
        },
        billingCycle: 'monthly',
        isChange: true,
      })

      expect(mockPreviewSubscribe).not.toHaveBeenCalled()
      expect(checkout.selectedTeamStop.value).toBeNull()
      expect(checkout.checkoutStep.value).toBe('pricing')
    })

    it('does not prepare a team checkout when the server denies seat changes to a client-side owner', async () => {
      useBillingCapabilities().canChangeSeats = computed(() => false)
      const checkout = await setup()

      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 665,
        },
        billingCycle: 'monthly',
        isChange: true,
      })

      expect(mockPreviewSubscribe).not.toHaveBeenCalled()
      expect(checkout.selectedTeamStop.value).toBeNull()
      expect(checkout.checkoutStep.value).toBe('pricing')
    })

    describe('hosted billing handoff', () => {
      it('opens billing-web with the team plan slug, credit stop, click-time source and checkout journey, and closes without subscribing', async () => {
        mockOpenHostedBillingTab.mockReturnValue(true)
        const checkout = await setup('team_members_panel')

        await checkout.handleSubscribeTeamClick({
          stop: teamStop,
          billingCycle: 'yearly',
          isChange: true,
        })

        expect(mockOpenHostedBillingTab).toHaveBeenCalledWith('checkout', {
          plan: 'team_per_credit_annual',
          teamCreditStopId: 'team_1400',
          source: 'team_members_panel',
          journeyId: activeJourneyId(),
        })
        expect(mockPreviewSubscribe).not.toHaveBeenCalled()
        expect(emit).toHaveBeenCalledWith('close', false)
      })

      it('falls back to the in-app preview step when the opener returns false', async () => {
        mockOpenHostedBillingTab.mockReturnValue(false)
        mockPreviewSubscribe.mockResolvedValueOnce({
          allowed: true,
          transition_type: 'upgrade',
          is_immediate: true,
        })
        const checkout = await setup()

        await checkout.handleSubscribeTeamClick({
          stop: teamStop,
          billingCycle: 'monthly',
          isChange: true,
        })

        expect(mockOpenHostedBillingTab).toHaveBeenCalledWith('checkout', {
          plan: 'team_per_credit_monthly',
          teamCreditStopId: 'team_1400',
          journeyId: activeJourneyId(),
        })
        expect(mockPreviewSubscribe).toHaveBeenCalledOnce()
        expect(checkout.checkoutStep.value).toBe('preview')
      })

      it("never hands off a stop with no server-assigned id, and keeps today's fallback toast", async () => {
        const checkout = await setup(undefined, 'team')

        await checkout.handleSubscribeTeamClick({
          stop: { ...teamStop, id: undefined },
          billingCycle: 'monthly',
          isChange: true,
        })

        expect(mockOpenHostedBillingTab).not.toHaveBeenCalled()
        expect(checkout.checkoutStep.value).toBe('pricing')
        expect(useToast().error).toHaveBeenCalledWith(
          'Team plan',
          expect.objectContaining({ description: 'Team plan unavailable' }),
        )
      })
    })
  })

  describe('a first subscription the hosted checkout did not open for', () => {
    const STANDARD = {
      planMode: 'personal',
      tierKey: 'standard',
      billingCycle: 'yearly',
    } as const
    const TEAM = {
      planMode: 'team',
      billingCycle: 'yearly',
      stop: {
        id: 'team_1400',
        usd: 1400,
        credits: 295400,
        discountedUsd: 1190,
      },
    } as const
    const PLANS = [
      { plan: 'Standard', selection: STANDARD },
      { plan: 'Team', selection: TEAM },
    ]
    const PLANS_LINK = { name: 'Open Plans page' }

    const choose = (
      checkout: ReturnType<typeof setup>,
      selection: SubscriptionCheckoutSelection,
    ) =>
      selection.planMode === 'team'
        ? checkout.handleSubscribeTeamClick(selection)
        : checkout.handleSubscribeClick(selection)

    const submit = (
      checkout: ReturnType<typeof setup>,
      selection: SubscriptionCheckoutSelection,
      confirmReactivation: boolean,
    ) =>
      selection.planMode === 'team'
        ? checkout.handleTeamSubscribe(confirmReactivation)
        : checkout.handleAddCreditCard(confirmReactivation)

    function answerPreview(
      transitionType: PreviewSubscribeResponse['transition_type'],
    ) {
      mockOpenHostedBillingTab.mockReturnValue(false)
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: transitionType,
        effective_at: '2026-12-29T00:00:00Z',
        is_immediate: true,
        cost_today_cents: 19_200,
        cost_next_period_cents: 19_200,
        credits_today_cents: 4200,
        credits_next_period_cents: 4200,
        new_plan: makeStandardYearly(),
      })
    }

    function renderDialog(
      dialog:
        | typeof SubscriptionRequiredDialogContentUnified
        | typeof SubscriptionRequiredDialogContentWorkspace,
      props: {
        initialCheckout: SubscriptionCheckoutSelection
        resumingCheckout?: boolean
        isPersonal?: boolean
      },
    ) {
      const onClose = vi.fn()
      const { unmount } = render(dialog, {
        props: { onClose, paymentIntentSource: undefined, ...props },
        global: {
          plugins: [i18n],
          stubs: { UnifiedPricingTable: true, PricingTableWorkspace: true },
        },
      })
      return { onClose, unmount }
    }

    async function expectPlansLink(title: string) {
      const link = await screen.findByRole('link', PLANS_LINK)
      const url = new URL(link.getAttribute('href') ?? '')
      expect(url.pathname).toBe('/profile/billing/plans')
      expect(url.searchParams.get('workspace')).toBe('workspace-1')
      expect(screen.getByText(title)).toBeVisible()
      expect(
        screen.queryByText('subscription.preview.subscribeToPlan'),
      ).toBeNull()
      expect(mockSubscribe).not.toHaveBeenCalled()
    }

    const ENTRIES = [
      {
        entry: 'blocked tab',
        resumingCheckout: false,
        title: "Plans page didn't open",
        body: 'Your browser blocked the new tab. Open the Plans page to choose a plan.',
      },
      {
        entry: 'failed resume',
        resumingCheckout: true,
        title: "Your checkout didn't finish",
        body: 'Open the Plans page to try again.',
      },
    ]

    it.for(
      PLANS.flatMap((plan) => ENTRIES.map((entry) => ({ ...plan, ...entry }))),
    )(
      'sends a $plan signup to Plans instead of the in-app payment step after a $entry',
      async ({ selection, resumingCheckout, title, body }) => {
        answerPreview('new_subscription')

        renderDialog(SubscriptionRequiredDialogContentUnified, {
          initialCheckout: selection,
          resumingCheckout,
        })

        await expectPlansLink(title)
        expect(screen.getByText(body)).toBeVisible()
      },
    )

    it.for(ENTRIES)(
      'sends a signup from the legacy Team dialog to Plans after a $entry',
      async ({ resumingCheckout, title, body }) => {
        answerPreview('new_subscription')

        renderDialog(SubscriptionRequiredDialogContentWorkspace, {
          initialCheckout: STANDARD,
          resumingCheckout,
          isPersonal: true,
        })

        await expectPlansLink(title)
        expect(screen.getByText(body)).toBeVisible()
      },
    )

    it.for(
      PLANS.flatMap((row) =>
        (['upgrade', 'downgrade', 'duration_change'] as const).map(
          (transitionType) => ({ ...row, transitionType }),
        ),
      ),
    )(
      'keeps an existing subscriber on the in-app step for a $transitionType to $plan',
      async ({ selection, transitionType }) => {
        answerPreview(transitionType)
        const checkout = setup()

        await choose(checkout, selection)

        expect(checkout.checkoutStep.value).toBe('preview')
        expect(checkout.signupPlansLink.value).toBeNull()
      },
    )

    it.for([
      { knownAs: 'active', subscription: { isCancelled: false } },
      { knownAs: 'canceled', subscription: { isCancelled: true } },
    ])(
      'sends a Team selection to Plans when a plan the app still shows as $knownAs already ended',
      async ({ subscription }) => {
        mockSubscription.value = subscription
        answerPreview('new_subscription')
        const checkout = setup()

        await checkout.handleSubscribeTeamClick({ ...TEAM, isChange: true })

        expect(checkout.signupPlansLink.value).not.toBeNull()
        expect(useToast().toasts).toEqual([])
      },
    )

    it.for(PLANS)(
      'leaves $plan to the hosted checkout when its tab opens',
      async ({ selection }) => {
        mockOpenHostedBillingTab.mockReturnValue(true)
        const checkout = setup()

        await choose(checkout, selection)

        expect(emit).toHaveBeenCalledWith('close', false)
        expect(mockPreviewSubscribe).not.toHaveBeenCalled()
        expect(checkout.signupPlansLink.value).toBeNull()
      },
    )

    it.for(PLANS)(
      'still recovers an outstanding payment for $plan in the app',
      async ({ selection }) => {
        mockOpenHostedBillingTab.mockReturnValue(false)
        mockPreviewSubscribe.mockRejectedValueOnce(
          errorWithCode('OUTSTANDING_PAYMENT_REQUIRED'),
        )
        mockGetPaymentPortalUrl.mockResolvedValueOnce({
          url: 'https://billing.stripe.com/session',
        })
        const checkout = setup()

        await choose(checkout, selection)

        expect(mockGetPaymentPortalUrl).toHaveBeenCalledOnce()
        expect(checkout.signupPlansLink.value).toBeNull()
      },
    )

    it.for([
      {
        state: 'waiting for a payment method',
        operation: { phase: 'awaiting_payment_method' },
        action: 'subscription.preview.completePayment',
      },
      {
        state: 'waiting for verification',
        operation: {
          actionUrl: 'https://verify.example/challenge',
          authenticationState: 'requires_action',
        },
        action: 'subscription.preview.completeVerification',
      },
    ] as const)(
      'keeps a payment $state in the app until it fails',
      async ({ operation, action }) => {
        holdOperation(operation)
        answerPreview('new_subscription')
        renderDialog(SubscriptionRequiredDialogContentUnified, {
          initialCheckout: STANDARD,
          resumingCheckout: true,
        })
        expect(
          await screen.findByRole('button', { name: action }),
        ).toBeEnabled()
        expect(screen.queryByRole('link', PLANS_LINK)).toBeNull()

        holdOperation({ status: 'failed' })

        await expectPlansLink("Your checkout didn't finish")
      },
    )

    const DIALOGS = [
      {
        dialog: 'Standard',
        open: () =>
          renderDialog(SubscriptionRequiredDialogContentUnified, {
            initialCheckout: STANDARD,
          }),
      },
      {
        dialog: 'Team',
        open: () =>
          renderDialog(SubscriptionRequiredDialogContentUnified, {
            initialCheckout: TEAM,
          }),
      },
      {
        dialog: 'legacy Team dialog',
        open: () =>
          renderDialog(SubscriptionRequiredDialogContentWorkspace, {
            initialCheckout: STANDARD,
            isPersonal: true,
          }),
      },
    ]

    const confirmStep = () =>
      screen.queryByRole('heading', {
        name: 'subscription.preview.confirmPayment',
      })

    it.for(
      DIALOGS.flatMap((row) => [
        { ...row, seen: 'waiting', first: 'awaiting_payment_method' as const },
        { ...row, seen: 'already processing', first: 'in_progress' as const },
      ]),
    )(
      'keeps a $dialog payment first seen $seen in the app until it fails',
      async ({ open, first }) => {
        holdOperation({ phase: first })
        answerPreview('new_subscription')
        open()
        await vi.waitFor(() => expect(confirmStep()).toBeVisible())

        holdOperation({ phase: 'in_progress' })
        await nextTick()

        expect(screen.queryByRole('link', PLANS_LINK)).toBeNull()
        expect(confirmStep()).toBeVisible()

        holdOperation({ status: 'failed' })

        await expectPlansLink("Plans page didn't open")
      },
    )

    it.for(DIALOGS)(
      'returns the $dialog to its plans when the payment it was waiting on succeeds',
      async ({ open }) => {
        holdOperation({ phase: 'awaiting_payment_method' })
        answerPreview('new_subscription')
        open()
        await vi.waitFor(() => expect(confirmStep()).toBeVisible())

        holdOperation({ status: 'succeeded' })

        await vi.waitFor(() => expect(confirmStep()).toBeNull())
        expect(screen.queryByRole('link', PLANS_LINK)).toBeNull()
        expect(mockSubscribe).not.toHaveBeenCalled()
      },
    )

    it.for(DIALOGS)(
      'returns the $dialog to the app for a newer payment after the one it followed fails',
      async ({ open }) => {
        const failed = { opId: 'op-first', status: 'failed' } as const
        holdOperation({ opId: 'op-first', phase: 'awaiting_payment_method' })
        answerPreview('new_subscription')
        open()
        await vi.waitFor(() => expect(confirmStep()).toBeVisible())
        holdOperation(failed)
        await expectPlansLink("Plans page didn't open")

        holdOperation(failed, { opId: 'op-second', phase: 'in_progress' })

        await vi.waitFor(() => expect(confirmStep()).toBeVisible())
        expect(screen.queryByRole('link', PLANS_LINK)).toBeNull()
      },
    )

    it('keeps a payment the SDK rail is processing in the app', async () => {
      const processing: RailOperation = {
        opId: 'op-rail',
        kind: 'subscription',
        status: 'pending',
        workspaceId: 'workspace-1',
        actionUrl: null,
        phase: 'in_progress',
        authenticationState: null,
        isAuthenticating: false,
        canRetryAuthentication: false,
        errorMessage: null,
        cancelable: false,
      }
      mockSubscriptionRail.value = railStub({
        unsettledSubscriptionOperation: processing,
        getOperation: () => processing,
      })
      answerPreview('new_subscription')
      const checkout = setup()

      await choose(checkout, STANDARD)

      expect(checkout.signupPlansLink.value).toBeNull()
      expect(checkout.isPolling.value).toBe(true)
    })

    const BILLING_PATHS = [
      { path: 'legacy', hold: holdOperation },
      { path: 'SDK', hold: holdRailOperation },
    ]
    const DIALOGS_ON_BOTH_PATHS = DIALOGS.flatMap((row) =>
      BILLING_PATHS.map((path) => ({ ...row, ...path })),
    )
    const REPLACEMENTS = [
      { replacement: 'processing', phase: 'in_progress' },
      { replacement: 'waiting for a card', phase: 'awaiting_payment_method' },
    ] as const
    const CONFIRM_UPGRADE = 'subscription.preview.confirmUpgradeCta'
    const FIRST_FAILED = { opId: 'op-first', status: 'failed' } as const

    function deferred<T>() {
      let resolve!: (value: T) => void
      const promise = new Promise<T>((settle) => {
        resolve = settle
      })
      return { promise, resolve }
    }

    const flushPromises = () =>
      new Promise<void>((resolve) => setTimeout(resolve, 0))

    async function expectSubscribeHeld(
      opId: string,
      name = 'subscription.preview.subscribeToPlan',
    ) {
      const subscribeButton = await screen.findByRole('button', { name })
      await userEvent.click(subscribeButton)

      expect(mockSubscribe).not.toHaveBeenCalled()
      expect(subscribeButton).toBeDisabled()
      expect(
        screen.getByText('billingOperation.reconciliationTitle'),
      ).toBeVisible()
      expect(screen.getByText(opId)).toBeVisible()
      expect(screen.queryByRole('link', PLANS_LINK)).toBeNull()
    }

    it.for(
      DIALOGS_ON_BOTH_PATHS.flatMap((row) =>
        REPLACEMENTS.map(({ replacement, phase }) => ({
          ...row,
          seen: replacement,
          phase,
        })),
      ),
    )(
      'holds Subscribe in the $dialog while a $path payment first seen $seen is reconciled',
      async ({ open, hold, phase }) => {
        hold({ opId: 'op-held', phase })
        answerPreview('new_subscription')
        open()
        await vi.waitFor(() => expect(confirmStep()).toBeVisible())

        hold({ opId: 'op-held', phase, status: 'reconciliation_needed' })
        await nextTick()

        await expectSubscribeHeld('op-held')

        hold({ opId: 'op-held', status: 'failed' })

        await expectPlansLink("Plans page didn't open")
      },
    )

    it.for(DIALOGS_ON_BOTH_PATHS)(
      'holds Subscribe in the $dialog when a newer $path payment arrives already in reconciliation',
      async ({ open, hold }) => {
        hold({ opId: 'op-first', phase: 'awaiting_payment_method' })
        answerPreview('new_subscription')
        open()
        await vi.waitFor(() => expect(confirmStep()).toBeVisible())
        hold(FIRST_FAILED)
        await expectPlansLink("Plans page didn't open")

        hold(FIRST_FAILED, {
          opId: 'op-second',
          status: 'reconciliation_needed',
        })

        await expectSubscribeHeld('op-second')
      },
    )

    function openEndedTeamChange() {
      mockSubscription.value = { isCancelled: false }
      answerPreview('new_subscription')
      renderDialog(SubscriptionRequiredDialogContentUnified, {
        initialCheckout: { ...TEAM, isChange: true },
      })
    }

    it.for(BILLING_PATHS)(
      'holds a Team change whose plan already ended while a $path payment is in reconciliation',
      async ({ hold }) => {
        hold({ opId: 'op-held', status: 'reconciliation_needed' })
        openEndedTeamChange()

        await expectSubscribeHeld('op-held', CONFIRM_UPGRADE)

        hold({ opId: 'op-held', status: 'failed' })

        await expectPlansLink("Plans page didn't open")
      },
    )

    it.for(BILLING_PATHS)(
      'holds a Team change whose plan already ended when a newer $path payment arrives already in reconciliation',
      async ({ hold }) => {
        hold({ opId: 'op-first', phase: 'awaiting_payment_method' })
        openEndedTeamChange()
        await screen.findByRole('button', { name: CONFIRM_UPGRADE })
        hold(FIRST_FAILED)
        await expectPlansLink("Plans page didn't open")

        hold(FIRST_FAILED, {
          opId: 'op-second',
          status: 'reconciliation_needed',
        })

        await expectSubscribeHeld('op-second', CONFIRM_UPGRADE)

        hold(FIRST_FAILED, { opId: 'op-second', status: 'failed' })

        await expectPlansLink("Plans page didn't open")
      },
    )

    it.for(
      DIALOGS_ON_BOTH_PATHS.flatMap((row) =>
        REPLACEMENTS.map((replacement) => ({ ...row, ...replacement })),
      ),
    )(
      'drops a click in the $dialog when a $path payment that is $replacement replaces the one it was for',
      async ({ open, hold, phase }) => {
        hold({ opId: 'op-first', phase: 'awaiting_payment_method' })
        answerPreview('new_subscription')
        open()
        const status = deferred<void>()
        mockFetchStatus.mockReturnValueOnce(status.promise)
        await userEvent.click(
          await screen.findByRole('button', {
            name: 'subscription.preview.completePayment',
          }),
        )
        expect(mockFetchStatus).toHaveBeenCalledOnce()

        hold(FIRST_FAILED, { opId: 'op-second', phase })
        status.resolve()
        await flushPromises()

        expect(mockSubscribe).not.toHaveBeenCalled()
        expect(confirmStep()).toBeVisible()
        expect(screen.queryByRole('link', PLANS_LINK)).toBeNull()
      },
    )

    it.for(DIALOGS_ON_BOTH_PATHS)(
      'submits a click in the $dialog once when its $path payment is unchanged',
      async ({ open, hold }) => {
        hold({ opId: 'op-first', phase: 'awaiting_payment_method' })
        answerPreview('new_subscription')
        open()
        const status = deferred<void>()
        mockFetchStatus.mockReturnValueOnce(status.promise)
        await userEvent.click(
          await screen.findByRole('button', {
            name: 'subscription.preview.completePayment',
          }),
        )

        hold({ opId: 'op-first', phase: 'awaiting_payment_method' })
        status.resolve()
        await flushPromises()

        expect(mockSubscribe).toHaveBeenCalledOnce()
      },
    )

    it.for(
      PLANS.flatMap((row) => [
        { ...row, check: 'reactivation refresh', confirmed: false },
        { ...row, check: 'reactivation amount check', confirmed: true },
      ]),
    )(
      'drops a $plan submit when its payment is replaced during the $check',
      async ({ selection, confirmed }) => {
        const plan = reactive({ isCancelled: true })
        mockSubscription.value = plan
        holdOperation({ opId: 'op-first', phase: 'awaiting_payment_method' })
        answerPreview('new_subscription')
        const checkout = setup()
        await choose(checkout, selection)
        const quote = checkout.previewData.value
        assert.exists(quote)
        const refresh = deferred<typeof quote>()
        mockPreviewSubscribe.mockReturnValueOnce(refresh.promise)

        const submitted = submit(checkout, selection, confirmed)
        await vi.waitFor(() =>
          expect(mockPreviewSubscribe).toHaveBeenCalledTimes(2),
        )
        holdOperation(FIRST_FAILED, {
          opId: 'op-second',
          phase: 'awaiting_payment_method',
        })
        plan.isCancelled = false
        refresh.resolve({ ...quote, requires_reactivation_confirmation: false })
        await submitted

        expect(mockSubscribe).not.toHaveBeenCalled()
        expect(checkout.checkoutStep.value).toBe('preview')
      },
    )

    it.for(PLANS)(
      'refuses a $plan submit while a payment is reconciled',
      async ({ selection }) => {
        holdOperation({ status: 'reconciliation_needed' })
        answerPreview('new_subscription')
        const checkout = setup()
        await choose(checkout, selection)

        await checkout.handleAddCreditCard()
        await checkout.handleTeamSubscribe()

        expect(checkout.checkoutStep.value).toBe('preview')
        expect(mockSubscribe).not.toHaveBeenCalled()
      },
    )

    it('leaves a reconciled payment with a verification link as it was', async () => {
      holdOperation({
        status: 'reconciliation_needed',
        actionUrl: 'https://verify.example/challenge',
      })
      answerPreview('new_subscription')
      renderDialog(SubscriptionRequiredDialogContentUnified, {
        initialCheckout: STANDARD,
      })

      expect(
        await screen.findByRole('button', {
          name: 'subscription.preview.completeVerification',
        }),
      ).toBeEnabled()
      expect(
        screen.queryByText('billingOperation.reconciliationTitle'),
      ).toBeNull()
    })

    it.for([
      {
        firstEnding: 'closing the dialog',
        control: () => screen.getByRole('button', { name: 'g.close' }),
        abandoned: 2,
      },
      {
        firstEnding: 'following the link',
        control: () => screen.getByRole('link', PLANS_LINK),
        abandoned: 1,
      },
    ])(
      'counts a close as abandoned when the same journey reopens after $firstEnding',
      async ({ control, abandoned }) => {
        answerPreview('new_subscription')
        const first = renderDialog(SubscriptionRequiredDialogContentUnified, {
          initialCheckout: STANDARD,
        })
        const link = await screen.findByRole('link', PLANS_LINK)
        link.addEventListener('click', (event) => event.preventDefault())
        await userEvent.click(control())
        first.unmount()

        answerPreview('new_subscription')
        const second = renderDialog(SubscriptionRequiredDialogContentUnified, {
          initialCheckout: STANDARD,
        })
        await screen.findByRole('link', PLANS_LINK)
        second.unmount()

        const phases = vi
          .mocked(useTelemetry()!.trackCheckoutJourneyEvent)
          .mock.calls.map(([event]) => event.phase)
        expect(phases.filter((phase) => phase === 'abandoned')).toHaveLength(
          abandoned,
        )
      },
    )

    it.for([
      {
        ending: 'follows the link',
        control: () => screen.getByRole('link', PLANS_LINK),
        abandoned: 0,
      },
      {
        ending: 'closes the dialog',
        control: () => screen.getByRole('button', { name: 'g.close' }),
        abandoned: 1,
      },
    ])(
      'counts the journey as abandoned $abandoned times when the customer $ending',
      async ({ control, abandoned }) => {
        answerPreview('new_subscription')
        const { onClose, unmount } = renderDialog(
          SubscriptionRequiredDialogContentUnified,
          { initialCheckout: STANDARD },
        )
        const link = await screen.findByRole('link', PLANS_LINK)
        link.addEventListener('click', (event) => event.preventDefault())

        await userEvent.click(control())
        expect(onClose).toHaveBeenCalledOnce()
        unmount()

        const phases = vi
          .mocked(useTelemetry()!.trackCheckoutJourneyEvent)
          .mock.calls.map(([event]) => event.phase)
        expect(phases.filter((phase) => phase === 'abandoned')).toHaveLength(
          abandoned,
        )
      },
    )
  })

  describe('previewVariant', () => {
    it('is null on the initial pricing step', async () => {
      const checkout = await setup()
      expect(checkout.previewVariant.value).toBeNull()
    })

    it('is personal-new for a fresh personal subscription preview', async () => {
      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'new_subscription',
      })

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(checkout.previewVariant.value).toBe('personal-new')
    })

    it('is personal-change for a personal plan transition preview', async () => {
      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
      })

      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })

      expect(checkout.previewVariant.value).toBe('personal-change')
    })

    it('is team-new for a fresh team subscribe (nothing to prorate)', async () => {
      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'new_subscription',
        is_immediate: true,
      })

      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 665,
        },
        billingCycle: 'monthly',
        isChange: false,
      })

      expect(checkout.previewVariant.value).toBe('team-new')
    })

    it('is team-change once an immediate team transition preview resolves', async () => {
      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 105_000,
      })

      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_1400',
          usd: 1400,
          credits: 295_400,
          discountedUsd: 1295,
        },
        billingCycle: 'monthly',
        isChange: true,
      })

      expect(checkout.previewVariant.value).toBe('team-change')
    })
  })

  describe('handleTeamSubscribe', () => {
    it('fires a started event before subscribing', async () => {
      const checkout = await setup()
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 665,
        },
        billingCycle: 'monthly',
      })
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-team-1',
      })

      await checkout.handleTeamSubscribe()

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'subscription_checkout',
        stage: 'started',
        outcome: 'pending',
        tier: 'team',
        cycle: 'monthly',
        checkout_type: 'new',
        payment_intent_source: undefined,
      })
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'operation',
        stage: 'started',
        outcome: 'pending',
        operation_type: 'subscription',
        billing_client: 'legacy',
        tier: 'team',
        cycle: 'monthly',
        checkout_type: 'new',
        payment_intent_source: undefined,
      })
    })

    it.for([
      { rail: 'off', routes: true, billingClient: 'legacy' },
      { rail: 'on', routes: true, billingClient: 'sdk' },
      { rail: 'on', routes: false, billingClient: 'legacy' },
    ] as const)(
      'names the $billingClient client on its own start and success while the rail is $rail (routes served: $routes)',
      async ({ rail, routes, billingClient }) => {
        mockSubscriptionRail.value =
          rail === 'on'
            ? railStub({ subscriptionRouteAvailable: routes })
            : null
        const checkout = await setup()
        await checkout.handleSubscribeTeamClick({
          stop: {
            id: 'team_700',
            usd: 700,
            credits: 147_700,
            discountedUsd: 665,
          },
          billingCycle: 'monthly',
        })
        mockSubscribe.mockResolvedValueOnce({
          status: 'subscribed',
          billing_op_id: 'op-team-1',
        })

        await checkout.handleTeamSubscribe()

        const operationEvents = (
          vi.mocked(useTelemetry()?.trackBillingEvent)?.mock.calls ?? []
        )
          .map(([event]) => event)
          .filter((event) => event.operation === 'operation')
        expect(operationEvents).toEqual([
          expect.objectContaining({
            stage: 'started',
            billing_client: billingClient,
          }),
          expect.objectContaining({
            stage: 'succeeded',
            billing_client: billingClient,
          }),
        ])
      },
    )

    it('subscribes with the team plan slug, stop id and billing cycle', async () => {
      const checkout = await setup()
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 665,
        },
        billingCycle: 'monthly',
      })
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-team-1',
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockResolvedValueOnce(undefined)

      await checkout.handleTeamSubscribe()

      expect(mockSubscribe).toHaveBeenCalledWith('team_per_credit_monthly', {
        teamCreditStopId: 'team_700',
        billingCycle: 'monthly',
        returnUrl: 'https://platform.comfy.org/payment/success',
        cancelUrl: 'https://platform.comfy.org/payment/failed',
        confirmReactivation: false,
        attemptStartedAt: expect.any(Number),
      })
      expect(checkout.checkoutStep.value).toBe('success')
      expect(useTelemetry()?.trackBeginCheckout).toHaveBeenCalledWith(
        expect.objectContaining({
          tier: 'team',
          checkout_type: 'new',
          billing_op_id: 'op-team-1',
        }),
      )
    })

    it('forwards confirmReactivation true when the disclosure banner reports consent', async () => {
      const checkout = await setup()
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 665,
        },
        billingCycle: 'monthly',
      })
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-team-reactivate',
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockResolvedValueOnce(undefined)

      await checkout.handleTeamSubscribe(true)

      expect(mockSubscribe).toHaveBeenCalledWith(
        'team_per_credit_monthly',
        expect.objectContaining({ confirmReactivation: true }),
      )
    })

    it('keeps the quoted Team charge when fresh material state is unchanged', async () => {
      mockSubscription.value = { isCancelled: true }
      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        promotion_code: 'SAVE20',
        is_immediate: true,
        cost_today_cents: 105_000,
        credits_today_cents: 221_550,
        proration_at: '2026-07-29T12:00:00Z',
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_1400',
          usd: 1400,
          credits: 295_400,
          discountedUsd: 1295,
        },
        billingCycle: 'monthly',
        isChange: true,
      })
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        promotion_code: 'SAVE20',
        is_immediate: true,
        cost_today_cents: 104_999,
        credits_today_cents: 221_548,
        proration_at: '2026-07-29T12:05:00Z',
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-team-quoted-reactivation',
      })

      await checkout.handleTeamSubscribe(true)

      expect(mockPreviewSubscribe).toHaveBeenCalledTimes(2)
      expect(mockPreviewSubscribe).toHaveBeenLastCalledWith(
        'team_per_credit_monthly',
        expect.objectContaining({ promotionCode: 'SAVE20' }),
      )
      expect(mockSubscribe).toHaveBeenCalledWith(
        'team_per_credit_monthly',
        expect.objectContaining({
          confirmReactivation: true,
          prorationAt: '2026-07-29T12:00:00Z',
        }),
      )
    })

    it('blocks a quoted Team charge when material preview state changed', async () => {
      mockSubscription.value = { isCancelled: true }
      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 105_000,
        credits_next_period_cents: 295_400,
        proration_at: '2026-07-29T12:00:00Z',
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_1400',
          usd: 1400,
          credits: 295_400,
          discountedUsd: 1295,
        },
        billingCycle: 'monthly',
        isChange: true,
      })
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 105_000,
        credits_next_period_cents: 300_000,
        proration_at: '2026-07-29T12:05:00Z',
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })

      await checkout.handleTeamSubscribe(true)

      expect(mockSubscribe).not.toHaveBeenCalled()
      expect(checkout.previewData.value?.credits_next_period_cents).toBe(
        300_000,
      )
      expect(useToast().error).toHaveBeenCalledWith(
        'Error',
        expect.objectContaining({
          description: 'Reactivation confirmation required',
        }),
      )
    })

    it('refreshes an expired Team quote and submits only after reconfirmation', async () => {
      mockSubscription.value = { isCancelled: true }
      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 105_000,
        proration_at: '2026-07-29T12:00:00Z',
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_1400',
          usd: 1400,
          credits: 295_400,
          discountedUsd: 1295,
        },
        billingCycle: 'monthly',
        isChange: true,
      })
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 104_999,
        proration_at: '2026-07-29T12:14:00Z',
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })
      mockSubscribe.mockRejectedValueOnce(
        Object.assign(new Error('Quote expired'), {
          code: 'PRORATION_QUOTE_EXPIRED',
        }),
      )
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 105_000,
        proration_at: '2026-07-29T12:16:00Z',
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })

      await checkout.handleTeamSubscribe(true)

      expect(mockSubscribe).toHaveBeenCalledTimes(1)
      expect(checkout.previewData.value?.proration_at).toBe(
        '2026-07-29T12:16:00Z',
      )
      expect(useToast().error).toHaveBeenCalledWith(
        'Error',
        expect.objectContaining({
          description: 'Reactivation confirmation required',
        }),
      )
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'subscription_checkout',
          stage: 'failed',
          outcome: 'failure',
          tier: 'team',
        }),
      )

      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-team-refreshed-quote',
      })
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 104_999,
        proration_at: '2026-07-29T12:16:05Z',
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })
      await checkout.handleTeamSubscribe(true)

      expect(mockSubscribe).toHaveBeenLastCalledWith(
        'team_per_credit_monthly',
        expect.objectContaining({
          confirmReactivation: true,
          prorationAt: '2026-07-29T12:16:00Z',
        }),
      )
      expect(checkout.checkoutStep.value).toBe('success')
    })

    it('blocks the team subscribe and shows an error for a cancelled subscription with no confirmation', async () => {
      mockSubscription.value = { isCancelled: true }
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        requires_reactivation_confirmation: true,
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })
      const checkout = await setup()
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 665,
        },
        billingCycle: 'monthly',
      })

      await checkout.handleTeamSubscribe()

      expect(mockSubscribe).not.toHaveBeenCalled()
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({ kind: 'error' }),
      )
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ stage: 'intent', outcome: 'pending' }),
      )
    })

    it('refuses to bill a team reactivation when a fresh preview no longer matches the confirmed charge', async () => {
      mockSubscription.value = { isCancelled: true }
      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 105_000,
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_1400',
          usd: 1400,
          credits: 295_400,
          discountedUsd: 1295,
        },
        billingCycle: 'monthly',
        isChange: true,
      })
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 120_000,
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })

      await checkout.handleTeamSubscribe(true)

      expect(mockSubscribe).not.toHaveBeenCalled()
      expect(useToast().error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ description: 'Reactivation amount changed' }),
      )
      expect(checkout.previewData.value?.cost_today_cents).toBe(120_000)

      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 120_000,
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-team-retry-amount-changed',
      })

      await checkout.handleTeamSubscribe(true)

      expect(mockSubscribe).toHaveBeenCalledWith(
        'team_per_credit_monthly',
        expect.objectContaining({ confirmReactivation: true }),
      )
      expect(checkout.checkoutStep.value).toBe('success')
    })

    it('surfaces an error and clears loading when the pre-submit status refresh rejects', async () => {
      const checkout = await setup()
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 665,
        },
        billingCycle: 'monthly',
      })
      mockFetchStatus.mockRejectedValueOnce(new Error('status unavailable'))

      const submitPromise = checkout.handleTeamSubscribe()
      expect(checkout.isSubscribing.value).toBe(true)
      await submitPromise

      expect(checkout.isSubscribing.value).toBe(false)
      expect(mockSubscribe).not.toHaveBeenCalled()
      expect(useToast().error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ description: 'status unavailable' }),
      )
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ stage: 'intent', outcome: 'pending' }),
      )
    })

    it('recovers when the subscribe authority sees a cancellation omitted by the status read', async () => {
      mockSubscription.value = { isCancelled: false }
      const checkout = await setup()
      const preview = makeReactivationAuthorityPreview({
        effectiveAt: '2026-08-30T00:00:00Z',
        costTodayCents: 18_999,
        costNextPeriodCents: 39_000,
        creditsTodayCents: 42_200,
        creditsNextPeriodCents: 84_400,
        currentPlan: {
          slug: 'team_per_credit_monthly',
          tier: 'TEAM',
          duration: 'MONTHLY',
          priceCents: 20_000,
          creditsCents: 42_200,
          periodEnd: '2026-08-29T00:00:00Z',
        },
        newPlan: {
          slug: 'team_per_credit_monthly',
          tier: 'TEAM',
          duration: 'MONTHLY',
          priceCents: 39_000,
          creditsCents: 84_400,
          periodEnd: '2026-08-30T00:00:00Z',
        },
      })
      mockPreviewSubscribe.mockResolvedValueOnce({
        ...preview,
        requires_reactivation_confirmation: false,
      })
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_400',
          usd: 400,
          credits: 84_400,
          discountedUsd: 390,
        },
        billingCycle: 'monthly',
        isChange: true,
      })

      mockSubscribe.mockRejectedValueOnce(
        Object.assign(new Error('reactivation confirmation required'), {
          code: 'REACTIVATION_CONFIRMATION_REQUIRED',
        }),
      )
      mockPreviewSubscribe.mockResolvedValueOnce(preview)

      await checkout.handleTeamSubscribe()

      expect(checkout.reactivationRequired.value).toBe(true)
      expect(checkout.previewData.value).toStrictEqual(preview)
      expect(useToast().error).toHaveBeenCalledWith(
        'Error',
        expect.objectContaining({
          description: 'Reactivation confirmation required',
        }),
      )
      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'failed' }),
      )

      mockPreviewSubscribe.mockResolvedValueOnce(preview)
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-team-authoritative-reactivation',
      })

      await checkout.handleTeamSubscribe(true)

      expect(mockSubscribe).toHaveBeenLastCalledWith(
        'team_per_credit_monthly',
        expect.objectContaining({
          confirmReactivation: true,
          prorationAt: '2026-07-30T00:00:00Z',
        }),
      )
      expect(checkout.checkoutStep.value).toBe('success')
      expect(
        vi
          .mocked(useTelemetry()?.trackBillingEvent)
          ?.mock.calls.filter(
            ([event]) =>
              event.operation === 'subscription_checkout' &&
              event.stage === 'started',
          ),
      ).toHaveLength(1)
      expect(
        vi
          .mocked(useTelemetry()?.trackBillingEvent)
          ?.mock.calls.filter(
            ([event]) =>
              event.operation === 'operation' && event.stage === 'started',
          ),
      ).toHaveLength(1)
    })

    it('uses the annual plan slug for the yearly cycle', async () => {
      const checkout = await setup()
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 630,
        },
        billingCycle: 'yearly',
      })
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-team-2',
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockResolvedValueOnce(undefined)

      await checkout.handleTeamSubscribe()

      expect(mockSubscribe).toHaveBeenCalledWith(
        'team_per_credit_annual',
        expect.objectContaining({
          teamCreditStopId: 'team_700',
          billingCycle: 'yearly',
        }),
      )
    })

    it('opens the payment URL when the team subscribe needs a payment method', async () => {
      const checkout = await setup()
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 630,
        },
        billingCycle: 'yearly',
      })
      mockSubscribe.mockResolvedValueOnce({
        status: 'needs_payment_method',
        billing_op_id: 'op-team-3',
        payment_method_url: 'https://stripe.com/team-pay',
      })

      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
      await checkout.handleTeamSubscribe()

      expect(openSpy).toHaveBeenCalledWith(
        'https://stripe.com/team-pay',
        '_blank',
      )
      openSpy.mockRestore()
    })

    it('does not subscribe and shows an error when the stop has no id', async () => {
      const checkout = await setup()
      await checkout.handleSubscribeTeamClick({
        stop: { usd: 700, credits: 147_700, discountedUsd: 630 },
        billingCycle: 'yearly',
      })

      await checkout.handleTeamSubscribe()

      expect(mockSubscribe).not.toHaveBeenCalled()
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({ kind: 'error' }),
      )
    })

    it('shows an error toast when the team subscribe fails', async () => {
      const checkout = await setup()
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountedUsd: 630,
        },
        billingCycle: 'yearly',
      })
      mockSubscribe.mockRejectedValueOnce(new Error('Team payment failed'))

      await checkout.handleTeamSubscribe()

      expect(useToast().error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ description: 'Team payment failed' }),
      )
      expect(useTelemetry()?.trackBeginCheckout).not.toHaveBeenCalled()
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'subscription_checkout',
        stage: 'failed',
        outcome: 'failure',
        tier: 'team',
        cycle: 'yearly',
        checkout_type: 'new',
        payment_intent_source: undefined,
        failure_category: 'unknown',
        duration_ms: expect.any(Number),
      })
    })

    it('does not submit a team change when the required quote fails', async () => {
      const checkout = await setup()
      mockPreviewSubscribe.mockRejectedValueOnce(new Error('not supported'))
      await checkout.handleSubscribeTeamClick({
        stop: {
          id: 'team_1400',
          usd: 1400,
          credits: 295_400,
          discountedUsd: 1295,
        },
        billingCycle: 'monthly',
        isChange: true,
      })
      await checkout.handleTeamSubscribe()

      expect(mockSubscribe).not.toHaveBeenCalled()
      expect(checkout.checkoutStep.value).toBe('pricing')
      expect(useToast().error).toHaveBeenCalledWith(
        'Team plan',
        expect.objectContaining({ description: 'not supported' }),
      )
    })
  })

  describe('hosted payment step on the SDK rail', () => {
    it('re-offers the hosted page the rail opened for itself', async () => {
      mockSubscriptionRail.value = railStub({
        subscriptionActionUrl: 'https://pay.example/op-3',
      })

      const checkout = await setupWithApprovedPreview()

      expect(checkout.activeCheckoutActionUrl.value).toBe(
        'https://pay.example/op-3',
      )
    })

    it('holds the rail it read at setup when the flag flips mid-checkout', async () => {
      mockSubscriptionRail.value = railStub({
        subscriptionActionUrl: 'https://pay.example/op-3',
      })

      const checkout = await setupWithApprovedPreview()

      expect(checkout.activeCheckoutActionUrl.value).toBe(
        'https://pay.example/op-3',
      )

      mockSubscriptionRail.value = null
      Object.assign(useBillingOperationStore(), {
        subscriptionActionOperation: {
          opId: 'op-3',
          status: 'pending',
          workspaceId: 'workspace-1',
        },
      })

      expect(checkout.activeCheckoutActionUrl.value).toBe(
        'https://pay.example/op-3',
      )
    })

    it('offers nothing while the rail is parked on no hosted page', async () => {
      mockSubscriptionRail.value = railStub()

      const checkout = await setupWithApprovedPreview()

      expect(checkout.activeCheckoutActionUrl.value).toBeNull()
    })
  })

  describe('cancel payment and try again on the SDK rail', () => {
    function declinedPlanChange(cancelable: boolean): RailOperation {
      return {
        opId: 'op-declined',
        kind: 'subscription',
        status: 'pending',
        workspaceId: 'workspace-1',
        actionUrl: null,
        phase: 'awaiting_invoice_payment',
        authenticationState: 'failed_retryable',
        isAuthenticating: false,
        canRetryAuthentication: false,
        errorMessage: 'Your bank declined the verification.',
        cancelable,
      }
    }

    function railHolding(
      record: RailOperation,
      cancelOperation: SubscriptionRailStub['cancelOperation'] = vi.fn(),
    ) {
      mockSubscriptionRail.value = railStub({
        subscriptionActionOperation: record,
        getOperation: (opId) => (opId === record.opId ? record : undefined),
        cancelOperation,
      })
    }

    it.for([true, false])(
      'offers the cancel exactly when the server says the payment is cancelable (%s)',
      async (cancelable) => {
        railHolding(declinedPlanChange(cancelable))

        const checkout = await setup()

        expect(checkout.paymentCancelable.value).toBe(cancelable)
      },
    )

    it('asks the rail to cancel the watched payment once and is busy until it answers', async () => {
      let answer!: (outcome: SubscriptionRailOutcome) => void
      const cancelOperation = vi.fn(
        () =>
          new Promise<SubscriptionRailOutcome>((resolve) => {
            answer = resolve
          }),
      )
      railHolding(declinedPlanChange(true), cancelOperation)
      const checkout = await setup()

      const canceling = checkout.cancelPayment()
      void checkout.cancelPayment()

      expect(checkout.isCancelingPayment.value).toBe(true)
      answer({ status: 'ok', value: undefined })
      await canceling

      expect(cancelOperation).toHaveBeenCalledExactlyOnceWith('op-declined')
      expect(checkout.isCancelingPayment.value).toBe(false)
      expect(checkout.cancelPaymentError.value).toBeNull()
    })

    it("shows the server's sentence when the cancel is refused", async () => {
      railHolding(
        declinedPlanChange(true),
        vi.fn(async () => ({
          status: 'error' as const,
          error: new Error('This payment is already processing.'),
        })),
      )
      const checkout = await setup()

      await checkout.cancelPayment()

      expect(checkout.cancelPaymentError.value).toBe(
        'This payment is already processing.',
      )
    })
  })

  describe('the operation the checkout watches', () => {
    const PARKED: RailOperation = {
      opId: 'op-parked',
      kind: 'subscription',
      status: 'pending',
      workspaceId: 'workspace-1',
      actionUrl: null,
      phase: 'awaiting_payment_method',
      authenticationState: 'failed_retryable',
      isAuthenticating: false,
      canRetryAuthentication: false,
      errorMessage: 'Your card was declined.',
      cancelable: false,
    }

    it('reads the lifecycle on the rail, not the store the poller writes', async () => {
      mockSubscriptionRail.value = railStub({
        subscriptionActionOperation: PARKED,
        getOperation: (opId) => (opId === PARKED.opId ? PARKED : undefined),
      })
      Object.assign(useBillingOperationStore(), {
        subscriptionActionOperation: undefined,
      })

      const checkout = await setupWithApprovedPreview()

      expect(checkout.parkedCheckoutRecovery.value).toBe(true)
      expect(checkout.authenticationState.value).toBe('failed_retryable')
    })

    it.for([
      { rail: 'off', railValue: null },
      { rail: 'on, route 404', railValue: railStub() },
    ])(
      'registers exactly one poller for a legacy-transport checkout with the rail $rail',
      async ({ railValue }) => {
        mockSubscriptionRail.value = railValue
        const checkout = await setupWithApprovedPreview()
        checkout.selectedTierKey.value = 'standard'
        checkout.selectedBillingCycle.value = 'yearly'
        mockSubscribe.mockResolvedValueOnce({
          status: 'pending_payment',
          billing_op_id: 'op-fallback',
        })

        vi.mocked(useBillingOperationStore().getOperation).mockReturnValue(
          billingOperation({
            opId: 'op-fallback',
            status: 'pending',
            workspaceId: 'workspace-1',
            phase: 'awaiting_payment_method',
          }),
        )

        await checkout.handleAddCreditCard()

        expect(useBillingOperationStore().startOperation).toHaveBeenCalledOnce()
        expect(useBillingOperationStore().startOperation).toHaveBeenCalledWith(
          'op-fallback',
          'subscription',
          expect.any(Object),
        )
        // And the checkout watches the operation it registered: the rail holds
        // nothing for a subscribe the legacy transport issued, so a rail-only
        // read would leave the recovery prompt with no operation at all.
        expect(checkout.parkedCheckoutRecovery.value).toBe(true)
      },
    )

    it('reads the poller off the rail, not the lifecycle', async () => {
      mockSubscriptionRail.value = null
      Object.assign(useBillingOperationStore(), {
        subscriptionActionOperation: PARKED,
      })

      const checkout = await setupWithApprovedPreview()

      expect(checkout.parkedCheckoutRecovery.value).toBe(true)
    })
  })

  /**
   * The net M1-20 is checked against. `useSubscriptionCheckout` is 1817 lines
   * and half of it is a legacy branch that Step 5 deletes; the rest of this
   * suite asserts a great deal but not as a matrix over the two rails, so a
   * removal could pass by deleting a case rather than by preserving a
   * behavior. Every row below asserts the same user-visible result on both
   * rails, so a removal that changes one of them fails here.
   */
  describe('rail x checkoutType x outcome', () => {
    type Outcome =
      | 'settled'
      | 'parked then settles'
      | 'parked then fails'
      | 'no response'

    /**
     * The two parked outcomes share a body on purpose: `pending_payment` is
     * all the subscribe call says, and whether that park settles or fails is
     * decided a layer down by the operation the row registers.
     */
    const SUBSCRIBE_RESULT: Record<Outcome, unknown> = {
      settled: { status: 'subscribed', billing_op_id: 'op-matrix' },
      'parked then settles': {
        status: 'pending_payment',
        billing_op_id: 'op-matrix',
      },
      'parked then fails': {
        status: 'pending_payment',
        billing_op_id: 'op-matrix',
      },
      'no response': undefined,
    }

    /**
     * Annotated rather than asserted: `previewData` holds a wider union whose
     * other member requires the whole cost breakdown, so a bare literal
     * resolves to that member and fails. The annotation picks the member this
     * table means, with no fields no row reads.
     */
    function quoteFor(
      checkoutType: 'new' | 'change',
    ): PreviewSubscribeResponse {
      return {
        allowed: true,
        transition_type:
          checkoutType === 'change' ? 'upgrade' : 'new_subscription',
        is_immediate: true,
        requires_reactivation_confirmation: false,
        effective_at: '2026-09-20T00:00:00Z',
        cost_today_cents: 2_000,
        cost_next_period_cents: 2_000,
        credits_today_cents: 2_110,
        credits_next_period_cents: 2_110,
        new_plan: {
          slug: 'standard-annual',
          tier: 'STANDARD',
          duration: 'ANNUAL',
          price_cents: 2_000,
          credits_cents: 2_110,
          seat_summary: {
            seat_count: 1,
            total_cost_cents: 2_000,
            total_credits_cents: 2_110,
          },
        },
      }
    }

    /**
     * The same operation in the shape each owner hands out. Deriving the rail
     * view from the store record keeps the two columns comparing one
     * operation rather than two fixtures free to drift apart.
     */
    function onRail(record: BillingOperation): RailOperation {
      // A rail record is always scoped; the legacy one need not be.
      assert(record.workspaceId !== null)
      return {
        opId: record.opId,
        kind: 'subscription',
        status: record.status,
        workspaceId: record.workspaceId,
        actionUrl: record.actionUrl,
        phase: record.phase,
        authenticationState: record.authenticationState,
        isAuthenticating: record.isAuthenticating,
        canRetryAuthentication: record.canRetryAuthentication,
        errorMessage: record.errorMessage,
        cancelable: false,
      }
    }

    async function runCheckout(
      railOn: boolean,
      checkoutType: 'new' | 'change',
      outcome: Outcome,
      confirmReactivation = false,
    ) {
      const operation = billingOperation({
        opId: 'op-matrix',
        status: outcome === 'parked then fails' ? 'failed' : 'succeeded',
        workspaceId: 'workspace-1',
      })
      mockSubscriptionRail.value = railOn
        ? railStub({
            getOperation: (opId) =>
              opId === operation.opId ? onRail(operation) : undefined,
          })
        : null
      vi.mocked(useBillingOperationStore().getOperation).mockReturnValue(
        railOn ? undefined : operation,
      )
      if (checkoutType === 'new') {
        const store = useBillingOperationStore()
        const parked = billingOperation({
          opId: 'op-parked',
          phase: 'awaiting_payment_method',
        })
        store.operations = new Map([[parked.opId, parked]])
        vi.mocked(store.getOperation).mockImplementation((opId) =>
          opId === parked.opId ? parked : railOn ? undefined : operation,
        )
      }
      const checkout = await setup()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      checkout.previewData.value = quoteFor(checkoutType)
      mockSubscribe.mockResolvedValueOnce(SUBSCRIBE_RESULT[outcome])
      vi.mocked(useBillingOperationStore().startOperation).mockResolvedValue(
        operation,
      )

      await checkout.handleConfirmTransition(confirmReactivation)
      return checkout
    }

    // Sparse: each row names the outcome, the step it must leave behind, and
    // whether the checkout is still watching the operation afterwards.
    // `checkoutType` and the rail are the two axes crossed over it. Anything
    // short of a settled operation leaves the customer where they were, which
    // this harness enters at.
    //
    // `stillWatching` is the assertion the rail axis rides on. The step is
    // settled by the operation the checkout registers, and both columns
    // register it the same way, so a matrix asserting only the step passes
    // even with the rail read deleted outright. `isPolling` reads through
    // `activeCheckoutOperation`, the one value the rail owns here, so the SDK
    // rows fail unless the rail is actually consulted. It is also a live CTA:
    // the confirm action stays shut while it holds.
    //
    // Only a park registers an operation at all. A subscribe the server
    // settled in its own response has nothing left to watch, and neither does
    // one that never answered.
    const UNMOVED = 'pricing'
    const OUTCOMES: {
      outcome: Outcome
      step: string
      stillWatching: boolean
    }[] = [
      { outcome: 'settled', step: 'success', stillWatching: false },
      { outcome: 'parked then settles', step: 'success', stillWatching: true },
      { outcome: 'parked then fails', step: UNMOVED, stillWatching: false },
      { outcome: 'no response', step: UNMOVED, stillWatching: false },
    ]

    const CHECKOUT_TYPES = ['new', 'change'] as const
    const RAILS = [
      { rail: 'legacy', railOn: false },
      { rail: 'SDK', railOn: true },
    ] as const

    it.for(
      RAILS.flatMap(({ rail, railOn }) =>
        CHECKOUT_TYPES.flatMap((checkoutType) =>
          OUTCOMES.map(({ outcome, step, stillWatching }) => ({
            rail,
            railOn,
            checkoutType,
            outcome,
            step,
            stillWatching,
          })),
        ),
      ),
    )(
      'a $checkoutType checkout that is $outcome leaves the same step on the $rail rail',
      async ({ railOn, checkoutType, outcome, step, stillWatching }) => {
        const checkout = await runCheckout(railOn, checkoutType, outcome)

        expect(checkout.checkoutStep.value).toBe(step)
        expect(checkout.isPolling.value).toBe(stillWatching)
        // Whatever the outcome, the attempt is over: a checkout left busy is
        // a dialog the customer cannot leave or retry from.
        expect(checkout.isSubscribing.value).toBe(false)
      },
    )

    // Parked rather than settled inline, so this pair crosses the rails on the
    // operation read too: a reactivation the server charges for is the one
    // that leaves an operation behind.
    it.for(RAILS)(
      'a reactivation sends its confirmation on the $rail rail and succeeds',
      async ({ railOn }) => {
        const checkout = await runCheckout(
          railOn,
          'change',
          'parked then settles',
          true,
        )

        expect(mockSubscribe).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ confirmReactivation: true }),
        )
        expect(checkout.checkoutStep.value).toBe('success')
        expect(checkout.isPolling.value).toBe(true)
      },
    )
  })

  describe('handleBackToPricing', () => {
    it('surfaces a subscription operation recovered from billing status', async () => {
      Object.assign(useBillingOperationStore(), {
        subscriptionActionOperation: {
          opId: 'op-recovered-3ds',
          status: 'pending',
          workspaceId: 'workspace-1',
          actionUrl: 'https://verify.example/sensitive-token',
        },
      })

      const checkout = await setup()

      expect(checkout.activeCheckoutActionUrl.value).toBe(
        'https://verify.example/sensitive-token',
      )
      expect(checkout.isPolling.value).toBe(true)
    })

    it('surfaces recovered failed authentication and releases the confirm action', async () => {
      Object.assign(useBillingOperationStore(), {
        subscriptionActionOperation: {
          opId: 'op-recovered-3ds',
          status: 'pending',
          workspaceId: 'workspace-1',
          authenticationState: 'failed_retryable',
          errorMessage: 'Challenge was closed',
          canRetryAuthentication: false,
          isAuthenticating: false,
        },
      })

      const checkout = await setup()

      expect(checkout.authenticationState.value).toBe('failed_retryable')
      expect(checkout.isPolling.value).toBe(false)
    })

    it('resets to pricing step and clears preview data', async () => {
      const checkout = await setup()
      checkout.checkoutStep.value = 'preview'
      checkout.previewData.value = {} as never

      checkout.handleBackToPricing()

      expect(checkout.checkoutStep.value).toBe('pricing')
      expect(checkout.previewData.value).toBeNull()
    })

    it('clears the selected team stop', async () => {
      const checkout = await setup()
      await checkout.handleSubscribeTeamClick({
        stop: { id: 'team_400', usd: 400, credits: 84_400, discountedUsd: 380 },
        billingCycle: 'yearly',
      })

      checkout.handleBackToPricing()

      expect(checkout.checkoutStep.value).toBe('pricing')
      expect(checkout.selectedTeamStop.value).toBeNull()
    })

    it('keeps the active payment preview open while polling', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.checkoutStep.value = 'preview'
      checkout.selectedTierKey.value = 'standard'
      mockSubscribe.mockResolvedValueOnce({
        status: 'pending_payment',
        billing_op_id: 'op-pending',
      })
      vi.mocked(useBillingOperationStore().getOperation).mockImplementation(
        (opId) =>
          opId === 'op-pending'
            ? billingOperation({
                status: 'pending',
                workspaceId: 'workspace-1',
              })
            : undefined,
      )
      let resolveOperation!: (operation: BillingOperation) => void
      vi.mocked(
        useBillingOperationStore().startOperation,
      ).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOperation = resolve
          }),
      )

      const payment = checkout.handleAddCreditCard()
      await vi.waitFor(() =>
        expect(
          useBillingOperationStore().startOperation,
        ).toHaveBeenCalledOnce(),
      )
      checkout.handleBackToPricing()

      expect(checkout.checkoutStep.value).toBe('preview')

      resolveOperation(billingOperation({ status: 'failed' }))
      await payment
    })

    it('keeps the confirmation open while a submit is in flight', async () => {
      const checkout = await setup()
      checkout.checkoutStep.value = 'preview'
      checkout.isSubscribing.value = true

      checkout.handleBackToPricing()

      expect(checkout.checkoutStep.value).toBe('preview')
    })

    it('does not apply an operation result after switching workspaces', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      mockSubscribe.mockResolvedValueOnce({
        status: 'pending_payment',
        billing_op_id: 'op-pending',
      })
      vi.mocked(useBillingOperationStore().getOperation).mockReturnValue(
        billingOperation({
          status: 'pending',
          workspaceId: 'workspace-1',
          actionUrl: 'https://verify.example/sensitive-token',
        }),
      )
      let resolveOperation!: (operation: BillingOperation) => void
      vi.mocked(
        useBillingOperationStore().startOperation,
      ).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOperation = resolve
          }),
      )

      const payment = checkout.handleAddCreditCard()
      await vi.waitFor(() =>
        expect(
          useBillingOperationStore().startOperation,
        ).toHaveBeenCalledOnce(),
      )

      expect(checkout.activeCheckoutActionUrl.value).not.toBeNull()

      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspaceId: 'workspace-2',
      })

      expect(checkout.activeCheckoutActionUrl.value).toBeNull()
      expect(checkout.isPolling.value).toBe(false)

      resolveOperation(
        billingOperation({
          status: 'succeeded',
          workspaceId: 'workspace-1',
        }),
      )
      await payment

      expect(checkout.checkoutStep.value).not.toBe('success')
    })
  })

  describe('busy continuity through checkout', () => {
    async function startPendingCheckout(operation: Partial<BillingOperation>) {
      const checkout = await setupWithApprovedPreview()
      checkout.checkoutStep.value = 'preview'
      checkout.selectedTierKey.value = 'standard'
      mockSubscribe.mockResolvedValueOnce({
        status: 'pending_payment',
        billing_op_id: 'op-busy',
      })
      vi.mocked(useBillingOperationStore().getOperation).mockImplementation(
        (opId) =>
          opId === 'op-busy' ? billingOperation(operation) : undefined,
      )
      let resolveOperation!: (operation: BillingOperation) => void
      vi.mocked(
        useBillingOperationStore().startOperation,
      ).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOperation = resolve
          }),
      )
      const payment = checkout.handleAddCreditCard()
      await vi.waitFor(() =>
        expect(
          useBillingOperationStore().startOperation,
        ).toHaveBeenCalledOnce(),
      )
      return { checkout, payment, finish: () => resolveOperation }
    }

    it('stays busy while this tab drives the payment challenge', async () => {
      const { checkout, payment, finish } = await startPendingCheckout({
        status: 'pending',
        workspaceId: 'workspace-1',
        authenticationState: 'requires_action',
        isAuthenticating: true,
      })

      expect(checkout.isPolling.value).toBe(true)

      finish()(
        billingOperation({ status: 'failed', workspaceId: 'workspace-1' }),
      )
      await payment
    })

    it('releases the confirm action while parked on a challenge the customer abandoned', async () => {
      const { checkout, payment, finish } = await startPendingCheckout({
        status: 'pending',
        workspaceId: 'workspace-1',
        authenticationState: 'requires_action',
        isAuthenticating: false,
      })

      expect(checkout.isPolling.value).toBe(false)

      finish()(
        billingOperation({ status: 'failed', workspaceId: 'workspace-1' }),
      )
      await payment
    })

    it('stays busy from settlement until the success step takes over', async () => {
      const { checkout, payment, finish } = await startPendingCheckout({
        status: 'succeeded',
        workspaceId: 'workspace-1',
      })

      expect(checkout.isPolling.value).toBe(true)
      expect(checkout.checkoutStep.value).toBe('preview')

      finish()(
        billingOperation({ status: 'succeeded', workspaceId: 'workspace-1' }),
      )
      await payment
      expect(checkout.checkoutStep.value).toBe('success')
    })
  })

  describe('handleAddCreditCard', () => {
    it('fires a started event before subscribing', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-1',
      })

      await checkout.handleAddCreditCard()

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'subscription_checkout',
        stage: 'started',
        outcome: 'pending',
        tier: 'standard',
        cycle: 'yearly',
        checkout_type: 'new',
        payment_intent_source: undefined,
      })
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'operation',
        stage: 'started',
        outcome: 'pending',
        operation_type: 'subscription',
        billing_client: 'legacy',
        tier: 'standard',
        cycle: 'yearly',
        checkout_type: 'new',
        payment_intent_source: undefined,
      })
    })

    it('shows existing success immediately without owning post-response reconciliation', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-1',
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockReturnValueOnce(new Promise(() => {}))

      await checkout.handleAddCreditCard()

      expect(mockSubscribe).toHaveBeenCalledWith('standard-yearly', {
        returnUrl: 'https://platform.comfy.org/payment/success',
        cancelUrl: 'https://platform.comfy.org/payment/failed',
        confirmReactivation: false,
        attemptStartedAt: expect.any(Number),
      })
      expect(checkout.checkoutStep.value).toBe('success')
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'subscription_checkout',
        stage: 'succeeded',
        outcome: 'success',
        tier: 'standard',
        cycle: 'yearly',
        checkout_type: 'new',
        payment_intent_source: undefined,
        billing_op_id: 'op-1',
        duration_ms: expect.any(Number),
      })
      expect(
        useTelemetry()?.trackMonthlySubscriptionSucceeded,
      ).not.toHaveBeenCalled()
      expect(mockFetchStatus).toHaveBeenCalledTimes(1)
      expect(mockFetchBalance).not.toHaveBeenCalled()
    })

    it('skips begin_checkout when no user id is available', async () => {
      Object.assign(useAuthStore(), { userId: null })
      const checkout = await setupWithApprovedPreview('subscribe_to_run')
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-1',
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockResolvedValueOnce(undefined)

      await checkout.handleAddCreditCard()

      expect(useTelemetry()?.trackBeginCheckout).not.toHaveBeenCalled()
      Object.assign(useAuthStore(), { userId: 'user-1' })
    })

    it('fires begin_checkout carrying the payment intent source', async () => {
      const checkout = await setupWithApprovedPreview('subscribe_to_run')
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-1',
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockResolvedValueOnce(undefined)

      await checkout.handleAddCreditCard()

      expect(useTelemetry()?.trackBeginCheckout).toHaveBeenCalledWith({
        user_id: 'user-1',
        tier: 'standard',
        cycle: 'yearly',
        checkout_type: 'new',
        billing_op_id: 'op-1',
        payment_intent_source: 'subscribe_to_run',
      })
    })

    it('opens payment URL when needs_payment_method', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'needs_payment_method',
        billing_op_id: 'op-2',
        payment_method_url: 'https://stripe.com/pay',
      })

      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
      await checkout.handleAddCreditCard()

      expect(openSpy).toHaveBeenCalledWith('https://stripe.com/pay', '_blank')
      openSpy.mockRestore()
    })

    it('warns when the payment popup is blocked', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'needs_payment_method',
        billing_op_id: 'op-blocked',
        payment_method_url: 'https://stripe.com/pay',
      })
      const openSpy = vi.spyOn(window, 'open').mockReturnValue(null)

      await checkout.handleAddCreditCard()

      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          actions: [{ label: 'Try again', onClick: expect.any(Function) }],
          description: 'Payment popup blocked',
          kind: 'warning',
          title: 'Warning',
        }),
      ])
      expect(useBillingOperationStore().startOperation).toHaveBeenCalledWith(
        'op-blocked',
        'subscription',
        expect.objectContaining({ paymentMethodUrl: 'https://stripe.com/pay' }),
      )

      const onAction = latestPaymentRecoveryAction()
      openSpy.mockClear().mockReturnValue(window)
      onAction()
      expect(openSpy).toHaveBeenCalledExactlyOnceWith(
        'https://stripe.com/pay',
        '_blank',
      )

      checkout.handleBackToPricing()
      openSpy.mockClear()
      onAction()
      expect(openSpy).not.toHaveBeenCalled()
      openSpy.mockRestore()
    })

    it('rejects needs_payment_method without a payment URL', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'needs_payment_method',
        billing_op_id: 'op-no-url',
      })
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)

      await checkout.handleAddCreditCard()

      expect(openSpy).not.toHaveBeenCalled()
      expect(useBillingOperationStore().startOperation).not.toHaveBeenCalled()
      expect(useToast().error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ description: 'Stripe unavailable' }),
      )
      openSpy.mockRestore()
    })

    it('offers payment recovery once the poll reports the checkout parked', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'pending_payment',
        billing_op_id: 'op-parked',
      })
      vi.mocked(useBillingOperationStore().getOperation).mockReturnValue(
        billingOperation({ phase: 'awaiting_payment_method' }),
      )

      await checkout.handleAddCreditCard()

      expect(checkout.parkedCheckoutRecovery.value).toBe(true)
      // Adopted rather than skipped: the operation is still polled, so it
      // resolves on its own if the customer finishes checkout elsewhere.
      expect(useBillingOperationStore().startOperation).toHaveBeenCalledWith(
        'op-parked',
        'subscription',
        expect.any(Object),
      )
    })

    it('releases the busy state so the recovery prompt can be acted on', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'pending_payment',
        billing_op_id: 'op-parked',
      })
      vi.mocked(useBillingOperationStore().getOperation).mockReturnValue(
        billingOperation({ phase: 'awaiting_payment_method' }),
      )

      await checkout.handleAddCreditCard()

      expect(checkout.parkedCheckoutRecovery.value).toBe(true)
      // The parents fold isPolling into the preview's isLoading, which locks
      // the prompt's own button and Back. A checkout waiting on the customer
      // must not read as busy, even though we keep polling it.
      expect(checkout.isPolling.value).toBe(false)
    })

    it('releases the submit-busy state on the legacy path too', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'pending_payment',
        billing_op_id: 'op-parked',
      })
      vi.mocked(useBillingOperationStore().getOperation).mockReturnValue(
        billingOperation({ phase: 'awaiting_payment_method' }),
      )
      let resolveOperation!: (operation: BillingOperation) => void
      vi.mocked(
        useBillingOperationStore().startOperation,
      ).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOperation = resolve
          }),
      )

      const payment = checkout.handleAddCreditCard()
      await vi.waitFor(() =>
        expect(
          useBillingOperationStore().startOperation,
        ).toHaveBeenCalledOnce(),
      )

      expect(checkout.parkedCheckoutRecovery.value).toBe(true)
      expect(checkout.isSubscribing.value).toBe(false)
      expect(checkout.isPolling.value).toBe(false)
      mockSubscribe.mockResolvedValueOnce({
        status: 'needs_payment_method',
        billing_op_id: 'op-parked',
        payment_method_url: 'https://stripe.com/pay',
      })
      await checkout.handleAddCreditCard()

      expect(mockSubscribe).toHaveBeenCalledTimes(2)

      resolveOperation(billingOperation({ status: 'pending' }))
      await payment
    })

    describe('on the SDK rail, whose subscribe resolves only once the operation settles', () => {
      type Checkout = Awaited<ReturnType<typeof setupWithApprovedPreview>>
      const PARKED_ON_CARD: RailOperation = {
        opId: 'op-parked',
        kind: 'subscription',
        status: 'pending',
        workspaceId: 'workspace-1',
        actionUrl: 'https://checkout.stripe.com/c/pay/cs_test',
        phase: 'awaiting_payment_method',
        authenticationState: null,
        isAuthenticating: false,
        canRetryAuthentication: false,
        errorMessage: null,
        cancelable: false,
      }
      const SETTLED: SettledSubscribeResponse = {
        status: 'subscribed',
        billing_op_id: 'op-parked',
        requiredPayment: true,
      }

      function selectPersonal(checkout: Checkout) {
        checkout.selectedTierKey.value = 'standard'
        checkout.selectedBillingCycle.value = 'yearly'
      }

      function holdSubscribe(): () => void {
        let settle!: (response: SettledSubscribeResponse) => void
        mockSubscribe.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              settle = resolve
            }),
        )
        return () => settle(SETTLED)
      }

      async function setupOnRail(parked?: RailOperation) {
        const rail = reactive(railStub({ subscriptionActionOperation: parked }))
        rail.getOperation = (opId) =>
          rail.subscriptionActionOperation?.opId === opId
            ? rail.subscriptionActionOperation
            : undefined
        mockSubscriptionRail.value = rail
        return { rail, checkout: await setupWithApprovedPreview() }
      }

      it.for([
        {
          plan: 'personal',
          select: selectPersonal,
          submit: (checkout: Checkout) => checkout.handleAddCreditCard(),
        },
        {
          plan: 'team',
          select: (checkout: Checkout) =>
            checkout.handleSubscribeTeamClick({
              stop: {
                id: 'team_700',
                usd: 700,
                credits: 147_700,
                discountedUsd: 665,
              },
              billingCycle: 'yearly',
            }),
          submit: (checkout: Checkout) => checkout.handleTeamSubscribe(),
        },
      ])(
        'releases the submit-busy state once the $plan checkout parks on the customer',
        async ({ select, submit }) => {
          const { rail, checkout } = await setupOnRail()
          await select(checkout)
          const settle = holdSubscribe()

          const payment = submit(checkout)
          await vi.waitFor(() => expect(mockSubscribe).toHaveBeenCalledOnce())
          expect(checkout.isSubscribing.value).toBe(true)

          rail.subscriptionActionOperation = PARKED_ON_CARD
          await nextTick()

          expect(checkout.parkedCheckoutRecovery.value).toBe(true)
          expect(checkout.isSubscribing.value).toBe(false)
          expect(checkout.isPolling.value).toBe(false)

          mockSubscribe.mockResolvedValueOnce(SETTLED)
          await submit(checkout)
          expect(mockSubscribe).toHaveBeenCalledTimes(2)

          settle()
          await payment
        },
      )

      it('releases a resubmit of a parked checkout that gets the same hosted step back', async () => {
        const { rail, checkout } = await setupOnRail(PARKED_ON_CARD)
        selectPersonal(checkout)
        const settle = holdSubscribe()

        const payment = checkout.handleAddCreditCard()
        await vi.waitFor(() => expect(mockSubscribe).toHaveBeenCalledOnce())
        expect(checkout.isSubscribing.value).toBe(true)

        rail.subscriptionActionOperation = { ...PARKED_ON_CARD }
        await nextTick()

        expect(checkout.isSubscribing.value).toBe(false)

        settle()
        await payment
      })

      it('keeps a newer attempt busy when the parked attempt before it settles', async () => {
        const { rail, checkout } = await setupOnRail()
        selectPersonal(checkout)
        const settleFirst = holdSubscribe()
        const first = checkout.handleAddCreditCard()
        await vi.waitFor(() => expect(mockSubscribe).toHaveBeenCalledOnce())
        rail.subscriptionActionOperation = PARKED_ON_CARD
        await nextTick()

        const settleSecond = holdSubscribe()
        const second = checkout.handleAddCreditCard()
        await vi.waitFor(() => expect(mockSubscribe).toHaveBeenCalledTimes(2))
        settleFirst()
        await first

        expect(checkout.isSubscribing.value).toBe(true)

        settleSecond()
        await second
      })

      it('keeps Back from leaving while the subscribe is verified, until verification times out', async () => {
        const { rail, checkout } = await setupOnRail()
        selectPersonal(checkout)
        checkout.checkoutStep.value = 'preview'
        let failSubscribe!: (error: Error) => void
        mockSubscribe.mockImplementationOnce(
          () =>
            new Promise((_, reject) => {
              failSubscribe = reject
            }),
        )
        const verifying: RailOperation = {
          ...PARKED_ON_CARD,
          actionUrl: null,
          phase: null,
        }
        const payment = checkout.handleAddCreditCard()
        await vi.waitFor(() => expect(mockSubscribe).toHaveBeenCalledOnce())
        rail.subscriptionActionOperation = { ...PARKED_ON_CARD, phase: null }
        await nextTick()
        rail.subscriptionActionOperation = undefined
        rail.getOperation = () => verifying
        await nextTick()

        checkout.handleBackToPricing()
        expect(checkout.checkoutStep.value).toBe('preview')

        rail.getOperation = () => ({ ...verifying, status: 'timeout' })
        failSubscribe(new Error('Subscription verification timed out'))
        await payment
        checkout.handleBackToPricing()

        expect(checkout.checkoutStep.value).toBe('pricing')
      })
    })

    it("does not let a finished attempt release a newer attempt's lock", async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      vi.mocked(useBillingOperationStore().getOperation).mockReturnValue(
        billingOperation({ phase: 'awaiting_payment_method' }),
      )

      // A adopts a parked operation and releases the lock, then stays suspended.
      mockSubscribe.mockResolvedValueOnce({
        status: 'pending_payment',
        billing_op_id: 'op-parked',
      })
      let resolveA!: (operation: BillingOperation) => void
      vi.mocked(
        useBillingOperationStore().startOperation,
      ).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveA = resolve
          }),
      )
      const attemptA = checkout.handleAddCreditCard()
      await vi.waitFor(() =>
        expect(
          useBillingOperationStore().startOperation,
        ).toHaveBeenCalledOnce(),
      )

      // B takes the lock and is held inside subscribe().
      let releaseB!: () => void
      mockSubscribe.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseB = () =>
              resolve({
                status: 'needs_payment_method',
                billing_op_id: 'op-b',
                payment_method_url: 'https://stripe.com/pay',
              })
          }),
      )
      const attemptB = checkout.handleAddCreditCard()
      await vi.waitFor(() => expect(mockSubscribe).toHaveBeenCalledTimes(2))

      // A finishes. Its finally must not hand B's lock to C.
      resolveA(billingOperation({ status: 'pending' }))
      await attemptA

      await checkout.handleAddCreditCard()
      expect(mockSubscribe).toHaveBeenCalledTimes(2)

      releaseB()
      await attemptB
    })

    it('keeps polling an operation parked on an invoice instead of prompting', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'pending_payment',
        billing_op_id: 'op-3ds',
      })
      // Also blocked on the customer, but it needs authentication rather than a
      // card — actionUrl drives that, and offering this prompt would misdirect.
      vi.mocked(useBillingOperationStore().getOperation).mockReturnValue(
        billingOperation({ phase: 'awaiting_invoice_payment' }),
      )

      await checkout.handleAddCreditCard()

      expect(checkout.parkedCheckoutRecovery.value).toBe(false)
    })

    it('keeps polling when the server reports no phase at all', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'pending_payment',
        billing_op_id: 'op-unknown-phase',
      })
      // Absent is no claim, never an implied in_progress — but it is equally
      // not a license to stop polling and prompt.
      vi.mocked(useBillingOperationStore().getOperation).mockReturnValue(
        billingOperation({ phase: null }),
      )

      await checkout.handleAddCreditCard()

      expect(checkout.parkedCheckoutRecovery.value).toBe(false)
    })

    it('keeps polling a pending payment that is not parked', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'pending_payment',
        billing_op_id: 'op-live',
      })

      await checkout.handleAddCreditCard()

      expect(checkout.parkedCheckoutRecovery.value).toBe(false)
      expect(useBillingOperationStore().startOperation).toHaveBeenCalledWith(
        'op-live',
        'subscription',
        expect.any(Object),
      )
    })

    it('advances to success once the async payment operation succeeds', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'needs_payment_method',
        billing_op_id: 'op-async-1',
        payment_method_url: 'https://stripe.com/pay',
      })
      vi.mocked(
        useBillingOperationStore().startOperation,
      ).mockResolvedValueOnce(
        billingOperation({
          status: 'succeeded',
          workspaceId: 'workspace-1',
        }),
      )
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)

      await checkout.handleAddCreditCard()

      expect(useBillingOperationStore().startOperation).toHaveBeenCalledWith(
        'op-async-1',
        'subscription',
        {
          tier: 'standard',
          cycle: 'yearly',
          checkoutType: 'new',
          paymentIntentSource: undefined,
          attemptStartedAt: expect.any(Number),
          paymentMethodUrl: 'https://stripe.com/pay',
        },
      )
      expect(checkout.checkoutStep.value).toBe('success')
      openSpy.mockRestore()
    })

    it('stays on the confirm step when the async operation does not succeed', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      checkout.checkoutStep.value = 'preview'
      mockSubscribe.mockResolvedValueOnce({
        status: 'pending_payment',
        billing_op_id: 'op-async-2',
      })
      vi.mocked(
        useBillingOperationStore().startOperation,
      ).mockResolvedValueOnce(
        billingOperation({
          status: 'failed',
        }),
      )

      await checkout.handleAddCreditCard()

      expect(useBillingOperationStore().startOperation).toHaveBeenCalledWith(
        'op-async-2',
        'subscription',
        {
          tier: 'standard',
          cycle: 'yearly',
          checkoutType: 'new',
          paymentIntentSource: undefined,
          attemptStartedAt: expect.any(Number),
        },
      )
      expect(checkout.checkoutStep.value).toBe('preview')
    })

    it('persists the pending attempt until its operation becomes terminal', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'creator'
      checkout.selectedBillingCycle.value = 'monthly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'pending_payment',
        billing_op_id: 'op-alipay',
      })
      let resolveOperation!: (operation: BillingOperation) => void
      vi.mocked(
        useBillingOperationStore().startOperation,
      ).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOperation = resolve
          }),
      )

      const payment = checkout.handleAddCreditCard()
      await vi.waitFor(() => {
        expect(
          JSON.parse(
            sessionStorage.getItem('comfy:pending-subscription-checkout') ??
              'null',
          ),
        ).toMatchObject({
          operationId: 'op-alipay',
          workspaceId: 'workspace-1',
          selection: {
            planMode: 'personal',
            tierKey: 'creator',
            billingCycle: 'monthly',
          },
        })
      })

      resolveOperation(
        billingOperation({ status: 'failed', workspaceId: 'workspace-1' }),
      )
      await payment

      expect(
        sessionStorage.getItem('comfy:pending-subscription-checkout'),
      ).toBeNull()
    })

    it('persists pending checkout context on the legacy Stripe rail', async () => {
      mockShouldUseWorkspaceBilling.value = false
      const checkout = await setup()
      checkout.selectedTierKey.value = 'creator'
      checkout.selectedBillingCycle.value = 'monthly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'pending_payment',
        billing_op_id: 'op-legacy-alipay',
      })
      let resolveOperation!: (operation: BillingOperation) => void
      vi.mocked(
        useBillingOperationStore().startOperation,
      ).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOperation = resolve
          }),
      )

      const payment = checkout.handleAddCreditCard()
      await vi.waitFor(() => expect(mockSubscribe).toHaveBeenCalledOnce())
      await vi.waitFor(() => {
        expect(
          JSON.parse(
            sessionStorage.getItem('comfy:pending-subscription-checkout') ??
              'null',
          ),
        ).toMatchObject({
          operationId: 'op-legacy-alipay',
          workspaceId: 'workspace-1',
          ownerUid: 'user-1',
          selection: {
            planMode: 'personal',
            tierKey: 'creator',
            billingCycle: 'monthly',
          },
          attemptedAt: expect.any(Number),
        })
      })

      resolveOperation(
        billingOperation({ status: 'failed', workspaceId: 'workspace-1' }),
      )
      await payment

      expect(
        sessionStorage.getItem('comfy:pending-subscription-checkout'),
      ).toBeNull()
    })

    it('shows error toast on subscribe failure', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockRejectedValueOnce(new Error('Payment failed'))

      await checkout.handleAddCreditCard()

      expect(useToast().error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ description: 'Payment failed' }),
      )
      expect(useTelemetry()?.trackBeginCheckout).not.toHaveBeenCalled()
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'subscription_checkout',
        stage: 'failed',
        outcome: 'failure',
        tier: 'standard',
        cycle: 'yearly',
        checkout_type: 'new',
        payment_intent_source: undefined,
        failure_category: 'unknown',
        duration_ms: expect.any(Number),
      })
    })

    it('reports an empty workspace response as a sanitized failure', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce(undefined)

      await checkout.handleAddCreditCard()

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'subscription_checkout',
        stage: 'failed',
        outcome: 'failure',
        tier: 'standard',
        cycle: 'yearly',
        checkout_type: 'new',
        payment_intent_source: undefined,
        failure_category: 'unknown',
        error_code: 'missing_checkout_response',
        duration_ms: expect.any(Number),
      })
    })

    it('does not report an empty legacy checkout launch as failure', async () => {
      mockShouldUseWorkspaceBilling.value = false
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce(undefined)

      await checkout.handleAddCreditCard()

      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalled()
    })

    it('does not submit when workspace ownership is revoked', async () => {
      const canChangeSeats = ref(true)
      const canSubscribeSelfServe = ref(true)
      useBillingCapabilities().canChangeSeats = computed(
        () => canChangeSeats.value,
      )
      useBillingCapabilities().canSubscribeSelfServe = computed(
        () => canSubscribeSelfServe.value,
      )

      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockPermissions.value.canManageSubscription = false
      canChangeSeats.value = false
      canSubscribeSelfServe.value = false

      await checkout.handleAddCreditCard()

      expect(mockSubscribe).not.toHaveBeenCalled()
    })
  })

  describe('handleConfirmTransition', () => {
    it('transitions to success step on subscribed status', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-3',
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockResolvedValueOnce(undefined)

      await checkout.handleConfirmTransition()

      expect(checkout.checkoutStep.value).toBe('success')
      expect(
        useTelemetry()?.trackMonthlySubscriptionSucceeded,
      ).not.toHaveBeenCalled()
    })

    it('clears the error toasts of earlier attempts once a retry succeeds', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockRejectedValueOnce(
        new Error('Your bank declined this payment.'),
      )
      await checkout.handleConfirmTransition()
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          description: 'Your bank declined this payment.',
          kind: 'error',
          title: 'Error',
        }),
      ])

      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-3',
      })
      await checkout.handleConfirmTransition()

      expect(checkout.checkoutStep.value).toBe('success')
      expect(useToast().toasts).toEqual([])
    })

    it('counts the conversion and announces a subscribe the server charged for', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-3',
        requiredPayment: true,
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockResolvedValueOnce(undefined)

      await checkout.handleConfirmTransition()

      expect(
        useTelemetry()?.trackMonthlySubscriptionSucceeded,
      ).toHaveBeenCalledExactlyOnceWith({
        tier: 'standard',
        cycle: 'yearly',
        checkout_type: 'new',
        payment_intent_source: undefined,
        billing_op_id: 'op-3',
      })
      expect(useToast().success).toHaveBeenCalledWith('Subscription updated', {
        duration: 5000,
      })
    })

    it('counts neither for a subscribe the server activated without a payment', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-3',
        requiredPayment: false,
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockResolvedValueOnce(undefined)

      await checkout.handleConfirmTransition()

      expect(checkout.checkoutStep.value).toBe('success')
      expect(
        useTelemetry()?.trackMonthlySubscriptionSucceeded,
      ).not.toHaveBeenCalled()
      expect(useToast().toasts).toEqual([])
    })

    it('shows error toast on failure', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockRejectedValueOnce(new Error('Transition error'))

      await checkout.handleConfirmTransition()

      expect(useToast().error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ description: 'Transition error' }),
      )
    })

    it('returns to pricing when reactivation payment recovery fails', async () => {
      mockSubscription.value = { isCancelled: true }
      mockPreviewSubscribe.mockRejectedValueOnce(
        errorWithCode('SUBSCRIPTION_PAYMENT_REQUIRED'),
      )
      mockGetPaymentPortalUrl.mockRejectedValueOnce(
        new Error('Portal unavailable'),
      )
      const checkout = await setup()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      checkout.previewData.value = {} as never

      await checkout.handleConfirmTransition()

      expect(checkout.checkoutStep.value).toBe('pricing')
      expect(checkout.previewData.value).toBeNull()
      expect(mockSubscribe).not.toHaveBeenCalled()
    })

    it('recovers payment failure while refreshing an expired quote', async () => {
      mockSubscribe.mockRejectedValueOnce(
        errorWithCode('PRORATION_QUOTE_EXPIRED', 'Quote expired'),
      )
      mockPreviewSubscribe.mockRejectedValueOnce(
        errorWithCode('SUBSCRIPTION_PAYMENT_REQUIRED'),
      )
      const checkout = await setup()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'

      await checkout.handleConfirmTransition()

      expect(mockOpen).toHaveBeenCalledWith(
        'https://billing.stripe.com/portal',
        '_blank',
      )
      expect(useToast().toasts).toEqual([])
    })

    it('forwards confirmReactivation true when the disclosure banner reports consent', async () => {
      const checkout = await setupWithApprovedPreview()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-reactivate',
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockResolvedValueOnce(undefined)

      await checkout.handleConfirmTransition(true)

      expect(mockSubscribe).toHaveBeenCalledWith(
        'standard-yearly',
        expect.objectContaining({ confirmReactivation: true }),
      )
    })

    it('recovers a personal transition when the subscribe authority requires reactivation consent', async () => {
      mockSubscription.value = { isCancelled: false }
      const checkout = await setup()
      const preview = makeReactivationAuthorityPreview({
        effectiveAt: '2026-08-29T00:00:00Z',
        costTodayCents: 1500,
        costNextPeriodCents: 1600,
        creditsTodayCents: 3150,
        creditsNextPeriodCents: 4200,
        currentPlan: {
          slug: 'creator-monthly',
          tier: 'CREATOR',
          duration: 'MONTHLY',
          priceCents: 3500,
          creditsCents: 7400,
          periodEnd: '2026-08-29T00:00:00Z',
        },
        newPlan: {
          slug: 'standard-yearly',
          tier: 'STANDARD',
          duration: 'ANNUAL',
          priceCents: 1600,
          creditsCents: 4200,
          periodEnd: '2027-08-29T00:00:00Z',
        },
      })
      mockPreviewSubscribe.mockResolvedValueOnce({
        ...preview,
        requires_reactivation_confirmation: false,
      })
      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })
      mockSubscribe.mockRejectedValueOnce(
        Object.assign(new Error('reactivation confirmation required'), {
          code: 'REACTIVATION_CONFIRMATION_REQUIRED',
        }),
      )
      mockPreviewSubscribe.mockResolvedValueOnce(preview)

      await checkout.handleConfirmTransition()

      expect(checkout.reactivationRequired.value).toBe(true)
      expect(checkout.previewData.value).toStrictEqual(preview)
      expect(useToast().error).toHaveBeenCalledWith(
        'Error',
        expect.objectContaining({
          description: 'Reactivation confirmation required',
        }),
      )
      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'failed' }),
      )
    })

    it('keeps a pinned immediate duration-change quote when time-derived values drift', async () => {
      mockSubscription.value = { isCancelled: true }
      const checkout = await setup()
      const currentPlan = {
        slug: 'creator-monthly',
        tier: 'CREATOR',
        duration: 'MONTHLY',
        price_cents: 3500,
        credits_cents: 7400,
        period_end: '2026-08-29T00:00:00Z',
      }
      const newPlan = {
        slug: 'standard-yearly',
        tier: 'STANDARD',
        duration: 'ANNUAL',
        price_cents: 1600,
        credits_cents: 4200,
        period_end: '2027-08-29T00:00:00Z',
      }
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'duration_change',
        promotion_code: 'SAVE20',
        is_immediate: true,
        cost_today_cents: 1500,
        credits_today_cents: 3150,
        proration_at: '2026-07-29T12:00:00Z',
        current_plan: currentPlan,
        new_plan: newPlan,
      })
      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'duration_change',
        promotion_code: 'SAVE20',
        is_immediate: true,
        cost_today_cents: 1499,
        credits_today_cents: 3148,
        proration_at: '2026-07-29T12:05:00Z',
        current_plan: currentPlan,
        new_plan: newPlan,
      })
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-personal-quoted-reactivation',
      })

      await checkout.handleConfirmTransition(true)

      expect(mockPreviewSubscribe).toHaveBeenCalledTimes(2)
      expect(mockPreviewSubscribe).toHaveBeenLastCalledWith(
        'standard-yearly',
        expect.objectContaining({ promotionCode: 'SAVE20' }),
      )
      expect(mockSubscribe).toHaveBeenCalledWith(
        'standard-yearly',
        expect.objectContaining({
          confirmReactivation: true,
          prorationAt: '2026-07-29T12:00:00Z',
        }),
      )
    })

    it('refreshes an expired personal quote and submits only after reconfirmation', async () => {
      mockSubscription.value = { isCancelled: true }
      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 1500,
        proration_at: '2026-07-29T12:00:00Z',
      })
      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 1499,
        proration_at: '2026-07-29T12:14:00Z',
      })
      mockSubscribe.mockRejectedValueOnce(
        Object.assign(new Error('Quote expired'), {
          code: 'PRORATION_QUOTE_EXPIRED',
        }),
      )
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 1600,
        proration_at: '2026-07-29T12:16:00Z',
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })

      await checkout.handleConfirmTransition(true)

      expect(mockSubscribe).toHaveBeenCalledTimes(1)
      expect(checkout.previewData.value?.proration_at).toBe(
        '2026-07-29T12:16:00Z',
      )
      expect(useToast().error).toHaveBeenCalledWith(
        'Error',
        expect.objectContaining({ description: 'Reactivation amount changed' }),
      )
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'subscription_checkout',
          stage: 'failed',
          outcome: 'failure',
          tier: 'standard',
        }),
      )

      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-personal-refreshed-quote',
      })
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 1599,
        proration_at: '2026-07-29T12:16:05Z',
        current_plan: { period_end: '2026-08-29T00:00:00Z' },
      })
      await checkout.handleConfirmTransition(true)

      expect(mockSubscribe).toHaveBeenLastCalledWith(
        'standard-yearly',
        expect.objectContaining({
          confirmReactivation: true,
          prorationAt: '2026-07-29T12:16:00Z',
        }),
      )
      expect(checkout.checkoutStep.value).toBe('success')
    })

    it('keeps the confirmation open when an expired-quote refresh fails', async () => {
      mockSubscription.value = { isCancelled: true }
      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 1500,
        proration_at: '2026-07-29T12:00:00Z',
      })
      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        is_immediate: true,
        cost_today_cents: 1499,
      })
      mockSubscribe.mockRejectedValueOnce(
        Object.assign(new Error('Quote expired'), {
          code: 'PRORATION_QUOTE_EXPIRED',
        }),
      )
      mockPreviewSubscribe.mockRejectedValueOnce(new Error('Preview offline'))

      await checkout.handleConfirmTransition(true)

      expect(checkout.checkoutStep.value).toBe('preview')
      expect(useToast().error).toHaveBeenCalledWith(
        'Error',
        expect.objectContaining({ description: 'Preview offline' }),
      )
      expect(useToast().toasts).not.toContainEqual(
        expect.objectContaining({ description: 'Reactivation unavailable' }),
      )
    })

    it('blocks the subscribe and shows an error for a cancelled subscription with no confirmation', async () => {
      mockSubscription.value = { isCancelled: true }
      const checkout = await setup()
      checkout.selectedTierKey.value = 'standard'
      checkout.selectedBillingCycle.value = 'yearly'

      await checkout.handleConfirmTransition()

      expect(mockSubscribe).not.toHaveBeenCalled()
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({ kind: 'error' }),
      )
      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalled()
    })

    it('refuses to bill when a fresh preview no longer matches the confirmed charge', async () => {
      mockSubscription.value = { isCancelled: true }
      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        cost_today_cents: 1500,
      })
      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        cost_today_cents: 2000,
      })

      await checkout.handleConfirmTransition(true)

      expect(mockSubscribe).not.toHaveBeenCalled()
      expect(useToast().error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ description: 'Reactivation amount changed' }),
      )
      expect(checkout.previewData.value?.cost_today_cents).toBe(2000)

      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        cost_today_cents: 2000,
      })
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-retry-amount-changed',
      })

      await checkout.handleConfirmTransition(true)

      expect(mockSubscribe).toHaveBeenCalledWith(
        'standard-yearly',
        expect.objectContaining({ confirmReactivation: true }),
      )
      expect(checkout.checkoutStep.value).toBe('success')
    })

    it('re-previews and bills once the confirmed charge still matches', async () => {
      mockSubscription.value = { isCancelled: true }
      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        cost_today_cents: 1500,
      })
      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'upgrade',
        cost_today_cents: 1500,
      })
      mockSubscribe.mockResolvedValueOnce({
        status: 'subscribed',
        billing_op_id: 'op-reactivate-checked',
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockResolvedValueOnce(undefined)

      await checkout.handleConfirmTransition(true)

      expect(mockPreviewSubscribe).toHaveBeenCalledTimes(2)
      expect(mockSubscribe).toHaveBeenCalledWith(
        'standard-yearly',
        expect.objectContaining({ confirmReactivation: true }),
      )
      expect(checkout.checkoutStep.value).toBe('success')
    })

    it('does not submit a previewed plan after permission is revoked', async () => {
      const canChangeSeats = ref(true)
      const canSubscribeSelfServe = ref(true)
      useBillingCapabilities().canChangeSeats = computed(
        () => canChangeSeats.value,
      )
      useBillingCapabilities().canSubscribeSelfServe = computed(
        () => canSubscribeSelfServe.value,
      )

      const checkout = await setup()
      mockPreviewSubscribe.mockResolvedValueOnce({
        allowed: true,
        transition_type: 'downgrade',
      })
      await checkout.handleSubscribeClick({
        tierKey: 'standard',
        billingCycle: 'yearly',
      })
      expect(checkout.checkoutStep.value).toBe('preview')
      mockPermissions.value.canManageSubscription = false
      canChangeSeats.value = false
      canSubscribeSelfServe.value = false

      await checkout.handleConfirmTransition()

      expect(mockSubscribe).not.toHaveBeenCalled()
      expect(useTelemetry()?.trackBeginCheckout).not.toHaveBeenCalled()
      expect(emit).not.toHaveBeenCalled()
      expect(useToast().toasts).toEqual([])
    })
  })

  describe('handleResubscribe', () => {
    it('opens billing-web with the subscription intent and click-time source, and closes without resubscribing', async () => {
      mockOpenHostedBillingTab.mockReturnValue(true)
      const checkout = await setup('settings_billing_panel')

      await checkout.handleResubscribe()

      expect(mockOpenHostedBillingTab).toHaveBeenCalledWith('subscription', {
        source: 'settings_billing_panel',
      })
      expect(mockResubscribe).not.toHaveBeenCalled()
      expect(emit).toHaveBeenCalledWith('close', false)
    })

    it('falls back to resubscribing in place when the opener returns false', async () => {
      mockOpenHostedBillingTab.mockReturnValue(false)
      const checkout = await setup('subscribe_to_run')
      mockResubscribe.mockResolvedValueOnce({
        billing_op_id: 'op-4',
        status: 'active',
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockResolvedValueOnce(undefined)

      await checkout.handleResubscribe()

      expect(mockOpenHostedBillingTab).toHaveBeenCalledWith('subscription', {
        source: 'subscribe_to_run',
      })
      expect(mockResubscribe).toHaveBeenCalled()
      expect(emit).toHaveBeenCalledWith('close', true)
    })

    it('fires a started event before resubscribe resolves', async () => {
      const checkout = await setup('subscribe_to_run')
      mockResubscribe.mockResolvedValueOnce({
        billing_op_id: 'op-4',
        status: 'active',
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockResolvedValueOnce(undefined)

      await checkout.handleResubscribe()

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'resubscribe',
        stage: 'started',
        outcome: 'pending',
        source: 'pricing_dialog',
        payment_intent_source: 'subscribe_to_run',
      })
    })

    it('emits close on success', async () => {
      const checkout = await setup('subscribe_to_run')
      mockResubscribe.mockResolvedValueOnce({
        billing_op_id: 'op-4',
        status: 'active',
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockResolvedValueOnce(undefined)

      await checkout.handleResubscribe()

      expect(mockResubscribe).toHaveBeenCalled()
      expect(emit).toHaveBeenCalledWith('close', true)
      expect(useTelemetry()?.trackResubscribeClicked).toHaveBeenCalledWith({
        source: 'pricing_dialog',
        payment_intent_source: 'subscribe_to_run',
      })
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'resubscribe',
        stage: 'succeeded',
        outcome: 'success',
        source: 'pricing_dialog',
        payment_intent_source: 'subscribe_to_run',
        duration_ms: expect.any(Number),
      })
    })

    it('shows error toast on failure', async () => {
      const checkout = await setup()
      mockResubscribe.mockRejectedValueOnce(
        new Error('Resubscribe failed for person@example.com'),
      )

      await checkout.handleResubscribe()

      expect(useToast().error).toHaveBeenCalledWith(
        'Error',
        expect.objectContaining({
          description: 'Resubscribe failed for person@example.com',
        }),
      )
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'resubscribe',
        stage: 'failed',
        outcome: 'failure',
        source: 'pricing_dialog',
        payment_intent_source: undefined,
        failure_category: 'unknown',
        duration_ms: expect.any(Number),
      })
    })

    it('does not report checkout launch as terminal legacy success', async () => {
      mockShouldUseWorkspaceBilling.value = false
      mockResubscribe.mockResolvedValueOnce(undefined)
      const checkout = await setup('subscribe_to_run')

      await checkout.handleResubscribe()

      expect(mockResubscribe).toHaveBeenCalledOnce()
      expect(useTelemetry()?.trackResubscribeClicked).toHaveBeenCalledOnce()
      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'succeeded' }),
      )
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'resubscribe',
        stage: 'started',
        outcome: 'pending',
        source: 'pricing_dialog',
        payment_intent_source: 'subscribe_to_run',
      })
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledTimes(1)
    })

    it('fires resubscribe failure telemetry on the legacy rail too', async () => {
      mockShouldUseWorkspaceBilling.value = false
      const workspaceApiError = new WorkspaceApiError('checkout rejected', 500)
      mockResubscribe.mockRejectedValueOnce(workspaceApiError)
      const checkout = await setup()

      await checkout.handleResubscribe()

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'resubscribe',
        stage: 'failed',
        outcome: 'failure',
        source: 'pricing_dialog',
        payment_intent_source: undefined,
        failure_category: 'api_rejected',
      })
    })

    it('resubscribes on the legacy rail even though the server withholds can_reactivate', async () => {
      useBillingCapabilities().canReactivate = computed(() => false)
      mockCanReactivatePlan.value = true
      const checkout = await setup()
      mockResubscribe.mockResolvedValueOnce({
        billing_op_id: 'op-legacy-rail',
        status: 'active',
      })
      mockFetchStatus.mockResolvedValueOnce(undefined)
      mockFetchBalance.mockResolvedValueOnce(undefined)

      await checkout.handleResubscribe()

      expect(emit).toHaveBeenCalledWith('close', true)
      expect(mockResubscribe).toHaveBeenCalled()
    })

    it('does not resubscribe for a member', async () => {
      mockPermissions.value.canManageSubscriptionLifecycle = false
      useBillingCapabilities().canReactivate = computed(() => false)
      mockCanReactivatePlan.value = false
      const checkout = await setup()

      await checkout.handleResubscribe()

      expect(mockResubscribe).not.toHaveBeenCalled()
      expect(useTelemetry()?.trackResubscribeClicked).not.toHaveBeenCalled()
    })

    it('does not resubscribe when the server denies reactivation to a client-side owner', async () => {
      useBillingCapabilities().canReactivate = computed(() => false)
      mockCanReactivatePlan.value = false
      const checkout = await setup()

      await checkout.handleResubscribe()

      expect(mockResubscribe).not.toHaveBeenCalled()
      expect(useTelemetry()?.trackResubscribeClicked).not.toHaveBeenCalled()
    })

    it('emits started before the awaited resubscribe call resolves', async () => {
      const callOrder: string[] = []
      mockResubscribe.mockImplementationOnce(async () => {
        callOrder.push('resubscribe')
        return { billing_op_id: 'op-4', status: 'active' }
      })
      vi.mocked(useTelemetry()?.trackBillingEvent)?.mockImplementationOnce(
        (event: { stage: string }) => {
          callOrder.push(`trackBillingEvent:${event.stage}`)
        },
      )
      const checkout = await setup('subscribe_to_run')

      await checkout.handleResubscribe()

      expect(callOrder.indexOf('trackBillingEvent:started')).toBeLessThan(
        callOrder.indexOf('resubscribe'),
      )
    })
  })
})
