import type {
  BillingStatusResponse,
  SubscribeResponse,
} from '@comfyorg/billing-core'
import { useTelemetry } from '@comfyorg/telemetry'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { computed, effectScope, nextTick, ref } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { onBillingRefresh } from '@/platform/billing/billingRefresh'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import {
  CancellationScopeChangedError,
  useWorkspaceBilling,
} from '@/platform/billing/composables/useWorkspaceBilling'
import { disarmHostedBillingReturnRefresh } from '@/platform/billing/openHostedBillingTab'
import { useBillingSdkStore } from '@/platform/billing/sdk/billingSdkStore'
import { useBillingOperationStore } from '@/platform/billing/stores/billingOperationStore'
import { WorkspaceApiError as mockWorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import { billingOperation } from './billingOperationTestUtils'

const mockWorkspaceApi = vi.hoisted(() => ({
  getBillingStatus: vi.fn(),
  getBillingBalance: vi.fn(),
  getBillingOpStatus: vi.fn(),
  subscribe: vi.fn(),
  previewSubscribe: vi.fn(),
  getPaymentPortalUrl: vi.fn(),
  cancelSubscription: vi.fn(),
  resubscribe: vi.fn(),
  createTopup: vi.fn(),
}))

const mockBillingPlans = vi.hoisted(() => ({
  plans: { value: [] as unknown[] },
  currentPlanSlug: { value: null as string | null },
  error: { value: null as string | null },
  fetchPlans: vi.fn(),
}))

const mockReportError = vi.hoisted(() => vi.fn())

vi.mock<unknown>(import('@/platform/billing/api/billingApi'), () => ({
  billingApi: mockWorkspaceApi,
}))

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

vi.mock<unknown>(
  import('@/platform/billing/subscription/composables/useBillingPlans'),
  () => ({
    useBillingPlans: () => mockBillingPlans,
  }),
)

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError,
}))

const mockRail = vi.hoisted(() => ({
  enabled: false,
  subscriptionRouteAvailable: true,
  openPaymentPortal: vi.fn(),
  cancelSubscription: vi.fn(),
}))

vi.mock<unknown>(
  import('@/platform/billing/composables/useSubscriptionRail'),
  () => ({
    useSubscriptionRail: () => (mockRail.enabled ? mockRail : null),
  }),
)

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('firebase/auth'))
vi.mock(import('@/composables/useFeatureFlags'), { spy: true })

// Pins the billing family the hosted route derives; an unmapped one fails closed to the provider.
vi.mock(import('@/config/comfyApi'), () => ({
  getComfyCloudBaseUrl: () => 'https://testcloud.comfy.org',
}))

let scope: ReturnType<typeof effectScope> | undefined

function setupBilling() {
  scope?.stop()
  scope = effectScope()
  const billing = scope.run(() => useWorkspaceBilling())
  if (!billing) {
    throw new Error('Failed to create billing composable')
  }
  return billing
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, reject, resolve }
}

const activeStatus = {
  ended_at: null,
  is_active: true,
  max_seats: 73,
  occupied_seats: 72,
  has_funds: true,
  team_credit_stop: null,
  scheduled_change: null,
  subscription_status: 'active' as const,
  subscription_tier: 'CREATOR' as const,
  subscription_duration: 'MONTHLY' as const,
  plan_slug: 'creator-monthly',
  renewal_date: '2026-05-01T00:00:00Z',
}

const freeStatus = {
  is_active: true,
  max_seats: 0,
  occupied_seats: 100,
  has_funds: true,
  team_credit_stop: null,
  scheduled_change: null,
  subscription_tier: 'FREE' as const,
  plan_slug: 'free',
}

const zeroBalance = {
  amount_micros: 0,
  currency: 'USD',
}

const positiveBalance = {
  amount_micros: 5_000_000,
  currency: 'USD',
  effective_balance_micros: 5_000_000,
  prepaid_balance_micros: 3_000_000,
  cloud_credit_balance_micros: 2_000_000,
}

const subscribeResponses = [
  {
    billing_op_id: 'op-subscribed',
    status: 'subscribed',
  },
  {
    billing_op_id: 'op-needs-payment-method',
    status: 'needs_payment_method',
    payment_method_url: 'https://billing.example/payment-method',
  },
  {
    billing_op_id: 'op-pending-payment',
    status: 'pending_payment',
  },
] satisfies SubscribeResponse[]

beforeEach(() => {
  vi.mocked(useBillingOperationStore().getOperation).mockReturnValue(undefined)
  vi.mocked(useBillingOperationStore().startOperation).mockResolvedValue(
    billingOperation(),
  )
})

beforeEach(() => {
  Object.assign(useTeamWorkspaceStore(), {
    activeWorkspace: { id: 'workspace-1' },
  })
})

describe('useWorkspaceBilling', () => {
  beforeEach(() => {
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspace: { id: 'workspace-1' },
    })
    mockBillingPlans.plans.value = []
    mockBillingPlans.currentPlanSlug.value = null
    mockBillingPlans.error.value = null
    mockBillingPlans.fetchPlans.mockResolvedValue(undefined)
  })

  afterEach(() => {
    scope?.stop()
    scope = undefined
    mockRail.enabled = false
  })

  describe('initialize', () => {
    it('fetches status, balance, and plans in parallel then marks initialized', async () => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)

      const billing = setupBilling()
      await billing.initialize()

      expect(mockWorkspaceApi.getBillingStatus).toHaveBeenCalledTimes(1)
      expect(mockWorkspaceApi.getBillingBalance).toHaveBeenCalledTimes(1)
      expect(mockBillingPlans.fetchPlans).toHaveBeenCalledTimes(1)
      expect(billing.isInitialized.value).toBe(true)
      expect(billing.isLoading.value).toBe(false)
      expect(billing.maxSeats.value).toBe(73)
      expect(billing.occupiedSeats.value).toBe(72)
    })

    it('is a no-op after first successful initialize', async () => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)

      const billing = setupBilling()
      await billing.initialize()
      await billing.initialize()

      expect(mockWorkspaceApi.getBillingStatus).toHaveBeenCalledTimes(1)
    })

    it('re-fetches balance when free tier starts with zero credits', async () => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(freeStatus)
      mockWorkspaceApi.getBillingBalance
        .mockResolvedValueOnce(zeroBalance)
        .mockResolvedValueOnce({
          amount_micros: 1_000_000,
          currency: 'USD',
        })

      const billing = setupBilling()
      await billing.initialize()

      expect(mockWorkspaceApi.getBillingBalance).toHaveBeenCalledTimes(2)
      expect(billing.balance.value?.amountMicros).toBe(1_000_000)
    })

    it('does not ask for the balance when the member may not see it', async () => {
      Object.assign(useBillingCapabilities(), {
        canViewWorkspaceUsage: computed(() =>
          receiveServerFact('can_view_workspace_usage', false),
        ),
      })
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)

      const billing = setupBilling()
      await billing.initialize()

      expect(mockWorkspaceApi.getBillingBalance).not.toHaveBeenCalled()
      expect(billing.balance.value).toBeNull()
      expect(billing.isInitialized.value).toBe(true)
    })

    it.for(['FORBIDDEN', 'ACCESS_DENIED'])(
      'treats a refused balance (%s) as hidden once capabilities say so',
      async (code) => {
        const canView = ref(true)
        Object.assign(useBillingCapabilities(), {
          canViewWorkspaceUsage: computed(() =>
            receiveServerFact('can_view_workspace_usage', canView.value),
          ),
          refresh: vi.fn(async () => {
            canView.value = false
          }),
        })
        mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)
        mockWorkspaceApi.getBillingBalance.mockRejectedValue(
          new mockWorkspaceApiError('refused', 403, code),
        )

        const billing = setupBilling()
        await billing.initialize()

        expect(billing.balance.value).toBeNull()
        expect(billing.isInitialized.value).toBe(true)
        expect(billing.error.value).toBeNull()
      },
    )

    it('stops loading when the capabilities hide a balance already in flight', async () => {
      const canView = ref(true)
      Object.assign(useBillingCapabilities(), {
        canViewWorkspaceUsage: computed(() =>
          receiveServerFact('can_view_workspace_usage', canView.value),
        ),
      })
      let answer: (balance: typeof positiveBalance) => void = () => {}
      mockWorkspaceApi.getBillingBalance.mockReturnValue(
        new Promise((resolve) => (answer = resolve)),
      )

      const billing = setupBilling()
      const inFlight = billing.fetchBalance()
      expect(billing.isLoading.value).toBe(true)
      canView.value = false
      await billing.fetchBalance()
      answer(positiveBalance)
      await inFlight

      expect(billing.isLoading.value).toBe(false)
      expect(billing.balance.value).toBeNull()
    })

    it('ignores a balance that arrives after the capabilities hid it', async () => {
      const canView = ref(true)
      Object.assign(useBillingCapabilities(), {
        canViewWorkspaceUsage: computed(() =>
          receiveServerFact('can_view_workspace_usage', canView.value),
        ),
      })
      let answer: (balance: typeof positiveBalance) => void = () => {}
      mockWorkspaceApi.getBillingBalance.mockReturnValue(
        new Promise((resolve) => (answer = resolve)),
      )

      const billing = setupBilling()
      const inFlight = billing.fetchBalance()
      canView.value = false
      await nextTick()
      answer(positiveBalance)
      await inFlight

      expect(billing.balance.value).toBeNull()
      expect(billing.isLoading.value).toBe(false)
    })

    it('clears an earlier failed read once the capabilities hide the balance', async () => {
      const canView = ref(true)
      Object.assign(useBillingCapabilities(), {
        canViewWorkspaceUsage: computed(() =>
          receiveServerFact('can_view_workspace_usage', canView.value),
        ),
      })
      mockWorkspaceApi.getBillingBalance.mockRejectedValue(new Error('offline'))

      const billing = setupBilling()
      await billing.fetchBalance().catch(() => undefined)
      expect(billing.balanceReadFailed.value).toBe(true)
      canView.value = false
      await nextTick()

      expect(billing.balanceReadFailed.value).toBe(false)
    })

    it('drops a balance it already holds when the capabilities hide it', async () => {
      const canView = ref(true)
      Object.assign(useBillingCapabilities(), {
        canViewWorkspaceUsage: computed(() =>
          receiveServerFact('can_view_workspace_usage', canView.value),
        ),
      })
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)

      const billing = setupBilling()
      await billing.fetchBalance()
      expect(billing.balance.value).not.toBeNull()
      canView.value = false
      await nextTick()

      expect(billing.balance.value).toBeNull()
    })

    it('keeps an owner balance while the capabilities reload', async () => {
      const resolved = ref(true)
      Object.assign(useBillingCapabilities(), {
        hasResolvedCapabilities: computed(() => resolved.value),
        snapshotAuthoritative: computed(() => resolved.value),
        canViewWorkspaceUsage: computed(() =>
          receiveServerFact('can_view_workspace_usage', resolved.value),
        ),
      })
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)

      const billing = setupBilling()
      await billing.fetchBalance()
      resolved.value = false
      await nextTick()

      expect(billing.balance.value).not.toBeNull()
    })

    it.for([
      { answer: false, requests: 0 },
      { answer: true, requests: 1 },
    ])(
      'waits for the capabilities before reading the balance (can view: $answer)',
      async ({ answer, requests }) => {
        const resolved = ref(false)
        Object.assign(useBillingCapabilities(), {
          hasResolvedCapabilities: computed(() => resolved.value),
          snapshotAuthoritative: computed(() => resolved.value),
          canViewWorkspaceUsage: computed(() =>
            receiveServerFact(
              'can_view_workspace_usage',
              resolved.value && answer,
            ),
          ),
          initialize: vi.fn(async () => {
            expect(mockWorkspaceApi.getBillingBalance).not.toHaveBeenCalled()
            resolved.value = true
          }),
        })
        mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)

        const billing = setupBilling()
        await billing.fetchBalance()

        expect(mockWorkspaceApi.getBillingBalance).toHaveBeenCalledTimes(
          requests,
        )
        expect(billing.balance.value === null).toBe(!answer)
        expect(billing.isLoading.value).toBe(false)
      },
    )

    it('does not ask for the balance when the capabilities read is denied', async () => {
      Object.assign(useBillingCapabilities(), {
        hasResolvedCapabilities: computed(() => false),
        snapshotAuthoritative: computed(() => true),
        canViewWorkspaceUsage: computed(() =>
          receiveServerFact('can_view_workspace_usage', false),
        ),
      })
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)

      const billing = setupBilling()
      await billing.initialize()

      expect(mockWorkspaceApi.getBillingBalance).not.toHaveBeenCalled()
      expect(billing.balance.value).toBeNull()
      expect(billing.isInitialized.value).toBe(true)
    })

    it('treats a refused balance as hidden when the capabilities refresh is denied', async () => {
      const denied = ref(false)
      Object.assign(useBillingCapabilities(), {
        hasResolvedCapabilities: computed(() => !denied.value),
        snapshotAuthoritative: computed(() => true),
        canViewWorkspaceUsage: computed(() =>
          receiveServerFact('can_view_workspace_usage', !denied.value),
        ),
        refresh: vi.fn(async () => {
          denied.value = true
        }),
      })
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)
      mockWorkspaceApi.getBillingBalance.mockRejectedValue(
        new mockWorkspaceApiError('ACCESS_DENIED', 403, 'ACCESS_DENIED'),
      )

      const billing = setupBilling()
      await billing.initialize()

      expect(billing.balance.value).toBeNull()
      expect(billing.balanceReadFailed.value).toBe(false)
      expect(billing.error.value).toBeNull()
      expect(billing.isInitialized.value).toBe(true)
    })

    it('absorbs a refused balance when only the refresh reports the denial', async () => {
      let denied = false
      Object.assign(useBillingCapabilities(), {
        hasResolvedCapabilities: {
          get value() {
            return !denied
          },
        },
        snapshotAuthoritative: computed(() => true),
        canViewWorkspaceUsage: {
          get value() {
            return receiveServerFact('can_view_workspace_usage', !denied)
          },
        },
        refresh: vi.fn(async () => {
          denied = true
        }),
      })
      mockWorkspaceApi.getBillingBalance.mockRejectedValue(
        new mockWorkspaceApiError('ACCESS_DENIED', 403, 'ACCESS_DENIED'),
      )

      const billing = setupBilling()
      await billing.fetchBalance()

      expect(billing.balance.value).toBeNull()
      expect(billing.balanceReadFailed.value).toBe(false)
      expect(billing.error.value).toBeNull()
    })

    it('drops a balance it holds when the capabilities read turns denied', async () => {
      const denied = ref(false)
      Object.assign(useBillingCapabilities(), {
        hasResolvedCapabilities: computed(() => !denied.value),
        snapshotAuthoritative: computed(() => true),
        canViewWorkspaceUsage: computed(() =>
          receiveServerFact('can_view_workspace_usage', !denied.value),
        ),
      })
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)

      const billing = setupBilling()
      await billing.fetchBalance()
      expect(billing.balance.value).not.toBeNull()
      denied.value = true
      await nextTick()

      expect(billing.balance.value).toBeNull()
    })

    it('still fails on a refused balance the capabilities allow', async () => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)
      mockWorkspaceApi.getBillingBalance.mockRejectedValue(
        new mockWorkspaceApiError('refused', 403, 'FORBIDDEN'),
      )

      const billing = setupBilling()

      await expect(billing.initialize()).rejects.toThrow('refused')
      expect(billing.isInitialized.value).toBe(false)
    })

    it('records an error message when initialization fails', async () => {
      mockWorkspaceApi.getBillingStatus.mockRejectedValue(
        new Error('network down'),
      )
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)

      const billing = setupBilling()

      await expect(billing.initialize()).rejects.toThrow('network down')
      expect(billing.error.value).toBe('network down')
      expect(billing.isInitialized.value).toBe(false)
    })
  })

  describe('fetchStatus / computed subscription', () => {
    it('exposes a null subscription before any status fetch', () => {
      const billing = setupBilling()
      expect(billing.subscription.value).toBeNull()
      expect(billing.canAccessSubscriptionFeatures.value).toBe(false)
      expect(billing.isFreeTier.value).toBe(false)
    })

    it.for([
      { served: 'activating' as const, expected: 'activating' as const },
      { served: undefined, expected: null },
    ])(
      'renders subscription_state $served as $expected',
      async ({ served, expected }) => {
        mockWorkspaceApi.getBillingStatus.mockResolvedValue({
          ...activeStatus,
          ...(served === undefined ? {} : { subscription_state: served }),
        })

        const billing = setupBilling()
        await billing.fetchStatus()

        expect(billing.subscriptionState.value).toBe(expected)
        expect(billing.subscription.value?.isActive).toBe(true)
      },
    )

    it.for([
      { case: 'a recorded end', endedAt: '2026-05-20T00:00:00Z' },
      { case: 'an unrecorded end', endedAt: null },
    ])('passes the served ended_at through for $case', async ({ endedAt }) => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValue({
        ...activeStatus,
        subscription_status: 'ended',
        subscription_state: 'ended',
        ended_at: endedAt,
      })

      const billing = setupBilling()
      await billing.fetchStatus()

      expect(billing.subscription.value?.endedAt).toBe(endedAt)
    })

    it('maps status response into subscription info', async () => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValue({
        ...activeStatus,
        scoped_effective_has_funds: { agent: false },
        scoped_has_funds: { agent: false },
        billing_rail: 'stripe',
        subscription_status: 'canceled',
        cancel_at: '2026-06-01T00:00:00Z',
      })

      const billing = setupBilling()
      await billing.fetchStatus()

      expect(billing.subscription.value).toMatchObject({
        isActive: true,
        tier: 'CREATOR',
        duration: 'MONTHLY',
        planSlug: 'creator-monthly',
        renewalDate: '2026-05-01T00:00:00Z',
        endDate: '2026-06-01T00:00:00Z',
        isCancelled: true,
        hasFunds: true,
        agentHasFunds: false,
        agentScopedHasFunds: false,
      })
      expect(billing.canAccessSubscriptionFeatures.value).toBe(true)
      expect(billing.isFreeTier.value).toBe(false)
    })

    it.for([
      { sharedFunds: true, scopedAgentFunds: undefined, expected: true },
      { sharedFunds: false, scopedAgentFunds: undefined, expected: false },
      { sharedFunds: true, scopedAgentFunds: false, expected: false },
      { sharedFunds: false, scopedAgentFunds: true, expected: true },
    ])(
      'maps shared=$sharedFunds and scoped Agent=$scopedAgentFunds to $expected',
      async ({ sharedFunds, scopedAgentFunds, expected }) => {
        mockWorkspaceApi.getBillingStatus.mockResolvedValue({
          ...activeStatus,
          has_funds: sharedFunds,
          scoped_effective_has_funds:
            scopedAgentFunds === undefined
              ? undefined
              : { agent: scopedAgentFunds },
        })

        const billing = setupBilling()
        await billing.fetchStatus()

        expect(billing.subscription.value?.agentHasFunds).toBe(expected)
      },
    )

    it.for([
      { scopedHasFunds: undefined, expected: undefined },
      { scopedHasFunds: { agent: true }, expected: true },
      { scopedHasFunds: { agent: false }, expected: false },
    ])(
      'maps scoped_has_funds $scopedHasFunds to the Agent-scoped balance $expected',
      async ({ scopedHasFunds, expected }) => {
        mockWorkspaceApi.getBillingStatus.mockResolvedValue({
          ...activeStatus,
          has_funds: true,
          scoped_effective_has_funds: { agent: true },
          scoped_has_funds: scopedHasFunds,
        })

        const billing = setupBilling()
        await billing.fetchStatus()

        expect(billing.subscription.value?.agentScopedHasFunds).toBe(expected)
      },
    )

    it('maps a scheduled plan change into subscription info', async () => {
      const scheduledChange = {
        plan_slug: 'team-annual',
        effective_at: '2026-06-01T00:00:00Z',
        team_credit_stop: {
          id: 'team_2500',
          credits_monthly: 527_500,
          stop_usd: 2500,
        },
      }
      mockWorkspaceApi.getBillingStatus.mockResolvedValue({
        ...activeStatus,
        scheduled_change: scheduledChange,
      } satisfies BillingStatusResponse)

      const billing = setupBilling()
      await billing.fetchStatus()

      expect(billing.subscription.value?.scheduledChange).toEqual(
        scheduledChange,
      )
    })

    describe('reading for a payment taken in a hosted tab', () => {
      const pendingStatus = {
        ...activeStatus,
        billing_status: 'pending_payment',
        pending_billing_op_id: 'op-hosted',
        pending_billing_op_type: 'subscription',
      } satisfies BillingStatusResponse

      it('reports nothing adopted while no operation is pending', async () => {
        mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)

        await expect(
          setupBilling().readAndAdoptPendingOperation(),
        ).resolves.toBe(false)
      })

      it('reports the operation adopted once the operation store holds it', async () => {
        mockWorkspaceApi.getBillingStatus.mockResolvedValue(pendingStatus)

        await expect(
          setupBilling().readAndAdoptPendingOperation(),
        ).resolves.toBe(true)
        expect(useBillingOperationStore().startOperation).toHaveBeenCalledWith(
          'op-hosted',
          'subscription',
          { resumed: true },
          undefined,
        )
      })

      it('reports a failed SDK adoption as not adopted, so the next read retries', async () => {
        const real = useFeatureFlags()
        vi.mocked(useFeatureFlags).mockReturnValue({
          ...real,
          flags: new Proxy(real.flags, {
            get: (target, key) =>
              key === 'billingSdkRailEnabled' || Reflect.get(target, key),
          }),
        })
        const sdk = useBillingSdkStore()
        vi.mocked(sdk.readStatus).mockResolvedValue({
          status: 'ok',
          value: pendingStatus,
        })
        vi.mocked(sdk.recover)
          .mockResolvedValueOnce(false)
          .mockResolvedValueOnce(true)
        const billing = setupBilling()

        await expect(billing.readAndAdoptPendingOperation()).resolves.toBe(
          false,
        )
        await expect(billing.readAndAdoptPendingOperation()).resolves.toBe(true)
        expect(useBillingOperationStore().startOperation).not.toHaveBeenCalled()
      })
    })

    it('recovers a pending subscription operation from billing status', async () => {
      const actionUrl = 'https://invoice.stripe.com/sensitive-token'
      mockWorkspaceApi.getBillingStatus.mockResolvedValue({
        ...activeStatus,
        billing_status: 'pending_payment',
        pending_billing_op_id: 'op-recovered',
        action_url: actionUrl,
      } satisfies BillingStatusResponse)

      const billing = setupBilling()
      await billing.fetchStatus()

      expect(useBillingOperationStore().startOperation).toHaveBeenCalledWith(
        'op-recovered',
        'subscription',
        { resumed: true },
        actionUrl,
      )
    })

    it('recovers a pending subscription reported explicitly', async () => {
      // What the server sends today for an initial subscription or a plan
      // change — distinct from the older servers that send no type at all.
      const actionUrl = 'https://invoice.stripe.com/sensitive-token'
      mockWorkspaceApi.getBillingStatus.mockResolvedValue({
        ...activeStatus,
        billing_status: 'pending_payment',
        pending_billing_op_id: 'op-sub',
        pending_billing_op_type: 'subscription',
        action_url: actionUrl,
      } satisfies BillingStatusResponse)

      const billing = setupBilling()
      await billing.fetchStatus()

      expect(useBillingOperationStore().startOperation).toHaveBeenCalledWith(
        'op-sub',
        'subscription',
        { resumed: true },
        actionUrl,
      )
      expect(mockReportError).not.toHaveBeenCalled()
    })

    it('recovers a pending top-up as a top-up, not a subscription', async () => {
      const actionUrl = 'https://invoice.stripe.com/sensitive-token'
      mockWorkspaceApi.getBillingStatus.mockResolvedValue({
        ...activeStatus,
        billing_status: 'pending_payment',
        pending_billing_op_id: 'op-topup',
        pending_billing_op_type: 'topup',
        action_url: actionUrl,
      } satisfies BillingStatusResponse)

      const billing = setupBilling()
      await billing.fetchStatus()

      expect(useBillingOperationStore().startOperation).toHaveBeenCalledWith(
        'op-topup',
        'topup',
        { resumed: true },
        actionUrl,
      )
    })

    it('reports a resume mode it does not recognize', async () => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValue({
        ...activeStatus,
        billing_status: 'pending_payment',
        pending_billing_op_id: 'op-future',
        // A server ahead of this bundle. Unrepresentable in the current union,
        // which is why the branch cannot be left to the type system alone.
        pending_billing_op_type: 'seat_change',
      })

      const billing = setupBilling()
      await billing.fetchStatus()

      expect(mockReportError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('seat_change'),
        }),
        {
          surface: 'workspace',
          errorType: 'billing_unknown_resume_mode',
        },
      )
      // Recovery is preserved deliberately: without it the customer has no way
      // back to the payment page, while a wrong panel clears on reload.
      expect(useBillingOperationStore().startOperation).toHaveBeenCalledWith(
        'op-future',
        'subscription',
        { resumed: true },
        undefined,
      )
    })

    it('does not restart an operation recovered by an earlier status read', async () => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValue({
        ...activeStatus,
        billing_status: 'pending_payment',
        pending_billing_op_id: 'op-recovered',
      } satisfies BillingStatusResponse)
      vi.mocked(useBillingOperationStore().getOperation)
        .mockReturnValueOnce(undefined)
        .mockReturnValue(billingOperation({ status: 'pending' }))

      const billing = setupBilling()
      await billing.fetchStatus()
      await billing.fetchStatus()

      expect(useBillingOperationStore().startOperation).toHaveBeenCalledOnce()
      expect(useBillingOperationStore().startOperation).toHaveBeenCalledWith(
        'op-recovered',
        'subscription',
        { resumed: true },
        undefined,
      )
    })

    it('does not recover an operation from a stale workspace response', async () => {
      const status = createDeferred<BillingStatusResponse>()
      mockWorkspaceApi.getBillingStatus.mockReturnValue(status.promise)
      const billing = setupBilling()

      const fetch = billing.fetchStatus()
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspace: { id: 'workspace-2' },
      })
      status.resolve({
        ...activeStatus,
        billing_status: 'pending_payment',
        pending_billing_op_id: 'op-workspace-1',
        action_url: 'https://invoice.stripe.com/sensitive-token',
      })
      await fetch

      expect(useBillingOperationStore().startOperation).not.toHaveBeenCalled()
      expect(billing.subscription.value).toBeNull()
    })

    it("keeps a 'scheduled' subscription on the active treatment", async () => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValue({
        ...activeStatus,
        subscription_status: 'scheduled' as const,
      })

      const billing = setupBilling()
      await billing.fetchStatus()

      expect(billing.subscription.value?.isCancelled).toBe(false)
      expect(billing.canAccessSubscriptionFeatures.value).toBe(true)
    })

    it('reports free tier when status tier is FREE', async () => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(freeStatus)

      const billing = setupBilling()
      await billing.fetchStatus()

      expect(billing.isFreeTier.value).toBe(true)
    })

    it('sets error and rethrows when fetchStatus fails', async () => {
      mockWorkspaceApi.getBillingStatus.mockRejectedValue(new Error('boom'))

      const billing = setupBilling()

      await expect(billing.fetchStatus()).rejects.toThrow('boom')
      expect(billing.error.value).toBe('boom')
    })

    it('keeps the last known capacity during refresh and after failure', async () => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValueOnce(activeStatus)
      const billing = setupBilling()
      await billing.fetchStatus()

      const refreshedStatus = createDeferred<BillingStatusResponse>()
      mockWorkspaceApi.getBillingStatus.mockReturnValueOnce(
        refreshedStatus.promise,
      )
      const refresh = billing.fetchStatus()

      expect(billing.maxSeats.value).toBe(73)
      expect(billing.occupiedSeats.value).toBe(72)

      refreshedStatus.resolve({
        ...activeStatus,
        max_seats: 80,
        occupied_seats: 75,
      })
      await refresh
      expect(billing.maxSeats.value).toBe(80)
      expect(billing.occupiedSeats.value).toBe(75)

      mockWorkspaceApi.getBillingStatus.mockRejectedValueOnce(
        new Error('refresh failed'),
      )
      await expect(billing.fetchStatus()).rejects.toThrow('refresh failed')
      expect(billing.maxSeats.value).toBe(80)
      expect(billing.occupiedSeats.value).toBe(75)
    })

    it('stops treating a cached Agent grant as authoritative after the current read fails', async () => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValueOnce({
        ...activeStatus,
        billing_rail: 'stripe',
        scoped_has_funds: { agent: true },
      })
      const billing = setupBilling()
      await billing.fetchStatus()

      const statusRead = createDeferred<BillingStatusResponse>()
      mockWorkspaceApi.getBillingStatus.mockReturnValueOnce(statusRead.promise)
      const refresh = billing.fetchStatus()
      expect(billing.subscription.value?.agentScopedHasFundsAuthoritative).toBe(
        true,
      )

      statusRead.reject(new Error('status unavailable'))
      await expect(refresh).rejects.toThrow('status unavailable')
      expect(billing.subscription.value?.agentScopedHasFundsAuthoritative).toBe(
        false,
      )
      expect(billing.subscription.value?.agentScopedHasFunds).toBe(true)
    })

    it('accepts missing seat capacity and clears the last known value', async () => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValueOnce(activeStatus)
      const billing = setupBilling()
      await billing.fetchStatus()

      mockWorkspaceApi.getBillingStatus.mockResolvedValueOnce({
        ...activeStatus,
        subscription_tier: 'PRO',
        max_seats: undefined,
        occupied_seats: undefined,
      })

      await billing.fetchStatus()
      expect(billing.subscription.value?.tier).toBe('PRO')
      expect(billing.maxSeats.value).toBeNull()
      expect(billing.occupiedSeats.value).toBeNull()
      expect(billing.error.value).toBeNull()
    })

    it('keeps the newest status when an older request resolves last', async () => {
      const olderStatus = createDeferred<BillingStatusResponse>()
      mockWorkspaceApi.getBillingStatus
        .mockReturnValueOnce(olderStatus.promise)
        .mockResolvedValueOnce({
          ...activeStatus,
          subscription_tier: 'PRO',
          plan_slug: 'pro-monthly',
        })
      const billing = setupBilling()

      const olderRequest = billing.fetchStatus()
      await billing.fetchStatus()
      olderStatus.resolve(activeStatus)
      await olderRequest

      expect(billing.subscription.value?.planSlug).toBe('pro-monthly')
    })

    it('surfaces a team credit stop from the status response', async () => {
      const teamStop = {
        id: 'team_2500',
        credits_monthly: 527_500,
        stop_usd: 2500,
      }
      mockWorkspaceApi.getBillingStatus.mockResolvedValue({
        ...activeStatus,
        team_credit_stop: teamStop,
      } satisfies BillingStatusResponse)

      const billing = setupBilling()
      await billing.fetchStatus()

      expect(billing.currentTeamCreditStop.value).toEqual(teamStop)
    })

    it('yields a null team credit stop when status omits one', async () => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)

      const billing = setupBilling()
      await billing.fetchStatus()

      expect(billing.currentTeamCreditStop.value).toBeNull()
    })
  })

  describe('fetchBalance / computed balance', () => {
    it.for([
      { field: 'pending_charges_cents', amount: 135.5 },
      { field: 'pending_charges_micros', amount: 135 },
    ])(
      'keeps the pending charge amount from $field in cents',
      async ({ field, amount }) => {
        mockWorkspaceApi.getBillingBalance.mockResolvedValue({
          ...positiveBalance,
          [field]: amount,
        })

        const billing = setupBilling()
        await billing.fetchBalance()

        expect(billing.balance.value?.pendingChargesCents).toBe(amount)
      },
    )

    it('maps balance response into balance info', async () => {
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)

      const billing = setupBilling()
      await billing.fetchBalance()

      expect(billing.balance.value).toEqual({
        amountMicros: 5_000_000,
        currency: 'USD',
        effectiveBalanceMicros: 5_000_000,
        prepaidBalanceMicros: 3_000_000,
        cloudCreditBalanceMicros: 2_000_000,
      })
    })

    it.for([
      { served: true, expected: true },
      { served: false, expected: false },
    ])(
      'passes low_balance $served through as received',
      async ({ served, expected }) => {
        mockWorkspaceApi.getBillingBalance.mockResolvedValue({
          ...positiveBalance,
          low_balance: served,
        })

        const billing = setupBilling()
        await billing.fetchBalance()

        expect(billing.balance.value?.lowBalance).toBe(expected)
      },
    )

    it.for([
      { case: 'served', served: 844.5 },
      { case: 'omitted', served: undefined },
    ])(
      'passes the display plan balance through as received when $case',
      async ({ served }) => {
        mockWorkspaceApi.getBillingBalance.mockResolvedValue({
          ...positiveBalance,
          cloud_credit_display_balance_cents: served,
        })

        const billing = setupBilling()
        await billing.fetchBalance()

        expect(billing.balance.value).toMatchObject({
          cloudCreditBalanceMicros: 2_000_000,
          cloudCreditDisplayBalanceCents: served,
        })
      },
    )

    it.for([
      {
        case: 'served',
        served: {
          plan_cents: 0,
          top_up_cents: 0,
          uncovered_usage_cents: 898.1,
        },
      },
      { case: 'omitted', served: undefined },
    ])(
      'passes the spendable split through as received when $case',
      async ({ served }) => {
        mockWorkspaceApi.getBillingBalance.mockResolvedValue({
          ...positiveBalance,
          spendable_balance: served,
        })

        const billing = setupBilling()
        await billing.fetchBalance()

        expect(billing.balance.value?.spendableBalance).toEqual(served)
      },
    )

    it('leaves low balance unset when the balance response omits it', async () => {
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)

      const billing = setupBilling()
      await billing.fetchBalance()

      expect(billing.balance.value?.lowBalance).toBeUndefined()
    })

    it('passes the server-suggested top-up through as received', async () => {
      mockWorkspaceApi.getBillingBalance.mockResolvedValue({
        ...positiveBalance,
        suggested_topup_amount_cents: 11_400,
      })

      const billing = setupBilling()
      await billing.fetchBalance()

      expect(billing.balance.value?.suggestedTopupAmountCents).toBe(11_400)
    })

    it('sets error and rethrows when fetchBalance fails', async () => {
      mockWorkspaceApi.getBillingBalance.mockRejectedValue(
        new Error('balance failed'),
      )

      const billing = setupBilling()

      await expect(billing.fetchBalance()).rejects.toThrow('balance failed')
      expect(billing.error.value).toBe('balance failed')
    })

    it('records a failed balance read until a later read succeeds', async () => {
      mockWorkspaceApi.getBillingBalance
        .mockRejectedValueOnce(new Error('balance failed'))
        .mockResolvedValueOnce(positiveBalance)
      const billing = setupBilling()
      expect(billing.balanceReadFailed.value).toBe(false)

      await expect(billing.fetchBalance()).rejects.toThrow('balance failed')
      expect(billing.balanceReadFailed.value).toBe(true)

      await billing.fetchBalance()
      expect(billing.balanceReadFailed.value).toBe(false)
    })

    it('does not record a failure for a balance read a newer read replaced', async () => {
      const olderBalance = createDeferred<typeof zeroBalance>()
      mockWorkspaceApi.getBillingBalance
        .mockReturnValueOnce(olderBalance.promise)
        .mockResolvedValueOnce(positiveBalance)
      const billing = setupBilling()

      const olderRequest = billing.fetchBalance()
      await billing.fetchBalance()
      olderBalance.reject(new Error('stale balance failed'))
      await olderRequest

      expect(billing.balanceReadFailed.value).toBe(false)
    })

    it('keeps the newest balance when an older request resolves last', async () => {
      const olderBalance = createDeferred<typeof zeroBalance>()
      mockWorkspaceApi.getBillingBalance
        .mockReturnValueOnce(olderBalance.promise)
        .mockResolvedValueOnce(positiveBalance)
      const billing = setupBilling()

      const olderRequest = billing.fetchBalance()
      await billing.fetchBalance()
      olderBalance.resolve(zeroBalance)
      await olderRequest

      expect(billing.balance.value?.amountMicros).toBe(5_000_000)
    })

    it('settles an older failed balance read quietly once a newer read replaced it', async () => {
      const olderBalance = createDeferred<typeof zeroBalance>()
      mockWorkspaceApi.getBillingBalance
        .mockReturnValueOnce(olderBalance.promise)
        .mockResolvedValueOnce(positiveBalance)
      const billing = setupBilling()

      const olderRequest = billing.fetchBalance()
      await billing.fetchBalance()
      olderBalance.reject(new Error('stale balance failed'))

      await expect(olderRequest).resolves.toBeUndefined()
      expect(billing.error.value).toBeNull()
      expect(billing.balance.value?.amountMicros).toBe(5_000_000)
    })

    it('settles a failed balance read quietly once the workspace changed', async () => {
      const balanceRead = createDeferred<typeof zeroBalance>()
      mockWorkspaceApi.getBillingBalance.mockReturnValueOnce(
        balanceRead.promise,
      )
      const billing = setupBilling()

      const read = billing.fetchBalance()
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspace: { id: 'workspace-2' },
      })
      balanceRead.reject(new Error('stale workspace balance failed'))

      await expect(read).resolves.toBeUndefined()
      expect(billing.error.value).toBeNull()
    })

    it('does not keep a balance from a stale workspace response', async () => {
      const balanceRead = createDeferred<typeof zeroBalance>()
      mockWorkspaceApi.getBillingBalance.mockReturnValueOnce(
        balanceRead.promise,
      )
      const billing = setupBilling()

      const read = billing.fetchBalance()
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspace: { id: 'workspace-2' },
      })
      balanceRead.resolve(zeroBalance)
      await read

      expect(billing.balance.value).toBeNull()
    })
  })

  describe('subscribe', () => {
    it.for(subscribeResponses)(
      'returns $status without waiting for billing reconciliation',
      async (response) => {
        mockWorkspaceApi.subscribe.mockResolvedValue(response)
        mockWorkspaceApi.getBillingStatus.mockReturnValue(new Promise(() => {}))
        mockWorkspaceApi.getBillingBalance.mockReturnValue(
          new Promise(() => {}),
        )

        const billing = setupBilling()

        await expect(
          billing.subscribe('pro', {
            returnUrl: 'return',
            cancelUrl: 'cancel',
          }),
        ).resolves.toStrictEqual(response)

        expect(mockWorkspaceApi.subscribe).toHaveBeenCalledWith('pro', {
          returnUrl: 'return',
          cancelUrl: 'cancel',
        })
        expect(mockWorkspaceApi.getBillingStatus).toHaveBeenCalledOnce()
        expect(mockWorkspaceApi.getBillingBalance).toHaveBeenCalledOnce()
        expect(billing.isLoading.value).toBe(true)
      },
    )

    it.for(['status', 'balance'] as const)(
      'retries only the rejected %s reconciliation once',
      async (rejectedResource) => {
        mockWorkspaceApi.subscribe.mockResolvedValue({
          billing_op_id: 'op-1',
          status: 'subscribed',
        })
        const rejectedRequest =
          rejectedResource === 'status'
            ? mockWorkspaceApi.getBillingStatus
            : mockWorkspaceApi.getBillingBalance
        const successfulRequest =
          rejectedResource === 'status'
            ? mockWorkspaceApi.getBillingBalance
            : mockWorkspaceApi.getBillingStatus
        const retryResponse =
          rejectedResource === 'status' ? activeStatus : positiveBalance
        rejectedRequest
          .mockRejectedValueOnce(new Error(`${rejectedResource} failed`))
          .mockResolvedValueOnce(retryResponse)
        successfulRequest.mockReturnValueOnce(new Promise(() => {}))

        const billing = setupBilling()

        try {
          await expect(billing.subscribe('pro')).resolves.toStrictEqual({
            billing_op_id: 'op-1',
            status: 'subscribed',
          })

          await vi.waitFor(
            () => {
              expect(rejectedRequest).toHaveBeenCalledTimes(2)
            },
            { timeout: 250 },
          )
          expect(successfulRequest).toHaveBeenCalledOnce()
        } finally {
          rejectedRequest.mockReset()
          successfulRequest.mockReset()
        }
      },
    )

    it.for(['status', 'balance'] as const)(
      'does not retry an older failed %s request after a newer read starts',
      async (resource) => {
        const olderRead = createDeferred<unknown>()
        const request =
          resource === 'status'
            ? mockWorkspaceApi.getBillingStatus
            : mockWorkspaceApi.getBillingBalance
        const otherRequest =
          resource === 'status'
            ? mockWorkspaceApi.getBillingBalance
            : mockWorkspaceApi.getBillingStatus
        const newerResponse =
          resource === 'status'
            ? {
                ...activeStatus,
                subscription_tier: 'PRO',
                plan_slug: 'pro-monthly',
              }
            : positiveBalance
        request
          .mockReturnValueOnce(olderRead.promise)
          .mockResolvedValueOnce(newerResponse)
        otherRequest.mockResolvedValue(
          resource === 'status' ? positiveBalance : activeStatus,
        )
        mockWorkspaceApi.subscribe.mockResolvedValue({
          billing_op_id: 'op-1',
          status: 'pending_payment',
        })
        const billing = setupBilling()

        await billing.subscribe('pro')
        const newerRead =
          resource === 'status' ? billing.fetchStatus() : billing.fetchBalance()
        olderRead.reject(new Error('stale request failed'))
        await newerRead
        await Promise.resolve()
        await Promise.resolve()

        expect(request).toHaveBeenCalledTimes(2)
        if (resource === 'status') {
          expect(billing.subscription.value?.planSlug).toBe('pro-monthly')
        } else {
          expect(billing.balance.value?.amountMicros).toBe(5_000_000)
        }
      },
    )

    it('preserves a final reconciliation error after the other resource recovers', async () => {
      const balanceRetry = createDeferred<typeof positiveBalance>()
      mockWorkspaceApi.subscribe.mockResolvedValue({
        billing_op_id: 'op-1',
        status: 'subscribed',
      })
      mockWorkspaceApi.getBillingStatus.mockRejectedValue(
        new Error('status unavailable'),
      )
      mockWorkspaceApi.getBillingBalance
        .mockRejectedValueOnce(new Error('balance unavailable'))
        .mockReturnValueOnce(balanceRetry.promise)
      const billing = setupBilling()

      await billing.subscribe('pro')
      await vi.waitFor(() => {
        expect(mockWorkspaceApi.getBillingStatus).toHaveBeenCalledTimes(2)
        expect(mockWorkspaceApi.getBillingBalance).toHaveBeenCalledTimes(2)
      })
      balanceRetry.resolve(positiveBalance)

      await vi.waitFor(() => {
        expect(billing.error.value).toBe(
          'Subscription succeeded, but billing state refresh failed',
        )
      })
    })

    it('does not reconcile when subscribe fails', async () => {
      mockWorkspaceApi.subscribe.mockRejectedValue(new Error('denied'))

      const billing = setupBilling()

      await expect(billing.subscribe('pro')).rejects.toThrow('denied')
      expect(billing.error.value).toBe('denied')
      expect(mockWorkspaceApi.getBillingStatus).not.toHaveBeenCalled()
      expect(mockWorkspaceApi.getBillingBalance).not.toHaveBeenCalled()
    })

    it('falls back to a generic error message for non-Error rejections', async () => {
      mockWorkspaceApi.subscribe.mockRejectedValue('string failure')

      const billing = setupBilling()

      await expect(billing.subscribe('pro')).rejects.toBe('string failure')
      expect(billing.error.value).toBe('Failed to subscribe')
    })
  })

  describe('previewSubscribe', () => {
    it('returns preview response on success', async () => {
      const preview = {
        allowed: true,
        transition_type: 'new',
        effective_at: 'now',
        is_immediate: true,
        cost_today_cents: 0,
        cost_next_period_cents: 0,
        credits_today_cents: 0,
        credits_next_period_cents: 0,
        new_plan: {},
      }
      mockWorkspaceApi.previewSubscribe.mockResolvedValue(preview)

      const billing = setupBilling()
      const result = await billing.previewSubscribe('pro')

      expect(result).toBe(preview)
      expect(billing.error.value).toBeNull()
    })

    it('sets error and rethrows when preview fails', async () => {
      mockWorkspaceApi.previewSubscribe.mockRejectedValue(
        new Error('preview failed'),
      )

      const billing = setupBilling()

      await expect(billing.previewSubscribe('pro')).rejects.toThrow(
        'preview failed',
      )
      expect(billing.error.value).toBe('preview failed')
    })
  })

  describe('manageSubscription', () => {
    let originalLocation: Location

    function stubPortalTab() {
      const tab = fromPartial<Window>({
        location: { href: '' },
        close: vi.fn(),
      })
      const open = vi.fn(() => tab)
      vi.stubGlobal('open', open)
      return { tab, open }
    }

    beforeEach(() => {
      originalLocation = window.location
      Object.defineProperty(window, 'location', {
        configurable: true,
        writable: true,
        value: { href: 'https://app.example/settings' },
      })
    })

    afterEach(() => {
      disarmHostedBillingReturnRefresh()
      mockRail.enabled = false
      localStorage.clear()
      Object.defineProperty(window, 'location', {
        configurable: true,
        writable: true,
        value: originalLocation,
      })
    })

    it('opens the payment portal URL returned by the API', async () => {
      const { tab, open } = stubPortalTab()

      mockWorkspaceApi.getPaymentPortalUrl.mockResolvedValue({
        url: 'https://billing.example/portal',
      })

      const billing = setupBilling()
      await expect(billing.manageSubscription()).resolves.toEqual({ ok: true })

      expect(mockWorkspaceApi.getPaymentPortalUrl).toHaveBeenCalledWith(
        'https://app.example/settings',
      )
      expect(open).toHaveBeenCalledOnce()
      expect(tab.location.href).toBe('https://billing.example/portal')
      expect(tab.close).not.toHaveBeenCalled()
    })

    it('reserves the portal tab before the portal request resolves', async () => {
      const { tab, open } = stubPortalTab()
      const portal = createDeferred<{ url: string }>()
      mockWorkspaceApi.getPaymentPortalUrl.mockReturnValue(portal.promise)

      const pending = setupBilling().manageSubscription()
      expect(open).toHaveBeenCalledOnce()

      portal.resolve({ url: 'https://billing.example/portal' })
      await pending

      expect(open).toHaveBeenCalledOnce()
      expect(tab.location.href).toBe('https://billing.example/portal')
    })

    it.for([
      ['empty string', ''],
      ['null', null],
    ])(
      'closes the reserved tab and tells the customer when API returns %s url',
      async ([, url]) => {
        const { tab } = stubPortalTab()

        mockWorkspaceApi.getPaymentPortalUrl.mockResolvedValue({
          url: url as string,
        })

        const billing = setupBilling()
        await expect(billing.manageSubscription()).resolves.toEqual({
          ok: false,
          reason: 'missing_url',
        })

        expect(tab.close).toHaveBeenCalledOnce()
        expect(tab.location.href).toBe('')
        expect(useToast().toasts).toEqual([
          expect.objectContaining({
            kind: 'error',
            description: "Couldn't open billing. Try again.",
          }),
        ])
      },
    )

    it.for([
      { name: 'the legacy client', railEnabled: false },
      { name: 'the SDK rail', railEnabled: true },
    ])('closes the reserved tab when $name fails', async ({ railEnabled }) => {
      const { tab } = stubPortalTab()
      mockRail.enabled = railEnabled
      mockRail.openPaymentPortal.mockResolvedValue({
        status: 'error',
        error: new Error('portal down'),
      })
      mockWorkspaceApi.getPaymentPortalUrl.mockRejectedValue(
        new Error('portal down'),
      )

      await expect(setupBilling().manageSubscription()).rejects.toThrow(
        'portal down',
      )

      expect(tab.close).toHaveBeenCalledOnce()
    })

    // Layer C is independent of Layer A: the destination decides the URL, so
    // neither rail is asked for a portal link the customer will not open.
    it.for([
      ['the legacy client', false],
      ['the SDK rail', true],
    ] as const)(
      'opens the hosted payment-methods route on %s',
      async ([, railEnabled]) => {
        const tab = fromPartial<Window>({ location: { href: '' } })
        const openSpy = vi.fn(() => tab)
        vi.stubGlobal('open', openSpy)
        vi.stubEnv('VITE_BILLING_WEB_URL', 'https://billing.comfy.org')
        localStorage.setItem('ff:hosted_billing_destination', '"billing_web"')
        mockRail.enabled = railEnabled

        const billing = setupBilling()
        await expect(billing.manageSubscription()).resolves.toEqual({
          ok: true,
        })

        // The disowned-tab technique opens a blank tab before navigating it,
        // so the hosted URL lands on the tab handle, not on the open() call.
        expect(openSpy).toHaveBeenCalledWith('', '_blank')
        const link = new URL(tab.location.href)
        expect(`${link.origin}${link.pathname}`).toBe(
          'https://billing.comfy.org/v1/payment-methods',
        )
        expect(Object.fromEntries(link.searchParams)).toEqual({
          product: 'comfyui',
          return_to: 'comfyui_workspace',
          correlation_id: expect.stringMatching(/^[\w-]{1,128}$/),
        })
        expect(mockWorkspaceApi.getPaymentPortalUrl).not.toHaveBeenCalled()
        expect(mockRail.openPaymentPortal).not.toHaveBeenCalled()

        const refreshed = vi.fn()
        onTestFinished(onBillingRefresh(refreshed))
        document.dispatchEvent(new Event('visibilitychange'))
        expect(refreshed.mock.calls).toEqual([['account']])
      },
    )

    // A pop-up blocker refuses this page, not one destination, so a refused
    // tab ends the attempt: no further portal session is minted for a
    // window that would be refused too, and the customer is told why.
    it.for([
      {
        name: 'the hosted tab on the legacy client',
        hosted: true,
        railEnabled: false,
      },
      {
        name: 'the hosted tab on the SDK rail',
        hosted: true,
        railEnabled: true,
      },
      { name: 'the SDK rail portal', hosted: false, railEnabled: true },
      { name: 'the legacy portal', hosted: false, railEnabled: false },
    ])(
      'tells the customer when $name is blocked and mints no portal session',
      async ({ hosted, railEnabled }) => {
        vi.stubGlobal(
          'open',
          vi.fn(() => null),
        )
        if (hosted) {
          vi.stubEnv('VITE_BILLING_WEB_URL', 'https://billing.comfy.org')
          localStorage.setItem('ff:hosted_billing_destination', '"billing_web"')
        }
        mockRail.enabled = railEnabled
        mockRail.openPaymentPortal.mockResolvedValue({
          status: 'ok',
          value: 'https://billing.example/sdk-portal',
        })
        mockWorkspaceApi.getPaymentPortalUrl.mockResolvedValue({
          url: 'https://billing.example/portal',
        })

        await expect(setupBilling().manageSubscription()).resolves.toEqual({
          ok: false,
          reason: 'blocked',
        })

        expect(mockRail.openPaymentPortal).not.toHaveBeenCalled()
        expect(mockWorkspaceApi.getPaymentPortalUrl).not.toHaveBeenCalled()
        expect(useToast().toasts).toEqual([
          expect.objectContaining({
            kind: 'warning',
            description:
              "Couldn't open the billing page. Allow pop-ups for this site and try again.",
          }),
        ])
      },
    )

    it('clears a failure from the previous attempt when the hosted route opens', async () => {
      stubPortalTab()
      localStorage.setItem('ff:hosted_billing_destination', '"billing_web"')
      mockWorkspaceApi.getPaymentPortalUrl.mockRejectedValue(
        new Error('portal down'),
      )

      const billing = setupBilling()
      await expect(billing.manageSubscription()).rejects.toThrow('portal down')
      expect(billing.error.value).toBe('portal down')

      vi.stubEnv('VITE_BILLING_WEB_URL', 'https://billing.comfy.org')
      await billing.manageSubscription()

      expect(billing.error.value).toBeNull()
    })

    it('opens the portal URL the SDK rail returns while the server says stripe', async () => {
      const { tab } = stubPortalTab()
      mockRail.enabled = true
      mockRail.openPaymentPortal.mockResolvedValue({
        status: 'ok',
        value: 'https://billing.example/sdk-portal',
      })

      const billing = setupBilling()
      await billing.manageSubscription()

      expect(mockRail.openPaymentPortal).toHaveBeenCalledWith(
        'https://app.example/settings',
      )
      expect(tab.location.href).toBe('https://billing.example/sdk-portal')
      expect(mockWorkspaceApi.getPaymentPortalUrl).not.toHaveBeenCalled()
    })

    it('records error when API call fails', async () => {
      mockWorkspaceApi.getPaymentPortalUrl.mockRejectedValue(
        new Error('portal down'),
      )
      const { tab } = stubPortalTab()

      const billing = setupBilling()

      await expect(billing.manageSubscription()).rejects.toThrow('portal down')
      expect(billing.error.value).toBe('portal down')
      expect(tab.close).toHaveBeenCalledOnce()
    })

    it('re-reads billing state once when the tab regains visibility after opening the portal', async () => {
      stubPortalTab()
      mockWorkspaceApi.getPaymentPortalUrl.mockResolvedValue({
        url: 'https://billing.example/portal',
      })

      const billing = setupBilling()
      await billing.manageSubscription()

      mockWorkspaceApi.getBillingStatus.mockClear()
      mockWorkspaceApi.getBillingBalance.mockClear()
      vi.mocked(useBillingCapabilities().refresh).mockClear()

      document.dispatchEvent(new Event('visibilitychange'))
      expect(mockWorkspaceApi.getBillingStatus).toHaveBeenCalledTimes(1)
      expect(mockWorkspaceApi.getBillingBalance).toHaveBeenCalledTimes(1)
      expect(useBillingCapabilities().refresh).toHaveBeenCalledTimes(1)

      // One-shot: switching tabs later must not keep refetching.
      document.dispatchEvent(new Event('visibilitychange'))
      expect(mockWorkspaceApi.getBillingStatus).toHaveBeenCalledTimes(1)
    })

    it('re-reads billing state when focus returns without a visibility change', async () => {
      stubPortalTab()
      mockWorkspaceApi.getPaymentPortalUrl.mockResolvedValue({
        url: 'https://billing.example/portal',
      })

      const billing = setupBilling()
      await billing.manageSubscription()

      mockWorkspaceApi.getBillingStatus.mockClear()
      mockWorkspaceApi.getBillingBalance.mockClear()
      vi.mocked(useBillingCapabilities().refresh).mockClear()

      window.dispatchEvent(new Event('focus'))
      expect(mockWorkspaceApi.getBillingStatus).toHaveBeenCalledTimes(1)
      expect(mockWorkspaceApi.getBillingBalance).toHaveBeenCalledTimes(1)
      expect(useBillingCapabilities().refresh).toHaveBeenCalledTimes(1)

      document.dispatchEvent(new Event('visibilitychange'))
      expect(mockWorkspaceApi.getBillingStatus).toHaveBeenCalledTimes(1)
    })

    it('ignores hidden transitions and refreshes on the visible return', async () => {
      stubPortalTab()
      mockWorkspaceApi.getPaymentPortalUrl.mockResolvedValue({
        url: 'https://billing.example/portal',
      })
      const visibilitySpy = vi.spyOn(document, 'visibilityState', 'get')
      visibilitySpy.mockReturnValue('hidden')

      const billing = setupBilling()
      await billing.manageSubscription()

      mockWorkspaceApi.getBillingStatus.mockClear()
      document.dispatchEvent(new Event('visibilitychange'))
      expect(mockWorkspaceApi.getBillingStatus).not.toHaveBeenCalled()

      visibilitySpy.mockReturnValue('visible')
      document.dispatchEvent(new Event('visibilitychange'))
      expect(mockWorkspaceApi.getBillingStatus).toHaveBeenCalledTimes(1)
    })

    it('replaces pending return listeners on repeated portal opens', async () => {
      stubPortalTab()
      mockWorkspaceApi.getPaymentPortalUrl.mockResolvedValue({
        url: 'https://billing.example/portal',
      })

      const billing = setupBilling()
      await billing.manageSubscription()
      await billing.manageSubscription()

      mockWorkspaceApi.getBillingStatus.mockClear()
      mockWorkspaceApi.getBillingBalance.mockClear()
      vi.mocked(useBillingCapabilities().refresh).mockClear()

      window.dispatchEvent(new Event('focus'))
      expect(mockWorkspaceApi.getBillingStatus).toHaveBeenCalledTimes(1)
      expect(mockWorkspaceApi.getBillingBalance).toHaveBeenCalledTimes(1)
      expect(useBillingCapabilities().refresh).toHaveBeenCalledTimes(1)
    })

    it('removes pending return listeners when its scope is disposed', async () => {
      stubPortalTab()
      mockWorkspaceApi.getPaymentPortalUrl.mockResolvedValue({
        url: 'https://billing.example/portal',
      })

      const billing = setupBilling()
      await billing.manageSubscription()
      scope?.stop()
      scope = undefined

      mockWorkspaceApi.getBillingStatus.mockClear()
      vi.mocked(useBillingCapabilities().refresh).mockClear()
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))

      expect(mockWorkspaceApi.getBillingStatus).not.toHaveBeenCalled()
      expect(useBillingCapabilities().refresh).not.toHaveBeenCalled()
    })

    it('does not watch for a return when the portal window is blocked', async () => {
      vi.stubGlobal(
        'open',
        vi.fn(() => null),
      )
      mockWorkspaceApi.getPaymentPortalUrl.mockResolvedValue({
        url: 'https://billing.example/portal',
      })

      const billing = setupBilling()
      await billing.manageSubscription()

      mockWorkspaceApi.getBillingStatus.mockClear()
      vi.mocked(useBillingCapabilities().refresh).mockClear()
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))

      expect(mockWorkspaceApi.getBillingStatus).not.toHaveBeenCalled()
      expect(useBillingCapabilities().refresh).not.toHaveBeenCalled()
    })

    it('does not watch for a return when no portal was opened', async () => {
      vi.stubGlobal('open', vi.fn())
      mockWorkspaceApi.getPaymentPortalUrl.mockResolvedValue({ url: '' })

      const billing = setupBilling()
      await billing.manageSubscription()

      mockWorkspaceApi.getBillingStatus.mockClear()
      vi.mocked(useBillingCapabilities().refresh).mockClear()

      document.dispatchEvent(new Event('visibilitychange'))
      expect(mockWorkspaceApi.getBillingStatus).not.toHaveBeenCalled()
      expect(useBillingCapabilities().refresh).not.toHaveBeenCalled()
    })
  })

  describe('cancelSubscription', () => {
    function operation(
      overrides: Partial<{
        status: 'pending' | 'succeeded' | 'failed' | 'timeout'
        errorMessage: string | null
      }> = {},
    ) {
      return billingOperation({
        opId: 'op-cancel',
        type: 'cancel' as const,
        status: overrides.status ?? ('succeeded' as const),
        errorMessage: overrides.errorMessage ?? null,
        startedAt: 0,
      })
    }

    it('drives the shared billing operation poller with a cancel op', async () => {
      mockWorkspaceApi.cancelSubscription.mockResolvedValue({
        billing_op_id: 'op-cancel',
        cancel_at: '2026-06-01T00:00:00Z',
      })
      vi.mocked(useBillingOperationStore().startOperation).mockResolvedValue(
        operation(),
      )

      const billing = setupBilling()
      await billing.cancelSubscription()

      expect(useBillingOperationStore().startOperation).toHaveBeenCalledWith(
        'op-cancel',
        'cancel',
        {
          attemptStartedAt: expect.any(Number),
        },
      )
      expect(billing.error.value).toBeNull()
    })

    it('rejects before the legacy request when scope changes while the rail declines', async () => {
      const deferredRail = createDeferred<{ status: 'unavailable' }>()
      mockRail.enabled = true
      mockRail.cancelSubscription.mockReturnValue(deferredRail.promise)
      let scopeIsCurrent = true

      const pending = setupBilling().cancelSubscription(() => scopeIsCurrent)
      await vi.waitFor(() =>
        expect(mockRail.cancelSubscription).toHaveBeenCalledOnce(),
      )
      scopeIsCurrent = false
      deferredRail.resolve({ status: 'unavailable' })

      await expect(pending).rejects.toBeInstanceOf(
        CancellationScopeChangedError,
      )
      expect(mockWorkspaceApi.cancelSubscription).not.toHaveBeenCalled()
    })

    it('throws the op error message when the cancel op fails', async () => {
      mockWorkspaceApi.cancelSubscription.mockResolvedValue({
        billing_op_id: 'op-fail',
        cancel_at: '2026-06-01T00:00:00Z',
      })
      vi.mocked(useBillingOperationStore().startOperation).mockResolvedValue(
        operation({
          status: 'failed',
          errorMessage: 'processor rejected',
        }),
      )

      const billing = setupBilling()

      await expect(billing.cancelSubscription()).rejects.toThrow(
        'processor rejected',
      )
      expect(billing.error.value).toBe('processor rejected')
    })

    it('throws when the cancel op times out', async () => {
      mockWorkspaceApi.cancelSubscription.mockResolvedValue({
        billing_op_id: 'op-timeout',
        cancel_at: '2026-06-01T00:00:00Z',
      })
      vi.mocked(useBillingOperationStore().startOperation).mockResolvedValue(
        operation({
          status: 'timeout',
          errorMessage: 'billingOperation.cancelTimeout',
        }),
      )

      const billing = setupBilling()

      await expect(billing.cancelSubscription()).rejects.toThrow(
        'billingOperation.cancelTimeout',
      )
    })

    it('falls back to a generic message when a non-success op omits errorMessage', async () => {
      mockWorkspaceApi.cancelSubscription.mockResolvedValue({
        billing_op_id: 'op-noerr',
        cancel_at: '2026-06-01T00:00:00Z',
      })
      vi.mocked(useBillingOperationStore().startOperation).mockResolvedValue(
        operation({ status: 'failed', errorMessage: null }),
      )

      const billing = setupBilling()

      await expect(billing.cancelSubscription()).rejects.toThrow(
        'Failed to cancel subscription',
      )
    })

    it('propagates the error and skips polling when the cancel API fails', async () => {
      mockWorkspaceApi.cancelSubscription.mockRejectedValue(
        new Error('API down'),
      )

      const billing = setupBilling()

      await expect(billing.cancelSubscription()).rejects.toThrow('API down')
      expect(billing.error.value).toBe('API down')
      expect(useBillingOperationStore().startOperation).not.toHaveBeenCalled()
    })

    it.for([
      { railEnabled: true, billingClient: 'sdk' },
      { railEnabled: false, billingClient: 'legacy' },
    ])(
      'stamps the started event with the $billingClient client that will run the cancel',
      async ({ railEnabled, billingClient }) => {
        mockRail.enabled = railEnabled
        mockRail.cancelSubscription.mockResolvedValue({
          status: 'ok',
          value: { operationObserved: true },
        })
        mockWorkspaceApi.cancelSubscription.mockResolvedValue({
          billing_op_id: 'op-cancel',
          cancel_at: '2026-06-01T00:00:00Z',
        })
        vi.mocked(useBillingOperationStore().startOperation).mockResolvedValue(
          operation(),
        )

        await setupBilling().cancelSubscription()

        expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
          operation: 'operation',
          stage: 'started',
          outcome: 'pending',
          operation_type: 'cancel',
          billing_client: billingClient,
        })
      },
    )

    it('fires billing telemetry directly when the initiating call fails before a billing_op_id exists', async () => {
      mockWorkspaceApi.cancelSubscription.mockRejectedValue(
        new mockWorkspaceApiError('Upstream failure', 502),
      )

      const billing = setupBilling()

      await expect(billing.cancelSubscription()).rejects.toThrow(
        'Upstream failure',
      )
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'operation',
        stage: 'failed',
        outcome: 'failure',
        operation_type: 'cancel',
        billing_client: 'legacy',
        failure_category: 'api_rejected',
        duration_ms: expect.any(Number),
      })
    })

    it('categorizes a status-less initiating failure as network', async () => {
      mockWorkspaceApi.cancelSubscription.mockRejectedValue(
        new mockWorkspaceApiError('Failed to fetch'),
      )

      const billing = setupBilling()

      await expect(billing.cancelSubscription()).rejects.toThrow()
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({ failure_category: 'network' }),
      )
    })

    it('does not duplicate telemetry for a poller failure once a billing_op_id exists', async () => {
      mockWorkspaceApi.cancelSubscription.mockResolvedValue({
        billing_op_id: 'op-fail',
        cancel_at: '2026-06-01T00:00:00Z',
      })
      vi.mocked(useBillingOperationStore().startOperation).mockResolvedValue(
        operation({
          status: 'failed',
          errorMessage: 'processor rejected',
        }),
      )

      const billing = setupBilling()

      await expect(billing.cancelSubscription()).rejects.toThrow(
        'processor rejected',
      )
      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'failed' }),
      )
    })

    it('falls back to a generic error message when cancel rejects with a non-Error', async () => {
      mockWorkspaceApi.cancelSubscription.mockRejectedValue('boom')

      const billing = setupBilling()

      await expect(billing.cancelSubscription()).rejects.toBe('boom')
      expect(billing.error.value).toBe('Failed to cancel subscription')
    })

    it('treats an already-cancelled subscription as success and resyncs status', async () => {
      mockWorkspaceApi.cancelSubscription.mockRejectedValue(
        new mockWorkspaceApiError(
          'Subscription is already scheduled for cancellation',
          400,
          'ALREADY_CANCELED',
        ),
      )
      mockWorkspaceApi.getBillingStatus.mockResolvedValue({
        ...activeStatus,
        subscription_status: 'canceled',
        cancel_at: '2026-06-01T00:00:00Z',
      })

      const billing = setupBilling()

      await expect(billing.cancelSubscription()).resolves.toBeUndefined()
      expect(billing.error.value).toBeNull()
      // The scheduled cancellation the server already held is now what the UI
      // shows — the point of resyncing rather than reporting a failure.
      expect(billing.subscription.value?.endDate).toBe('2026-06-01T00:00:00Z')
      expect(billing.subscription.value?.tier).toBe('CREATOR')
      expect(useBillingOperationStore().startOperation).not.toHaveBeenCalled()
      expect(billing.isLoading.value).toBe(false)
      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'failed' }),
      )
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'operation',
        stage: 'started',
        outcome: 'pending',
        operation_type: 'cancel',
        billing_client: 'legacy',
      })
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith({
        operation: 'operation',
        stage: 'succeeded',
        outcome: 'success',
        operation_type: 'cancel',
        billing_client: 'legacy',
        duration_ms: expect.any(Number),
      })
    })

    it('stays a success when the follow-up status read also fails', async () => {
      mockWorkspaceApi.cancelSubscription.mockRejectedValue(
        new mockWorkspaceApiError('Already cancelled', 400, 'ALREADY_CANCELED'),
      )
      mockWorkspaceApi.getBillingStatus.mockRejectedValue(
        new Error('status read failed'),
      )

      const billing = setupBilling()

      // The flaky network that lost the original response is the same one that
      // can drop this read; it must not resurrect the false failure.
      await expect(billing.cancelSubscription()).resolves.toBeUndefined()
      expect(billing.error.value).toBeNull()
      expect(billing.isLoading.value).toBe(false)
    })

    it('does not swallow a 5xx that happens to echo the code', async () => {
      mockWorkspaceApi.cancelSubscription.mockRejectedValue(
        new mockWorkspaceApiError('Upstream failure', 500, 'ALREADY_CANCELED'),
      )

      const billing = setupBilling()

      await expect(billing.cancelSubscription()).rejects.toThrow(
        'Upstream failure',
      )
      expect(billing.error.value).toBe('Upstream failure')
    })

    it('still surfaces other API errors that carry a code', async () => {
      mockWorkspaceApi.cancelSubscription.mockRejectedValue(
        new mockWorkspaceApiError(
          'No active subscription to cancel',
          400,
          'NO_ACTIVE_SUBSCRIPTION',
        ),
      )

      const billing = setupBilling()

      await expect(billing.cancelSubscription()).rejects.toThrow(
        'No active subscription to cancel',
      )
      expect(billing.error.value).toBe('No active subscription to cancel')
    })
  })

  describe('resubscribe', () => {
    it('refreshes status and balance after a successful resubscribe', async () => {
      mockWorkspaceApi.resubscribe.mockResolvedValue({
        billing_op_id: 'op-resub',
        status: 'active',
      })
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)

      const billing = setupBilling()
      await billing.resubscribe()

      expect(mockWorkspaceApi.resubscribe).toHaveBeenCalledTimes(1)
      expect(mockWorkspaceApi.getBillingStatus).toHaveBeenCalledTimes(1)
      expect(mockWorkspaceApi.getBillingBalance).toHaveBeenCalledTimes(1)
      expect(billing.subscription.value?.tier).toBe('CREATOR')
      expect(billing.balance.value?.amountMicros).toBe(5_000_000)
      expect(billing.error.value).toBeNull()
      expect(billing.isLoading.value).toBe(false)
    })

    it('waits for a pending resubscribe op to succeed before resolving', async () => {
      mockWorkspaceApi.resubscribe.mockResolvedValue({
        billing_op_id: 'op-resub-pending',
        status: 'pending',
      })
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)
      vi.mocked(useBillingOperationStore().startOperation).mockResolvedValue(
        billingOperation({
          opId: 'op-resub-pending',
          type: 'subscription',
          status: 'succeeded',
          errorMessage: null,
          startedAt: 0,
        }),
      )

      const billing = setupBilling()
      await billing.resubscribe()

      expect(useBillingOperationStore().startOperation).toHaveBeenCalledWith(
        'op-resub-pending',
        'subscription',
      )
      expect(billing.error.value).toBeNull()
    })

    it('throws when a pending resubscribe op fails', async () => {
      mockWorkspaceApi.resubscribe.mockResolvedValue({
        billing_op_id: 'op-resub-failed',
        status: 'pending',
      })
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)
      vi.mocked(useBillingOperationStore().startOperation).mockResolvedValue(
        billingOperation({
          opId: 'op-resub-failed',
          type: 'subscription',
          status: 'failed',
          errorMessage: 'card declined',
          startedAt: 0,
        }),
      )

      const billing = setupBilling()

      await expect(billing.resubscribe()).rejects.toThrow('card declined')
      expect(billing.error.value).toBe('card declined')
    })

    it('keeps the mutation successful when reconciliation fails', async () => {
      mockWorkspaceApi.resubscribe.mockResolvedValue({
        billing_op_id: 'op-resub',
        status: 'active',
      })
      mockWorkspaceApi.getBillingStatus.mockRejectedValue(
        new Error('status unavailable'),
      )
      mockWorkspaceApi.getBillingBalance.mockRejectedValue(
        new Error('balance unavailable'),
      )

      const billing = setupBilling()

      await expect(billing.resubscribe()).resolves.toBeUndefined()
      expect(mockWorkspaceApi.resubscribe).toHaveBeenCalledOnce()
      expect(mockWorkspaceApi.getBillingStatus).toHaveBeenCalledOnce()
      expect(mockWorkspaceApi.getBillingBalance).toHaveBeenCalledOnce()
    })

    it('sets error, rethrows, and skips the refresh when the API call fails', async () => {
      mockWorkspaceApi.resubscribe.mockRejectedValue(
        new Error('reactivation failed'),
      )

      const billing = setupBilling()

      await expect(billing.resubscribe()).rejects.toThrow('reactivation failed')
      expect(billing.error.value).toBe('reactivation failed')
      expect(billing.isLoading.value).toBe(false)
      expect(mockWorkspaceApi.getBillingStatus).not.toHaveBeenCalled()
      expect(mockWorkspaceApi.getBillingBalance).not.toHaveBeenCalled()
    })

    it('falls back to a generic error message for non-Error rejections', async () => {
      mockWorkspaceApi.resubscribe.mockRejectedValue('boom')

      const billing = setupBilling()

      await expect(billing.resubscribe()).rejects.toBe('boom')
      expect(billing.error.value).toBe('Failed to resubscribe')
    })
    it('treats a subscription with no scheduled cancellation as success and resyncs status', async () => {
      mockWorkspaceApi.resubscribe.mockRejectedValue(
        new mockWorkspaceApiError(
          'Subscription is not scheduled for cancellation',
          400,
          'NOT_SCHEDULED_FOR_CANCELLATION',
        ),
      )
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)

      const billing = setupBilling()

      await expect(billing.resubscribe()).resolves.toBeUndefined()
      expect(billing.error.value).toBeNull()
      // No scheduled cancellation left on the resynced subscription.
      expect(billing.subscription.value?.endDate).toBeNull()
      expect(billing.subscription.value?.tier).toBe('CREATOR')
      expect(billing.canAccessSubscriptionFeatures.value).toBe(true)
      expect(billing.isLoading.value).toBe(false)
    })

    it('refreshes balance too, matching the successful resubscribe path', async () => {
      mockWorkspaceApi.resubscribe.mockRejectedValue(
        new mockWorkspaceApiError(
          'Not scheduled',
          400,
          'NOT_SCHEDULED_FOR_CANCELLATION',
        ),
      )
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)

      const billing = setupBilling()
      await billing.resubscribe()

      expect(billing.balance.value?.amountMicros).toBe(5_000_000)
    })

    it('waits for both reconciliation reads to settle before clearing the error', async () => {
      mockWorkspaceApi.resubscribe.mockRejectedValue(
        new mockWorkspaceApiError(
          'Not scheduled',
          400,
          'NOT_SCHEDULED_FOR_CANCELLATION',
        ),
      )
      // Staggered on purpose: the status read fails immediately, the balance
      // read fails only after the branch has had every chance to finish.
      // Releasing on the first rejection lets the late one write its failure
      // into error after the branch already cleared it.
      mockWorkspaceApi.getBillingStatus.mockRejectedValue(
        new Error('status down'),
      )
      const balance = createDeferred<never>()
      mockWorkspaceApi.getBillingBalance.mockReturnValue(balance.promise)

      const billing = setupBilling()
      const pending = billing.resubscribe()
      await new Promise((resolve) => setTimeout(resolve, 0))
      balance.reject(new Error('balance down'))

      await expect(pending).resolves.toBeUndefined()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(billing.error.value).toBeNull()
    })

    it('stays a success when the follow-up reads also fail', async () => {
      mockWorkspaceApi.resubscribe.mockRejectedValue(
        new mockWorkspaceApiError(
          'Not scheduled',
          400,
          'NOT_SCHEDULED_FOR_CANCELLATION',
        ),
      )
      mockWorkspaceApi.getBillingStatus.mockRejectedValue(new Error('down'))
      mockWorkspaceApi.getBillingBalance.mockRejectedValue(new Error('down'))

      const billing = setupBilling()

      await expect(billing.resubscribe()).resolves.toBeUndefined()
      expect(billing.error.value).toBeNull()
    })
  })

  describe('topup', () => {
    const topupResponse = {
      billing_op_id: 'op-topup',
      topup_id: 'topup-1',
      status: 'completed' as const,
      amount_cents: 500,
    }

    it('returns the createTopup response without refreshing status or balance', async () => {
      mockWorkspaceApi.createTopup.mockResolvedValue(topupResponse)

      const billing = setupBilling()
      const result = await billing.topup(500)

      expect(mockWorkspaceApi.createTopup).toHaveBeenCalledWith(
        500,
        expect.any(String),
      )
      expect(result).toBe(topupResponse)
      await billing.topup(500)
      const keys = mockWorkspaceApi.createTopup.mock.calls.map(
        (call) => call[1],
      )
      expect(keys[0]).not.toBe(keys[1])
      expect(mockWorkspaceApi.getBillingStatus).not.toHaveBeenCalled()
      expect(mockWorkspaceApi.getBillingBalance).not.toHaveBeenCalled()
      expect(billing.error.value).toBeNull()
      expect(billing.isLoading.value).toBe(false)
    })

    it('does not surface an unsent payment canceled by its own guard as a billing error', async () => {
      const billing = setupBilling()
      const scope = new AbortController()
      mockWorkspaceApi.createTopup.mockImplementationOnce(async () => {
        scope.abort()
        return Promise.reject(scope.signal.reason)
      })
      await expect(billing.topup(500, scope.signal)).resolves.toBeUndefined()
      expect(billing.error.value).toBeNull()
      expect(billing.isLoading.value).toBe(false)
    })

    it('preserves a real payment failure even when a late quote cancels further dispatch', async () => {
      const billing = setupBilling()
      const scope = new AbortController()
      mockWorkspaceApi.createTopup.mockImplementationOnce(async () => {
        scope.abort()
        return Promise.reject(new Error('card declined'))
      })
      await expect(billing.topup(500, scope.signal)).rejects.toThrow(
        'card declined',
      )
    })

    it('sets error and rethrows when the API call fails', async () => {
      mockWorkspaceApi.createTopup.mockRejectedValue(new Error('card declined'))

      const billing = setupBilling()

      await expect(billing.topup(500)).rejects.toThrow('card declined')
      expect(billing.error.value).toBe('card declined')
      expect(billing.isLoading.value).toBe(false)
    })

    it('falls back to a generic error message for non-Error rejections', async () => {
      mockWorkspaceApi.createTopup.mockRejectedValue('boom')

      const billing = setupBilling()

      await expect(billing.topup(500)).rejects.toBe('boom')
      expect(billing.error.value).toBe('Failed to top up credits')
    })
  })

  describe('plans / currentPlanSlug / fetchPlans', () => {
    it('prefers the plan slug from status over the billingPlans fallback', async () => {
      mockBillingPlans.currentPlanSlug.value = 'plans-fallback'
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)

      const billing = setupBilling()
      await billing.fetchStatus()

      expect(billing.currentPlanSlug.value).toBe('creator-monthly')
    })

    it('falls back to billingPlans.currentPlanSlug when status has no plan slug', async () => {
      mockBillingPlans.currentPlanSlug.value = 'plans-fallback'

      const billing = setupBilling()

      expect(billing.currentPlanSlug.value).toBe('plans-fallback')
    })

    it('propagates a soft error from billingPlans into billing.error', async () => {
      mockBillingPlans.fetchPlans.mockResolvedValue(undefined)
      mockBillingPlans.error.value = 'plans lookup failed'

      const billing = setupBilling()
      await billing.fetchPlans()

      expect(billing.error.value).toBe('plans lookup failed')
    })
  })

  describe('initialize free-tier balance refresh', () => {
    it('does not re-fetch balance when free tier already has a positive balance', async () => {
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(freeStatus)
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)

      const billing = setupBilling()
      await billing.initialize()

      // One initial fetch only — the free-tier zero-balance reload branch
      // must not trigger when amountMicros > 0.
      expect(mockWorkspaceApi.getBillingBalance).toHaveBeenCalledTimes(1)
      expect(billing.isFreeTier.value).toBe(true)
      expect(billing.balance.value?.amountMicros).toBe(5_000_000)
    })
  })

  describe('subscribe argument forwarding', () => {
    it('forwards undefined options when called with planSlug only', async () => {
      mockWorkspaceApi.subscribe.mockResolvedValue({
        billing_op_id: 'op-x',
        status: 'subscribed',
      })
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)

      const billing = setupBilling()
      await billing.subscribe('pro')

      expect(mockWorkspaceApi.subscribe).toHaveBeenCalledWith('pro', undefined)
    })

    it('forwards team_credit_stop options to the api', async () => {
      mockWorkspaceApi.subscribe.mockResolvedValue({
        billing_op_id: 'op-y',
        status: 'needs_payment_method',
      })
      mockWorkspaceApi.getBillingStatus.mockResolvedValue(activeStatus)
      mockWorkspaceApi.getBillingBalance.mockResolvedValue(positiveBalance)

      const billing = setupBilling()
      await billing.subscribe('team_per_credit_annual', {
        teamCreditStopId: 'team_700',
        billingCycle: 'yearly',
      })

      expect(mockWorkspaceApi.subscribe).toHaveBeenCalledWith(
        'team_per_credit_annual',
        { teamCreditStopId: 'team_700', billingCycle: 'yearly' },
      )
    })
  })

  describe('previewSubscribe does not refresh state', () => {
    it('does not call fetchStatus or fetchBalance after a successful preview', async () => {
      mockWorkspaceApi.previewSubscribe.mockResolvedValue({
        allowed: true,
        transition_type: 'new',
        effective_at: 'now',
        is_immediate: true,
        cost_today_cents: 0,
        cost_next_period_cents: 0,
        credits_today_cents: 0,
        credits_next_period_cents: 0,
        new_plan: {},
      })

      const billing = setupBilling()
      await billing.previewSubscribe('pro')

      expect(mockWorkspaceApi.getBillingStatus).not.toHaveBeenCalled()
      expect(mockWorkspaceApi.getBillingBalance).not.toHaveBeenCalled()
    })
  })
})
