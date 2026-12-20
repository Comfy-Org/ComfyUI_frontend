import { reportError } from '@comfyorg/telemetry/reportError'
import { transientReadReporting } from '@/platform/billing/composables/transientReadReporting'

import { useWorkspaceBillingStateStore } from '@/platform/billing/stores/workspaceBillingStateStore'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { t } from '@/i18n'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { computed, onScopeDispose, ref, shallowRef, toValue, watch } from 'vue'
import { createSharedComposable, until, useDebounceFn } from '@vueuse/core'

import {
  KEY_TO_TIER,
  getTierFeatures,
} from '@/platform/billing/subscription/constants/tierPricing'
import type { TierKey } from '@/platform/billing/subscription/constants/tierPricing'
import { useFreeTierQuota } from '@/platform/billing/subscription/composables/useFreeTierQuota'
import { isCloud } from '@/platform/distribution/types'
import type {
  PreviewSubscribeOptions,
  SubscribeOptions,
} from '@comfyorg/billing-core'
import {
  onBillingRefresh,
  provideCheckoutOperationReader,
} from '@/platform/billing/billingRefresh'
import type { BillingRefreshScope } from '@/platform/billing/billingRefresh'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { api } from '@/scripts/api'

import type {
  BalanceInfo,
  BillingActions,
  BillingContext,
  BillingPortalOutcome,
  BillingStatusReadOptions,
  SubscriptionInfo,
} from './types'
import { useBillingRouting } from './useBillingRouting'
import type { WorkspaceBilling } from '@/platform/billing/composables/useWorkspaceBilling'
import { useWorkspaceBilling } from '@/platform/billing/composables/useWorkspaceBilling'

const LEGACY_TEAM_PLAN_SLUG_PREFIX = 'team-'
const PER_CREDIT_TEAM_PLAN_SLUG_PREFIX = 'team_per_credit_'

const ROUTING_WAIT_TIMEOUT_MS = 10_000

const BILLING_PUSH_DEBOUNCE_MS = 1_000
const BILLING_PUSH_MAX_WAIT_MS = 5_000

class BillingRoutingUnavailableError extends Error {}

class BillingWorkspaceChangedError extends Error {}

function isTeamPlanSlug(planSlug: string | null | undefined): boolean {
  const normalizedSlug = planSlug?.toLowerCase()
  return (
    normalizedSlug?.startsWith(LEGACY_TEAM_PLAN_SLUG_PREFIX) === true ||
    normalizedSlug?.startsWith(PER_CREDIT_TEAM_PLAN_SLUG_PREFIX) === true
  )
}

function useBillingContextInternal(): BillingContext {
  const store = useWorkspaceIdentity()
  const { type } = useBillingRouting()

  const workspaceBillingRef = shallowRef<WorkspaceBilling | null>(null)

  const getWorkspaceBilling = () => {
    if (!workspaceBillingRef.value) {
      workspaceBillingRef.value = useWorkspaceBilling()
    }
    return workspaceBillingRef.value
  }

  let freshStatusReadOwed = false
  const isInitialized = ref(false)
  const isLoading = ref(false)
  const error = ref<string | null>(null)

  const activeContext = computed(() => getWorkspaceBilling())

  const subscription = computed<SubscriptionInfo | null>(() =>
    toValue(activeContext.value.subscription),
  )

  const balance = computed<BalanceInfo | null>(() =>
    toValue(activeContext.value.balance),
  )

  const plans = computed(() => toValue(activeContext.value.plans))

  const balanceReadFailed = computed(() =>
    toValue(activeContext.value.balanceReadFailed),
  )

  const currentPlanSlug = computed(() =>
    toValue(activeContext.value.currentPlanSlug),
  )

  const teamCreditStops = computed(() =>
    toValue(activeContext.value.teamCreditStops),
  )

  const subscriptionPaymentRecovery = computed(() =>
    toValue(activeContext.value.subscriptionPaymentRecovery),
  )

  const statusPaymentRecovery = computed(() =>
    toValue(activeContext.value.statusPaymentRecovery),
  )

  const currentTeamCreditStop = computed(() =>
    toValue(activeContext.value.currentTeamCreditStop),
  )

  const maxSeats = computed(() => toValue(activeContext.value.maxSeats))
  const occupiedSeats = computed(() =>
    toValue(activeContext.value.occupiedSeats),
  )

  const canAccessSubscriptionFeatures = computed(() =>
    type.value === 'unknown'
      ? !isCloud
      : toValue(activeContext.value.canAccessSubscriptionFeatures),
  )

  const isFreeTier = computed(() => subscription.value?.tier === 'FREE')

  const freeTierQuota = useFreeTierQuota()
  const remoteConfigStore = useRemoteConfigStore()

  const canRunWorkflows = computed(
    () =>
      canAccessSubscriptionFeatures.value &&
      (!isFreeTier.value ||
        !isCloud ||
        !remoteConfigStore.isAuthenticatedConfigLoaded ||
        freeTierQuota.freeTierExecutionPermitted.value),
  )

  const showsSubscribeToRunPrompt = computed(
    () => isInitialized.value && !canRunWorkflows.value,
  )

  const isLegacyTeamPlan = computed(
    () =>
      type.value === 'workspace' &&
      canAccessSubscriptionFeatures.value &&
      !isFreeTier.value &&
      currentTeamCreditStop.value === null &&
      (currentPlanSlug.value
        ?.toLowerCase()
        .startsWith(LEGACY_TEAM_PLAN_SLUG_PREFIX) ??
        false),
  )

  const isTeamPlan = computed(
    () =>
      type.value === 'workspace' &&
      (currentTeamCreditStop.value !== null ||
        isTeamPlanSlug(currentPlanSlug.value)),
  )

  const billingStatus = computed(() =>
    toValue(activeContext.value.billingStatus),
  )
  const subscriptionStatus = computed(() =>
    toValue(activeContext.value.subscriptionStatus),
  )
  const subscriptionState = computed(() =>
    toValue(activeContext.value.subscriptionState),
  )
  const tier = computed(() => toValue(activeContext.value.tier))
  const renewalDate = computed(() => toValue(activeContext.value.renewalDate))
  const renewalInvoice = computed(() =>
    toValue(activeContext.value.renewalInvoice),
  )
  const periodCreditGrant = computed(() =>
    toValue(activeContext.value.periodCreditGrant),
  )
  const nextCreditRefillAt = computed(() =>
    toValue(activeContext.value.nextCreditRefillAt),
  )

  function getMaxSeats(tierKey: TierKey): number {
    if (type.value !== 'workspace') return 1

    const apiTier = KEY_TO_TIER[tierKey]
    const plan = plans.value.find(
      (p) => p.tier === apiTier && p.duration === 'MONTHLY',
    )
    return plan?.max_seats ?? getTierFeatures(tierKey).maxMembers
  }

  watch(
    subscription,
    (sub) => {
      if (!sub) return

      if (!store.activeWorkspaceId) return
      useWorkspaceBillingStateStore().updateSummary(store.activeWorkspaceId, {
        isSubscribed: sub.isActive && !sub.isCancelled,
        subscriptionPlan: sub.planSlug,
      })
    },
    { immediate: true },
  )

  function resetBillingState() {
    workspaceBillingRef.value = null
    isInitialized.value = false
    isLoading.value = false
    error.value = null
  }

  watch(
    [() => store.activeWorkspace?.id, () => type.value],
    async ([newWorkspaceId]) => {
      resetBillingState()
      if (!newWorkspaceId) return

      try {
        await initialize()
      } catch (err) {
        reportError(err, {
          surface: 'billing',
          errorType: 'error_initializing_billing_context',
          ...transientReadReporting(err),
        })
      }
      await runOwedFreshStatusRead()
    },
    { immediate: true },
  )

  async function runOwedFreshStatusRead(): Promise<void> {
    if (!freshStatusReadOwed || type.value === 'unknown') return
    freshStatusReadOwed = false
    try {
      await activeContext.value.fetchStatus({ fresh: true })
    } catch (err) {
      reportError(err, {
        surface: 'agent',
        errorType: 'error_refreshing_agent_billing_status',
        ...transientReadReporting(err),
      })
    }
  }

  async function waitForRouting(): Promise<boolean> {
    if (type.value !== 'unknown') return true
    const workspaceId = store.activeWorkspace?.id
    try {
      await until(type).not.toBe('unknown', {
        timeout: ROUTING_WAIT_TIMEOUT_MS,
        throwOnTimeout: true,
      })
    } catch {
      throw new BillingRoutingUnavailableError(
        t('auth.webSession.token.unavailable'),
      )
    }
    const currentId = store.activeWorkspace?.id
    return !workspaceId || currentId === workspaceId
  }

  async function waitForRoutingInSameWorkspace(): Promise<void> {
    if (await waitForRouting()) return
    throw new BillingWorkspaceChangedError(
      t('subscription.cancelDialog.workspaceChanged'),
    )
  }

  async function whenRoutingKnown(): Promise<boolean> {
    try {
      return await waitForRouting()
    } catch (err) {
      useErrorHandling().toastErrorHandler(err)
      return false
    }
  }

  let inFlightInit: {
    adapter: WorkspaceBilling
    promise: Promise<void>
  } | null = null

  async function initialize(): Promise<void> {
    if (isInitialized.value) return
    if (!(await whenRoutingKnown())) return

    const adapter = activeContext.value
    if (inFlightInit?.adapter === adapter) return inFlightInit.promise

    const promise = initializeAdapter(adapter)
    const entry = { adapter, promise }
    inFlightInit = entry
    try {
      await promise
    } finally {
      if (inFlightInit === entry) inFlightInit = null
    }
  }

  async function initializeAdapter(adapter: WorkspaceBilling): Promise<void> {
    isLoading.value = true
    error.value = null
    try {
      await adapter.initialize()
      if (activeContext.value !== adapter) return
      isInitialized.value = true
    } catch (err) {
      if (activeContext.value !== adapter) return
      error.value =
        err instanceof Error ? err.message : 'Failed to initialize billing'
      throw err
    } finally {
      if (activeContext.value === adapter) isLoading.value = false
    }
  }

  function deferFreshReadUntilRoutingKnown(
    options?: BillingStatusReadOptions,
  ): void {
    freshStatusReadOwed ||= options?.fresh === true
  }

  async function fetchStatus(
    options?: BillingStatusReadOptions,
  ): Promise<void> {
    if (type.value === 'unknown') {
      deferFreshReadUntilRoutingKnown(options)
      return
    }
    return activeContext.value.fetchStatus(options)
  }

  async function fetchStatusFresh(
    options?: BillingStatusReadOptions,
  ): Promise<boolean> {
    if (type.value === 'unknown') return false
    return (await activeContext.value.fetchStatusFresh?.(options)) ?? false
  }

  async function fetchBalance(
    options?: BillingStatusReadOptions,
  ): Promise<void> {
    if (type.value === 'unknown') return
    return activeContext.value.fetchBalance(options)
  }

  async function reconcileSubscriptionSuccess(): Promise<void> {
    if (!(await whenRoutingKnown())) return
    const account = activeContext.value
    await account.fetchStatus()
    await account.fetchBalance()
  }

  async function readCheckoutOperation(): Promise<boolean> {
    if (!(await whenRoutingKnown())) return false
    return activeContext.value.readAndAdoptPendingOperation()
  }

  function refreshFor(scope: BillingRefreshScope): Promise<unknown> {
    if (scope === 'subscription') return reconcileSubscriptionSuccess()
    return Promise.allSettled([fetchStatus(), fetchBalance()])
  }

  onScopeDispose(onBillingRefresh(refreshFor))

  onScopeDispose(provideCheckoutOperationReader(readCheckoutOperation))

  if (isCloud) {
    let disposed = false
    let pushReadOwedFor: string | undefined
    const readAfterPush = useDebounceFn(
      async () => {
        if (disposed) return
        if (!isInitialized.value || type.value === 'unknown') {
          pushReadOwedFor = store.activeWorkspace?.id
          return
        }
        const account = activeContext.value
        await Promise.all([
          reportPushedReadFailure(
            account.fetchStatus({ fresh: true }),
            'error_refreshing_billing_status_after_push',
          ),
          reportPushedReadFailure(
            account.fetchBalance({ fresh: true }),
            'error_refreshing_billing_balance_after_push',
          ),
        ])
      },
      BILLING_PUSH_DEBOUNCE_MS,
      { maxWait: BILLING_PUSH_MAX_WAIT_MS },
    )
    watch(isInitialized, (ready) => {
      if (!ready || pushReadOwedFor === undefined) return
      const owedFor = pushReadOwedFor
      pushReadOwedFor = undefined
      if (owedFor === store.activeWorkspace?.id) void readAfterPush()
    })
    const onBillingStatusPush = () => void readAfterPush()
    api.addEventListener('billing_status', onBillingStatusPush)
    onScopeDispose(() => {
      disposed = true
      readAfterPush.cancel()
      api.removeEventListener('billing_status', onBillingStatusPush)
    })
  }

  async function reportPushedReadFailure(
    read: Promise<void>,
    errorType: string,
  ): Promise<void> {
    try {
      await read
    } catch (err) {
      reportError(err, {
        surface: 'billing',
        errorType,
        ...transientReadReporting(err),
      })
    }
  }

  async function subscribe(planSlug: string, options?: SubscribeOptions) {
    if (!(await whenRoutingKnown())) return
    return activeContext.value.subscribe(planSlug, options)
  }

  async function previewSubscribe(
    planSlug: string,
    options?: PreviewSubscribeOptions,
  ) {
    if (!(await whenRoutingKnown())) return null
    return activeContext.value.previewSubscribe(planSlug, options)
  }

  async function manageSubscription(): Promise<BillingPortalOutcome> {
    if (!(await whenRoutingKnown())) {
      return { ok: false, reason: 'routing_unavailable' }
    }
    return activeContext.value.manageSubscription()
  }

  async function cancelSubscription(isScopeCurrent?: () => boolean) {
    await waitForRoutingInSameWorkspace()
    await activeContext.value.cancelSubscription(isScopeCurrent)
  }

  async function resubscribe(
    options?: Parameters<BillingActions['resubscribe']>[0],
  ) {
    await waitForRoutingInSameWorkspace()
    return activeContext.value.resubscribe(options)
  }

  async function topup(amountCents: number) {
    if (
      !Number.isInteger(amountCents) ||
      amountCents <= 0 ||
      amountCents % 100 !== 0
    ) {
      throw new Error(
        'Top-up amount must be a positive whole-dollar cent value',
      )
    }
    if (!(await whenRoutingKnown())) return
    return activeContext.value.topup(amountCents)
  }

  async function fetchPlans() {
    if (type.value === 'unknown') return
    return activeContext.value.fetchPlans()
  }

  return {
    type,
    isInitialized,
    subscription,
    balance,
    plans,
    currentPlanSlug,
    teamCreditStops,
    subscriptionPaymentRecovery,
    statusPaymentRecovery,
    currentTeamCreditStop,
    maxSeats,
    occupiedSeats,
    isLoading,
    error,
    balanceReadFailed,
    showsSubscribeToRunPrompt,
    canAccessSubscriptionFeatures,
    canRunWorkflows,
    isFreeTier,
    isLegacyTeamPlan,
    isTeamPlan,
    billingStatus,
    subscriptionStatus,
    subscriptionState,
    tier,
    renewalDate,
    renewalInvoice,
    periodCreditGrant,
    nextCreditRefillAt,
    getMaxSeats,

    initialize,
    fetchStatus,
    fetchStatusFresh,
    fetchBalance,
    reconcileSubscriptionSuccess,
    subscribe,
    previewSubscribe,
    manageSubscription,
    cancelSubscription,
    resubscribe,
    topup,
    fetchPlans,
    whenRoutingKnown,
  }
}

export const useBillingContext = createSharedComposable(
  useBillingContextInternal,
)
