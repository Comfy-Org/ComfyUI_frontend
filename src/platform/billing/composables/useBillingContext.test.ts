import type { BillingStatusResponse, Plan } from '@comfyorg/billing-core'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { storeToRefs } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, computed, ref } from 'vue'
import type { Ref } from 'vue'

import { useErrorHandling } from '@/composables/useErrorHandling'
import { billingApi } from '@/platform/billing/api/billingApi'
import {
  readCheckoutOperation,
  refreshBilling,
} from '@/platform/billing/billingRefresh'
import { useWorkspaceBillingStateStore } from '@/platform/billing/stores/workspaceBillingStateStore'
import { useSubscription } from '@/platform/billing/subscription/composables/useSubscription'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'

import { useBillingContext as useSharedBillingContext } from './useBillingContext'

vi.mock(import('firebase/auth'))
vi.mock(import('@/composables/useErrorHandling'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@comfyorg/telemetry/reportError'))

function useBillingContext() {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  return scope.run(useSharedBillingContext)!
}

const DEFAULT_BILLING_STATUS: BillingStatusResponse = {
  ended_at: null,
  is_active: true,
  max_seats: 73,
  occupied_seats: 72,
  has_funds: true,
  team_credit_stop: null,
  scheduled_change: null,
  subscription_tier: 'PRO',
  subscription_duration: 'MONTHLY',
}

const { mockPlans, mockFetchPlans, mockIsCloud } = vi.hoisted(() => ({
  mockPlans: { value: [] as Plan[] },
  mockFetchPlans: vi.fn(async () => undefined),
  mockIsCloud: { value: true },
}))

const mockBillingStatus: { value: Partial<BillingStatusResponse> } = {
  value: { ...DEFAULT_BILLING_STATUS },
}

let mockIsPersonal: Ref<boolean>

vi.mock(import('@/platform/distribution/types'), () => {
  return {
    get isCloud() {
      return mockIsCloud.value
    },
  }
})

vi.mock(import('@/platform/billing/subscription/composables/useSubscription'))

vi.mock(import('@/platform/auth/composables/useAuthActions'))

vi.mock<unknown>(
  import('@/platform/billing/subscription/composables/useBillingPlans'),
  () => ({
    useBillingPlans: () => ({
      get plans() {
        return mockPlans
      },
      currentPlanSlug: { value: null },
      isLoading: { value: false },
      error: { value: null },
      fetchPlans: mockFetchPlans,
      getPlanBySlug: vi.fn(() => null),
    }),
  }),
)

vi.mock(import('@/platform/billing/api/billingApi'))

describe('useBillingContext', () => {
  beforeEach(() => {
    vi.mocked(billingApi.getBillingStatus).mockImplementation(async () => ({
      ...DEFAULT_BILLING_STATUS,
      ...mockBillingStatus.value,
    }))
    vi.mocked(billingApi.getBillingBalance).mockResolvedValue({
      amount_micros: 10000000,
      currency: 'usd',
    })
    mockIsCloud.value = true

    const workspaceStore = useTeamWorkspaceStore()
    const refs = storeToRefs(workspaceStore)
    mockIsPersonal = refs.isInPersonalWorkspace
    Object.assign(workspaceStore, {
      activeWorkspaceId: computed(() =>
        mockIsPersonal.value ? 'personal-123' : 'team-456',
      ),
      activeWorkspace: computed(() =>
        fromPartial<NonNullable<typeof workspaceStore.activeWorkspace>>({
          id: mockIsPersonal.value ? 'personal-123' : 'team-456',
          type: mockIsPersonal.value ? 'personal' : 'team',
        }),
      ),
    })
    vi.mocked(useWorkspaceBillingStateStore().updateSummary).mockImplementation(
      () => {},
    )
    mockIsPersonal.value = true
    mockPlans.value = []
    const subscription = useSubscription()
    subscription.subscriptionStatus.value = {
      ended_at: null,
      is_active: true,
      has_funds: true,
      max_seats: 0,
      occupied_seats: 0,
      team_credit_stop: null,
      scheduled_change: null,
      renewal_date: '2025-01-01T00:00:00Z',
    }
    subscription.subscriptionTier = computed(() => 'PRO')
    subscription.subscriptionDuration = computed(() => 'MONTHLY')
    subscription.isCancelled = computed(() =>
      Boolean(subscription.subscriptionStatus.value?.cancel_at),
    )
    mockBillingStatus.value = { ...DEFAULT_BILLING_STATUS }
  })

  it('selects workspace type for a Cloud personal workspace', () => {
    mockIsPersonal.value = true

    const { type } = useBillingContext()
    expect(type.value).toBe('workspace')
  })

  it('selects workspace type for a Cloud team workspace', () => {
    mockIsPersonal.value = false

    const { type } = useBillingContext()
    expect(type.value).toBe('workspace')
  })

  describe('canRunWorkflows', () => {
    it('is true when not on free tier', async () => {
      useRemoteConfigStore().acceptConfig(
        { free_tier_balance: { allowance: 5, used: 5, remaining: 0 } },
        true,
      )
      useSubscription().subscriptionTier = computed(() => 'PRO')
      mockIsCloud.value = true
      const context = useBillingContext()
      await context.initialize()
      expect(context.canRunWorkflows.value).toBe(true)
    })

    it('is true when on free tier and freeTierExecutionPermitted is true', async () => {
      useRemoteConfigStore().acceptConfig(
        { free_tier_balance: { allowance: 5, used: 0, remaining: 5 } },
        true,
      )
      useSubscription().subscriptionTier = computed(() => 'FREE')
      mockBillingStatus.value.subscription_tier = 'FREE'
      useSubscription().subscriptionStatus.value = {
        ...useSubscription().subscriptionStatus.value!,
        subscription_tier: 'FREE',
      }
      mockIsCloud.value = true
      const context = useBillingContext()
      await context.initialize()
      expect(context.canRunWorkflows.value).toBe(true)
    })

    it('is false when on free tier on cloud and freeTierExecutionPermitted is false', async () => {
      useRemoteConfigStore().acceptConfig(
        { free_tier_balance: { allowance: 5, used: 5, remaining: 0 } },
        true,
      )
      useSubscription().subscriptionTier = computed(() => 'FREE')
      mockBillingStatus.value.subscription_tier = 'FREE'
      useSubscription().subscriptionStatus.value = {
        ...useSubscription().subscriptionStatus.value!,
        subscription_tier: 'FREE',
      }
      mockIsCloud.value = true
      const context = useBillingContext()
      await context.initialize()
      expect(context.canRunWorkflows.value).toBe(false)
    })

    it('is true when on free tier off cloud even if freeTierExecutionPermitted is false', async () => {
      useRemoteConfigStore().acceptConfig(
        { free_tier_balance: { allowance: 5, used: 5, remaining: 0 } },
        true,
      )
      useSubscription().subscriptionTier = computed(() => 'FREE')
      mockBillingStatus.value.subscription_tier = 'FREE'
      useSubscription().subscriptionStatus.value = {
        ...useSubscription().subscriptionStatus.value!,
        subscription_tier: 'FREE',
      }
      mockIsCloud.value = false
      const context = useBillingContext()
      await context.initialize()
      expect(context.canRunWorkflows.value).toBe(true)
    })

    it('is true when config is not loaded, even if freeTierExecutionPermitted is false', async () => {
      useRemoteConfigStore().invalidate()
      useSubscription().subscriptionTier = computed(() => 'FREE')
      mockBillingStatus.value.subscription_tier = 'FREE'
      useSubscription().subscriptionStatus.value = {
        ...useSubscription().subscriptionStatus.value!,
        subscription_tier: 'FREE',
      }
      mockIsCloud.value = true
      const context = useBillingContext()
      await context.initialize()
      expect(context.canRunWorkflows.value).toBe(true)
    })
  })

  it('forwards the renewal invoice from workspace billing', async () => {
    const invoice = {
      amount_due: 5000,
      currency: 'usd',
    }
    mockBillingStatus.value.renewal_invoice = invoice

    const context = useBillingContext()
    await context.initialize()

    expect(context.renewalInvoice.value).toStrictEqual(invoice)
  })

  it('forwards the period credit grant from workspace billing', async () => {
    const grant = {
      state: 'amount' as const,
      credits: 2000,
      period: 'MONTHLY' as const,
    }
    mockBillingStatus.value.period_credit_grant = grant

    const context = useBillingContext()
    await context.initialize()

    expect(context.periodCreditGrant.value).toStrictEqual(grant)
  })

  it.for([{ served: '2026-12-01T00:00:00Z' }, { served: undefined }] as const)(
    'forwards the next credit refill as served ($served)',
    async ({ served }) => {
      mockBillingStatus.value.next_credit_refill_at = served

      const context = useBillingContext()
      await context.initialize()

      expect(context.nextCreditRefillAt.value).toBe(served ?? null)
    },
  )

  it('exposes initialize action', async () => {
    const { initialize } = useBillingContext()
    await expect(initialize()).resolves.toBeUndefined()
  })

  it('exposes fetchStatus action', async () => {
    const { fetchStatus } = useBillingContext()
    await expect(fetchStatus()).resolves.toBeUndefined()
  })

  it('exposes fetchBalance action', async () => {
    const { fetchBalance } = useBillingContext()
    await expect(fetchBalance()).resolves.toBeUndefined()
  })

  it('exposes subscribe action', async () => {
    const { subscribe } = useBillingContext()
    await expect(subscribe('pro-monthly')).resolves.toEqual({
      billing_op_id: 'op-1',
      status: 'subscribed',
    })
  })

  it('passes the direct payment guard through workspace billing', async () => {
    useRemoteConfigStore().acceptConfig({}, true)
    const context = useBillingContext()
    await nextTick()
    const { signal } = new AbortController()
    await context.topup(500, signal)
    expect(billingApi.createTopup).toHaveBeenCalledWith(
      500,
      expect.any(String),
      signal,
    )
  })

  it('routes migrated Stripe topups through workspace billing', async () => {
    useRemoteConfigStore().acceptConfig({}, true)

    const context = useBillingContext()
    await nextTick()
    vi.clearAllMocks()

    expect(context.type.value).toBe('workspace')
    await context.topup(500)

    expect(billingApi.createTopup).toHaveBeenCalledWith(500, expect.any(String))
  })

  it.for([
    { pending: 'op-1', found: true },
    { pending: undefined, found: false },
  ])(
    'finds an operation the server reports after the first read (pending: $pending)',
    async ({ pending, found }) => {
      vi.mocked(billingApi.getBillingOpStatus).mockImplementation(
        async (id) => ({
          id,
          status: 'pending',
          started_at: new Date().toISOString(),
        }),
      )
      useBillingContext()
      await vi.waitFor(() =>
        expect(billingApi.getBillingStatus).toHaveBeenCalled(),
      )
      vi.clearAllMocks()
      mockBillingStatus.value = {
        ...DEFAULT_BILLING_STATUS,
        pending_billing_op_id: pending,
      }

      await expect(readCheckoutOperation()).resolves.toBe(found)

      expect(billingApi.getBillingStatus).toHaveBeenCalledOnce()
      expect(billingApi.getBillingBalance).not.toHaveBeenCalled()
    },
  )

  it('rejects topup amounts that are not positive whole-dollar cents', async () => {
    const { topup } = useBillingContext()
    await expect(topup(550)).rejects.toThrow()
    await expect(topup(0)).rejects.toThrow()
    await expect(topup(-100)).rejects.toThrow()
    await expect(topup(99.5)).rejects.toThrow()
  })

  describe('announced billing refreshes', () => {
    it('stops answering refreshes and checkout reads once its scope stops', async () => {
      const scope = effectScope()
      scope.run(useSharedBillingContext)
      await vi.waitFor(() =>
        expect(billingApi.getBillingStatus).toHaveBeenCalled(),
      )
      scope.stop()
      vi.clearAllMocks()
      mockBillingStatus.value = {
        ...DEFAULT_BILLING_STATUS,
        pending_billing_op_id: 'op-1',
      }

      await refreshBilling('account')

      await expect(readCheckoutOperation()).resolves.toBe(false)
      expect(billingApi.getBillingStatus).not.toHaveBeenCalled()
      expect(billingApi.getBillingBalance).not.toHaveBeenCalled()
    })
  })

  describe('Cloud billing_status pushes', () => {
    const push = {
      billing_status: { has_funds: true, scoped_has_funds: { agent: false } },
    }

    function useFakeClock() {
      vi.useFakeTimers()
      onTestFinished(() => {
        vi.useRealTimers()
      })
    }

    function runContext() {
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      const context = scope.run(useSharedBillingContext)!
      return { scope, context }
    }

    async function settledContext() {
      useFakeClock()
      const run = runContext()
      await vi.advanceTimersByTimeAsync(0)
      expect(run.context.isInitialized.value).toBe(true)
      vi.clearAllMocks()
      return run
    }

    it('reads status and balance once after a burst of pushes', async () => {
      await settledContext()

      api.dispatchCustomEvent('billing_status', push)
      api.dispatchCustomEvent('billing_status', push)
      api.dispatchCustomEvent('billing_status', push)
      await vi.advanceTimersByTimeAsync(999)
      expect(billingApi.getBillingStatus).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1)
      expect(billingApi.getBillingStatus).toHaveBeenCalledOnce()
      expect(billingApi.getBillingBalance).toHaveBeenCalledOnce()
    })

    it('still reads while pushes keep arriving less than a second apart', async () => {
      await settledContext()

      for (let elapsed = 0; elapsed < 5_000; elapsed += 500) {
        api.dispatchCustomEvent('billing_status', push)
        await vi.advanceTimersByTimeAsync(500)
      }

      expect(billingApi.getBillingStatus).toHaveBeenCalledOnce()
    })

    it('reports failed status and balance reads after a push', async () => {
      await settledContext()
      const statusFailure = new Error('status read rejected')
      const balanceFailure = new Error('balance read rejected')
      vi.mocked(billingApi.getBillingStatus).mockRejectedValue(statusFailure)
      vi.mocked(billingApi.getBillingBalance).mockRejectedValue(balanceFailure)

      api.dispatchCustomEvent('billing_status', push)
      await vi.advanceTimersByTimeAsync(1_000)

      expect(reportError).toHaveBeenCalledWith(statusFailure, {
        surface: 'billing',
        errorType: 'error_refreshing_billing_status_after_push',
      })
      expect(reportError).toHaveBeenCalledWith(balanceFailure, {
        surface: 'billing',
        errorType: 'error_refreshing_billing_balance_after_push',
      })
    })

    it('keeps unanswered reads after a push in Datadog only', async () => {
      await settledContext()
      const dropped = new WorkspaceApiError('Failed to fetch')
      vi.mocked(billingApi.getBillingStatus).mockRejectedValue(dropped)
      vi.mocked(billingApi.getBillingBalance).mockRejectedValue(dropped)

      api.dispatchCustomEvent('billing_status', push)
      await vi.advanceTimersByTimeAsync(1_000)

      expect(reportError).toHaveBeenCalledWith(dropped, {
        surface: 'billing',
        errorType: 'error_refreshing_billing_status_after_push',
        sentryMode: 'never',
      })
      expect(reportError).toHaveBeenCalledWith(dropped, {
        surface: 'billing',
        errorType: 'error_refreshing_billing_balance_after_push',
        sentryMode: 'never',
      })
    })

    it('reads again once initialization settles when a push arrived during it', async () => {
      useFakeClock()
      let settleInitialStatus!: (status: BillingStatusResponse) => void
      vi.mocked(billingApi.getBillingStatus).mockReturnValueOnce(
        new Promise((resolve) => {
          settleInitialStatus = resolve
        }),
      )
      const { context } = runContext()
      await vi.advanceTimersByTimeAsync(0)
      expect(context.isInitialized.value).toBe(false)

      api.dispatchCustomEvent('billing_status', push)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(billingApi.getBillingStatus).toHaveBeenCalledOnce()

      settleInitialStatus({ ...DEFAULT_BILLING_STATUS })
      await vi.advanceTimersByTimeAsync(0)
      expect(context.isInitialized.value).toBe(true)
      await vi.advanceTimersByTimeAsync(1_000)

      expect(billingApi.getBillingStatus).toHaveBeenCalledTimes(2)
    })

    it('drops a pending push read once its scope stops', async () => {
      const { scope } = await settledContext()

      api.dispatchCustomEvent('billing_status', push)
      scope.stop()
      api.dispatchCustomEvent('billing_status', push)
      await vi.advanceTimersByTimeAsync(5_000)

      expect(billingApi.getBillingStatus).not.toHaveBeenCalled()
      expect(billingApi.getBillingBalance).not.toHaveBeenCalled()
    })
  })

  describe('workspace not loaded yet', () => {
    function holdWorkspaceUnloaded(type: 'personal' | 'team') {
      const loaded = ref(false)
      const workspaceStore = useTeamWorkspaceStore()
      Object.assign(workspaceStore, {
        activeWorkspace: computed(() =>
          loaded.value
            ? fromPartial<NonNullable<typeof workspaceStore.activeWorkspace>>({
                id: `${type}-1`,
                type,
              })
            : null,
        ),
      })
      return loaded
    }

    it('runs a fresh read asked for while unknown once routing is known', async () => {
      const loaded = holdWorkspaceUnloaded('personal')
      const context = useBillingContext()
      vi.clearAllMocks()

      await context.fetchStatus({ fresh: true })
      expect(useSubscription().fetchStatusDirect).not.toHaveBeenCalled()

      loaded.value = true

      await vi.waitFor(() => {
        expect(billingApi.getBillingStatus).toHaveBeenCalledTimes(2)
      })
    })

    it('reports a deferred fresh read failure with the same telemetry as an immediate one', async () => {
      const loaded = holdWorkspaceUnloaded('personal')
      const context = useBillingContext()
      vi.clearAllMocks()
      const failure = new Error('status read rejected')
      vi.mocked(billingApi.getBillingStatus).mockRejectedValue(failure)

      await context.fetchStatus({ fresh: true })
      expect(reportError).not.toHaveBeenCalled()

      loaded.value = true

      await vi.waitFor(() => {
        expect(reportError).toHaveBeenCalledWith(failure, {
          surface: 'agent',
          errorType: 'error_refreshing_agent_billing_status',
        })
      })
    })

    it('still runs the owed fresh read when initializing the billing context throws', async () => {
      const loaded = holdWorkspaceUnloaded('personal')
      const context = useBillingContext()
      vi.clearAllMocks()
      const initFailure = new Error('balance read rejected')
      vi.mocked(billingApi.getBillingBalance).mockRejectedValue(initFailure)

      await context.fetchStatus({ fresh: true })

      loaded.value = true

      await vi.waitFor(() => {
        expect(billingApi.getBillingStatus).toHaveBeenCalledTimes(2)
      })
      expect(context.isInitialized.value).toBe(false)
      expect(reportError).toHaveBeenCalledWith(initFailure, {
        surface: 'billing',
        errorType: 'error_initializing_billing_context',
      })
    })

    it('keeps an initialization that got no response out of Sentry', async () => {
      const loaded = holdWorkspaceUnloaded('personal')
      useBillingContext()
      vi.clearAllMocks()
      const unanswered = new WorkspaceApiError('Failed to fetch')
      vi.mocked(billingApi.getBillingBalance).mockRejectedValue(unanswered)

      loaded.value = true

      await vi.waitFor(() => {
        expect(reportError).toHaveBeenCalledWith(unanswered, {
          surface: 'billing',
          errorType: 'error_initializing_billing_context',
          sentryMode: 'never',
        })
      })
    })

    it('shares one adapter initialization between concurrent callers', async () => {
      const loaded = holdWorkspaceUnloaded('personal')
      const context = useBillingContext()
      vi.clearAllMocks()

      let settleStatus!: () => void
      vi.mocked(billingApi.getBillingStatus).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            settleStatus = () =>
              resolve({ ...DEFAULT_BILLING_STATUS, ...mockBillingStatus.value })
          }),
      )
      const settled = { first: false, second: false }
      const first = context.initialize().then(() => (settled.first = true))
      const second = context.initialize().then(() => (settled.second = true))
      loaded.value = true
      await vi.waitFor(() =>
        expect(billingApi.getBillingStatus).toHaveBeenCalledTimes(1),
      )

      expect(settled).toEqual({ first: false, second: false })

      settleStatus()
      await Promise.all([first, second])

      expect(settled).toEqual({ first: true, second: true })
      expect(billingApi.getBillingStatus).toHaveBeenCalledTimes(1)
    })

    it('reads empty and makes no billing call while unknown, then routes to workspace billing for a personal workspace', async () => {
      const loaded = holdWorkspaceUnloaded('personal')
      const context = useBillingContext()
      vi.clearAllMocks()

      const initializing = context.initialize()
      await context.fetchStatus()
      await context.fetchBalance()

      expect(context.type.value).toBe('unknown')
      expect(context.subscription.value).toBeNull()
      expect(context.balance.value).toBeNull()
      expect(context.canAccessSubscriptionFeatures.value).toBe(false)
      expect(billingApi.getBillingStatus).not.toHaveBeenCalled()
      expect(billingApi.getBillingBalance).not.toHaveBeenCalled()
      expect(useSubscription().fetchStatusDirect).not.toHaveBeenCalled()

      loaded.value = true
      await initializing

      expect(context.type.value).toBe('workspace')
      expect(context.isInitialized.value).toBe(true)
      expect(billingApi.getBillingStatus).toHaveBeenCalled()
      expect(billingApi.getBillingBalance).toHaveBeenCalled()
      expect(useSubscription().fetchStatusDirect).not.toHaveBeenCalled()
    })

    it('lets off-Cloud users run workflows before any workspace loads', () => {
      holdWorkspaceUnloaded('personal')
      mockIsCloud.value = false
      const context = useBillingContext()

      expect(context.type.value).toBe('unknown')
      expect(context.canAccessSubscriptionFeatures.value).toBe(true)
      expect(context.canRunWorkflows.value).toBe(true)
    })

    it('makes no billing call while unknown, then routes to workspace billing for a team', async () => {
      const loaded = holdWorkspaceUnloaded('team')
      const context = useBillingContext()
      vi.clearAllMocks()

      const initializing = context.initialize()
      await context.fetchStatus()

      expect(context.type.value).toBe('unknown')
      expect(billingApi.getBillingStatus).not.toHaveBeenCalled()
      expect(useSubscription().fetchStatusDirect).not.toHaveBeenCalled()

      loaded.value = true
      await initializing

      expect(billingApi.getBillingStatus).toHaveBeenCalled()
      expect(context.type.value).toBe('workspace')
      expect(useSubscription().fetchStatusDirect).not.toHaveBeenCalled()
    })

    it('reports a presentable error once if the workspace never loads', async () => {
      vi.useFakeTimers()
      onTestFinished(() => {
        vi.useRealTimers()
      })
      holdWorkspaceUnloaded('team')
      const context = useBillingContext()
      vi.clearAllMocks()

      const outcome = context.topup(500)
      await vi.advanceTimersByTimeAsync(10_000)
      await outcome

      expect(
        useErrorHandling().toastErrorHandler,
      ).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          message: "We couldn't reach your account. Try again in a moment.",
        }),
      )
      expect(billingApi.createTopup).not.toHaveBeenCalled()
    })

    it('reports the billing portal as not opened if the workspace never loads', async () => {
      vi.useFakeTimers()
      onTestFinished(() => {
        vi.useRealTimers()
      })
      holdWorkspaceUnloaded('team')
      const context = useBillingContext()
      vi.clearAllMocks()

      const outcome = context.manageSubscription()
      await vi.advanceTimersByTimeAsync(10_000)

      await expect(outcome).resolves.toEqual({
        ok: false,
        reason: 'routing_unavailable',
      })
      expect(useErrorHandling().toastErrorHandler).toHaveBeenCalledOnce()
    })

    it.for([
      {
        name: 'cancelSubscription',
        run: (context: ReturnType<typeof useBillingContext>) =>
          context.cancelSubscription(),
      },
      {
        name: 'resubscribe',
        run: (context: ReturnType<typeof useBillingContext>) =>
          context.resubscribe(),
      },
    ])(
      'rejects $name for its caller to show if the workspace never loads',
      async ({ run }) => {
        vi.useFakeTimers()
        onTestFinished(() => {
          vi.useRealTimers()
        })
        holdWorkspaceUnloaded('team')
        const context = useBillingContext()
        vi.clearAllMocks()

        const outcome = run(context).then(
          () => 'resolved',
          (error: unknown) => error,
        )
        await vi.advanceTimersByTimeAsync(10_000)

        expect(await outcome).toMatchObject({
          message: "We couldn't reach your account. Try again in a moment.",
        })
        expect(useErrorHandling().toastErrorHandler).not.toHaveBeenCalled()
      },
    )

    it('drops an action silently when the workspace changed during the wait', async () => {
      const current = ref<{ id: string; type?: 'team' }>({ id: 'ws-a' })
      const workspaceStore = useTeamWorkspaceStore()
      Object.assign(workspaceStore, {
        activeWorkspace: computed(() =>
          fromPartial<NonNullable<typeof workspaceStore.activeWorkspace>>(
            current.value,
          ),
        ),
      })
      const context = useBillingContext()
      vi.clearAllMocks()

      const pending = context.topup(500)
      await nextTick()
      current.value = { id: 'ws-b', type: 'team' }
      await pending

      expect(billingApi.createTopup).not.toHaveBeenCalled()
      expect(useErrorHandling().toastErrorHandler).not.toHaveBeenCalled()
    })

    it.for([
      {
        name: 'cancelSubscription',
        run: (context: ReturnType<typeof useBillingContext>) =>
          context.cancelSubscription(),
      },
      {
        name: 'resubscribe',
        run: (context: ReturnType<typeof useBillingContext>) =>
          context.resubscribe(),
      },
    ])(
      'rejects $name for its caller to show if the workspace changed during the wait',
      async ({ run }) => {
        const current = ref<{ id: string; type?: 'team' }>({ id: 'ws-a' })
        const workspaceStore = useTeamWorkspaceStore()
        Object.assign(workspaceStore, {
          activeWorkspace: computed(() =>
            fromPartial<NonNullable<typeof workspaceStore.activeWorkspace>>(
              current.value,
            ),
          ),
        })
        const context = useBillingContext()
        vi.clearAllMocks()

        const outcome = run(context).then(
          () => 'resolved',
          (error: unknown) => error,
        )
        await nextTick()
        current.value = { id: 'ws-b', type: 'team' }

        expect(await outcome).toMatchObject({
          message: 'Your active workspace changed. Switch back and try again.',
        })
        expect(useErrorHandling().toastErrorHandler).not.toHaveBeenCalled()
      },
    )

    it('holds previewSubscribe until the workspace loads', async () => {
      const loaded = holdWorkspaceUnloaded('team')
      const context = useBillingContext()
      vi.clearAllMocks()

      const preview = context.previewSubscribe('creator-annual')
      await nextTick()
      expect(billingApi.previewSubscribe).not.toHaveBeenCalled()

      loaded.value = true
      await preview

      expect(billingApi.previewSubscribe).toHaveBeenCalledOnce()
    })

    it('holds reconcile, checkout-operation reads, plans and the routing wait until the workspace loads', async () => {
      const loaded = holdWorkspaceUnloaded('team')
      const context = useBillingContext()
      vi.clearAllMocks()

      const reconcile = context.reconcileSubscriptionSuccess()
      const operation = readCheckoutOperation()
      const plans = context.fetchPlans()
      const routing = context.whenRoutingKnown()
      await nextTick()
      expect(billingApi.getBillingStatus).not.toHaveBeenCalled()
      expect(mockFetchPlans).not.toHaveBeenCalled()

      loaded.value = true
      await Promise.all([reconcile, operation, plans])

      expect(billingApi.getBillingStatus).toHaveBeenCalled()
      expect(mockFetchPlans).toHaveBeenCalled()
      await expect(routing).resolves.toBe(true)
    })

    it('drops an unsent top-up refused while the workspace loads', async () => {
      const loaded = holdWorkspaceUnloaded('team')
      const context = useBillingContext()
      const scope = new AbortController()
      vi.clearAllMocks()
      const pending = context.topup(500, scope.signal)
      await nextTick()
      scope.abort()
      loaded.value = true
      await pending
      expect(billingApi.createTopup).not.toHaveBeenCalled()
    })

    it('holds a user-initiated action until the workspace loads', async () => {
      const loaded = holdWorkspaceUnloaded('team')
      const context = useBillingContext()
      vi.clearAllMocks()

      const pending = context.topup(500)
      await nextTick()
      expect(billingApi.createTopup).not.toHaveBeenCalled()

      loaded.value = true
      await pending

      expect(billingApi.createTopup).toHaveBeenCalledWith(
        500,
        expect.any(String),
      )
    })
  })

  describe('workspace subscription summary', () => {
    it('mirrors subscription for personal workspaces', async () => {
      mockIsPersonal.value = true

      const { initialize } = useBillingContext()
      await initialize()
      await nextTick()

      expect(
        useWorkspaceBillingStateStore().updateSummary,
      ).toHaveBeenCalledWith('personal-123', {
        isSubscribed: true,
        subscriptionPlan: null,
      })
    })

    it('never clobbers the list-derived store when a subscription is absent', async () => {
      mockIsPersonal.value = false

      const { initialize } = useBillingContext()
      await initialize()
      await nextTick()

      expect(
        useWorkspaceBillingStateStore().updateSummary,
      ).not.toHaveBeenCalledWith('team-456', {
        isSubscribed: false,
        subscriptionPlan: null,
      })
    })
  })

  describe('getMaxSeats', () => {
    it('uses plan seat limits for Cloud personal workspaces', () => {
      const { getMaxSeats } = useBillingContext()
      expect(getMaxSeats('standard')).toBe(1)
      expect(getMaxSeats('creator')).toBe(5)
      expect(getMaxSeats('pro')).toBe(20)
      expect(getMaxSeats('founder')).toBe(1)
    })

    it('falls back to hardcoded values when no API plans available', () => {
      mockIsPersonal.value = false

      const { getMaxSeats } = useBillingContext()
      expect(getMaxSeats('standard')).toBe(1)
      expect(getMaxSeats('creator')).toBe(5)
      expect(getMaxSeats('pro')).toBe(20)
      expect(getMaxSeats('founder')).toBe(1)
    })

    it('prefers API max_seats when plans are loaded', () => {
      mockIsPersonal.value = false
      mockPlans.value = [
        {
          slug: 'pro-monthly',
          tier: 'PRO',
          duration: 'MONTHLY',
          price_cents: 10000,
          credits_cents: 2110000,
          max_seats: 50,
          action: 'subscribe',
          availability: { available: true },
          seat_summary: {
            seat_count: 1,
            total_cost_cents: 10000,
            total_credits_cents: 2110000,
          },
        },
      ]

      const { getMaxSeats } = useBillingContext()
      expect(getMaxSeats('pro')).toBe(50)
      // Tiers without API plans still fall back to hardcoded values
      expect(getMaxSeats('creator')).toBe(5)
    })
  })

  describe('isLegacyTeamPlan', () => {
    it('is false for a personal workspace', () => {
      const { isLegacyTeamPlan } = useBillingContext()
      expect(isLegacyTeamPlan.value).toBe(false)
    })

    it('is true for an active team plan: team- slug and no credit stop', async () => {
      mockIsPersonal.value = false
      mockBillingStatus.value = {
        is_active: true,
        has_funds: true,
        subscription_tier: 'STANDARD',
        subscription_duration: 'ANNUAL',
        plan_slug: 'team-standard-annual',
      }

      const { initialize, isLegacyTeamPlan } = useBillingContext()
      await initialize()

      expect(isLegacyTeamPlan.value).toBe(true)
    })

    it('is true for any legacy team tier, not just standard', async () => {
      mockIsPersonal.value = false
      mockBillingStatus.value = {
        is_active: true,
        has_funds: true,
        subscription_tier: 'PRO',
        subscription_duration: 'ANNUAL',
        plan_slug: 'team-pro-annual',
      }

      const { initialize, isLegacyTeamPlan } = useBillingContext()
      await initialize()

      expect(isLegacyTeamPlan.value).toBe(true)
    })

    it('is false for a new credit-slider team subscriber', async () => {
      mockIsPersonal.value = false
      // Real BE shape: underscore slug, populated credit stop, tier 'TEAM'.
      mockBillingStatus.value = {
        is_active: true,
        has_funds: true,
        subscription_tier: 'TEAM',
        subscription_status: 'active',
        subscription_duration: 'ANNUAL',
        plan_slug: 'team_per_credit_annual',
        team_credit_stop: {
          id: 'team_700',
          credits_monthly: 147700,
          stop_usd: 700,
        },
      }

      const { initialize, isLegacyTeamPlan } = useBillingContext()
      await initialize()

      expect(isLegacyTeamPlan.value).toBe(false)
    })

    it('is false for a new team sub even before its credit stop is populated', async () => {
      mockIsPersonal.value = false
      // Provisioning lag: credit stop not yet attached. The underscore slug
      // (team_per_credit, not team-) must still exclude it from the legacy table.
      mockBillingStatus.value = {
        is_active: true,
        has_funds: true,
        subscription_status: 'active',
        subscription_duration: 'ANNUAL',
        plan_slug: 'team_per_credit_annual',
      }

      const { initialize, isLegacyTeamPlan } = useBillingContext()
      await initialize()

      expect(isLegacyTeamPlan.value).toBe(false)
    })

    it('is false for a team workspace on a personal-tier plan', async () => {
      mockIsPersonal.value = false
      mockBillingStatus.value = {
        is_active: true,
        has_funds: true,
        subscription_tier: 'STANDARD',
        subscription_duration: 'ANNUAL',
        plan_slug: 'standard-annual',
      }

      const { initialize, isLegacyTeamPlan } = useBillingContext()
      await initialize()

      expect(isLegacyTeamPlan.value).toBe(false)
    })

    it('stays true for a cancelled-but-still-active legacy team sub', async () => {
      mockIsPersonal.value = false
      mockBillingStatus.value = {
        is_active: true,
        has_funds: true,
        subscription_status: 'canceled',
        subscription_tier: 'STANDARD',
        subscription_duration: 'ANNUAL',
        plan_slug: 'team-standard-annual',
        cancel_at: '2099-01-01T00:00:00Z',
      }

      const { initialize, isLegacyTeamPlan } = useBillingContext()
      await initialize()

      expect(isLegacyTeamPlan.value).toBe(true)
    })

    it('is false for a FREE-tier team even on a team- prefixed slug', async () => {
      mockIsPersonal.value = false
      mockBillingStatus.value = {
        is_active: true,
        has_funds: true,
        subscription_tier: 'FREE',
        plan_slug: 'team-free',
      }

      const { initialize, isLegacyTeamPlan } = useBillingContext()
      await initialize()

      expect(isLegacyTeamPlan.value).toBe(false)
    })

    it('matches the legacy slug case-insensitively', async () => {
      mockIsPersonal.value = false
      mockBillingStatus.value = {
        is_active: true,
        has_funds: true,
        subscription_tier: 'STANDARD',
        subscription_duration: 'ANNUAL',
        plan_slug: 'Team-Standard-Annual',
      }

      const { initialize, isLegacyTeamPlan } = useBillingContext()
      await initialize()

      expect(isLegacyTeamPlan.value).toBe(true)
    })
  })

  describe('isTeamPlan', () => {
    it('is false for a personal workspace', () => {
      const { isTeamPlan } = useBillingContext()
      expect(isTeamPlan.value).toBe(false)
    })

    it('is true for a credit-slider team sub, which carries a credit stop', async () => {
      mockIsPersonal.value = false
      mockBillingStatus.value = {
        is_active: true,
        has_funds: true,
        subscription_tier: 'TEAM',
        plan_slug: 'team_per_credit_monthly',
        team_credit_stop: {
          id: 'team_700',
          credits_monthly: 700,
          stop_usd: 332,
        },
      }

      const { initialize, isTeamPlan } = useBillingContext()
      await initialize()

      expect(isTeamPlan.value).toBe(true)
    })

    it('is true for a per-credit Team plan in a personal workspace before its credit stop is populated', async () => {
      mockIsPersonal.value = true
      mockBillingStatus.value = {
        is_active: true,
        has_funds: true,
        subscription_status: 'active',
        subscription_duration: 'ANNUAL',
        plan_slug: 'team_per_credit_annual',
      }

      const { initialize, isTeamPlan } = useBillingContext()
      await initialize()

      expect(isTeamPlan.value).toBe(true)
    })

    it('is true for a legacy team sub, identified by slug rather than credit stop', async () => {
      mockIsPersonal.value = false
      mockBillingStatus.value = {
        is_active: true,
        has_funds: true,
        subscription_tier: 'STANDARD',
        plan_slug: 'team-standard-annual',
      }

      const { initialize, isTeamPlan } = useBillingContext()
      await initialize()

      expect(isTeamPlan.value).toBe(true)
    })

    // The banner states that need isTeamPlan most — paused and payment_failed —
    // are exactly the ones the backend reports with is_active=false, because the
    // spend gate folds billing_status into it. Coupling isTeamPlan to an active
    // subscription would blank the banner precisely when it is needed.
    it('stays true for a paused team plan, which the backend reports inactive', async () => {
      mockIsPersonal.value = false
      mockBillingStatus.value = {
        is_active: false,
        has_funds: true,
        billing_status: 'paused',
        plan_slug: 'team_per_credit_monthly',
        team_credit_stop: {
          id: 'team_700',
          credits_monthly: 700,
          stop_usd: 332,
        },
      }

      const { initialize, isTeamPlan } = useBillingContext()
      await initialize()

      expect(isTeamPlan.value).toBe(true)
    })

    it('stays true for a legacy team plan whose payment failed', async () => {
      mockIsPersonal.value = false
      mockBillingStatus.value = {
        is_active: false,
        has_funds: true,
        billing_status: 'payment_failed',
        subscription_tier: 'STANDARD',
        plan_slug: 'team-standard-annual',
      }

      const { initialize, isTeamPlan } = useBillingContext()
      await initialize()

      expect(isTeamPlan.value).toBe(true)
    })

    it('is false for a team workspace on a personal-tier plan', async () => {
      mockIsPersonal.value = false
      mockBillingStatus.value = {
        is_active: true,
        has_funds: true,
        subscription_tier: 'PRO',
        plan_slug: 'pro-monthly',
      }

      const { initialize, isTeamPlan } = useBillingContext()
      await initialize()

      expect(isTeamPlan.value).toBe(false)
    })
  })
})
