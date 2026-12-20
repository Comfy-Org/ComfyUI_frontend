import {
  computed,
  getCurrentScope,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue'

import type {
  BillingClient,
  BillingTelemetryFailure,
  PreviewSubscribeInput,
} from '@comfyorg/account-core/billing'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { t } from '@/i18n'
import { useBillingPlans } from '@/platform/billing/subscription/composables/useBillingPlans'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { categorizeBillingApiError } from '@/platform/billing/utils/billingFailureCategory'
import { createBillingPortalReporter } from '@/platform/billing/utils/billingPortalTelemetry'
import type {
  BillingBalanceResponse,
  BillingStatusResponse,
  CreateTopupResponse,
  PreviewSubscribeOptions,
  PreviewSubscribeResponse,
  SubscribeOptions,
} from '@comfyorg/billing-core'
import { billingApi } from '@/platform/billing/api/billingApi'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { reserveBillingTab } from '@/platform/billing/billingTab'
import { openHostedBillingTabOutcome } from '@/platform/billing/openHostedBillingTab'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { useBillingSdkStore } from '@/platform/billing/sdk/billingSdkStore'
import type {
  SettledSubscribeResponse,
  SubscriptionRailOutcome,
} from '@/platform/billing/sdk/subscriptionOperationView'
import { SettledOperationError } from '@/platform/billing/sdk/subscriptionOperationView'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { readOnRail } from '@/platform/billing/composables/readOnRail'
import type { BillingReadRail } from '@/platform/billing/composables/useBillingReadRail'
import { useBillingReadRail } from '@/platform/billing/composables/useBillingReadRail'
import { useSubscriptionRail } from '@/platform/billing/composables/useSubscriptionRail'
import { useBillingOperationStore } from '@/platform/billing/stores/billingOperationStore'
import { subscribeInputFrom } from '@/platform/billing/subscribeInput'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

import type {
  BalanceInfo,
  BillingActions,
  BillingPortalOutcome,
  BillingState,
  BillingStatusReadOptions,
  SubscriptionInfo,
} from '@/platform/billing/composables/types'

export class CancellationScopeChangedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CancellationScopeChangedError'
  }
}

function assertCancellationScopeCurrent(isScopeCurrent: () => boolean): void {
  if (isScopeCurrent()) return
  throw new CancellationScopeChangedError(
    t('subscription.cancelDialog.workspaceChanged'),
  )
}

function describeWithoutCallingToString(value: unknown): string {
  return JSON.stringify(value)
}

function resumeModeFor(
  type: BillingStatusResponse['pending_billing_op_type'],
): 'subscription' | 'topup' {
  switch (type) {
    case 'topup':
      return 'topup'
    case 'subscription':
      return 'subscription'
    case undefined:
      return 'subscription'
    default: {
      const unexpected: never = type
      reportError(
        new Error(
          `Unknown pending billing op type: ${describeWithoutCallingToString(unexpected)}`,
        ),
        {
          surface: 'workspace',
          errorType: 'billing_unknown_resume_mode',
        },
      )
      return 'subscription'
    }
  }
}

function isBalanceRefused(err: unknown): boolean {
  return (
    err instanceof WorkspaceApiError &&
    err.status === 403 &&
    (err.code === 'FORBIDDEN' || err.code === 'ACCESS_DENIED')
  )
}

function isAlreadyInRequestedState(err: unknown, code: string): boolean {
  return (
    err instanceof WorkspaceApiError &&
    err.code === code &&
    err.status !== undefined &&
    err.status >= 400 &&
    err.status < 500
  )
}

async function resyncQuietly(refresh: () => Promise<unknown>): Promise<void> {
  try {
    await refresh()
  } catch {}
}

const DECLINED = Symbol('subscription rail declined')

function previewSubscribeInputFrom(
  planSlug: string,
  options: PreviewSubscribeOptions = {},
): PreviewSubscribeInput {
  return {
    planSlug,
    ...(options.promotionCode === undefined
      ? {}
      : { promotionCode: options.promotionCode }),
    ...(options.teamCreditStopId === undefined
      ? {}
      : { teamCreditStopId: options.teamCreditStopId }),
  }
}

interface SeatCapacity {
  maxSeats: number
  occupiedSeats: number
}

function seatCapacityFrom(status: BillingStatusResponse): SeatCapacity | null {
  if (
    typeof status.max_seats === 'number' &&
    Number.isInteger(status.max_seats) &&
    status.max_seats >= 0 &&
    typeof status.occupied_seats === 'number' &&
    Number.isInteger(status.occupied_seats) &&
    status.occupied_seats >= 0
  ) {
    return {
      maxSeats: status.max_seats,
      occupiedSeats: status.occupied_seats,
    }
  }
  return null
}

export type WorkspaceBilling = BillingState &
  BillingActions & {
    readAndAdoptPendingOperation: () => Promise<boolean>
  }

export function useWorkspaceBilling(): WorkspaceBilling {
  const billingPlans = useBillingPlans()
  const billingOperationStore = useBillingOperationStore()
  const workspaceStore = useWorkspaceIdentity()
  const telemetry = useTelemetry()
  const { flags } = useFeatureFlags()

  const isInitialized = ref(false)
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  const lastBalanceReadFailed = ref(false)

  const statusData = shallowRef<BillingStatusResponse | null>(null)
  const statusReadAuthoritative = ref(true)
  let adoption: Promise<boolean> = Promise.resolve(false)
  const seatCapacity = shallowRef<SeatCapacity | null>(null)
  const balanceData = shallowRef<BillingBalanceResponse | null>(null)
  const latestBillingReadIds = { status: 0, balance: 0 }

  const canAccessSubscriptionFeatures = computed(
    () => statusData.value?.is_active ?? false,
  )
  const isFreeTier = computed(
    () => statusData.value?.subscription_tier === 'FREE',
  )

  const subscription = computed<SubscriptionInfo | null>(() => {
    const status = statusData.value
    if (!status) return null

    return {
      isActive: status.is_active,
      tier: status.subscription_tier ?? null,
      duration: status.subscription_duration ?? null,
      planSlug: status.plan_slug ?? null,
      scheduledChange: status.scheduled_change ?? null,
      renewalDate: status.renewal_date ?? null,
      endDate: status.cancel_at ?? null,
      endedAt: status.ended_at,
      isCancelled: status.subscription_status === 'canceled',
      hasFunds: status.has_funds,
      agentHasFunds:
        status.scoped_effective_has_funds?.agent ?? status.has_funds,
      agentScopedHasFunds: status.scoped_has_funds?.agent,
      agentScopedHasFundsAuthoritative:
        statusReadAuthoritative.value && status.billing_rail !== undefined,
    }
  })

  const balance = computed<BalanceInfo | null>(() => {
    const data = balanceData.value
    if (!data) return null

    return {
      amountMicros: data.amount_micros,
      currency: data.currency,
      effectiveBalanceMicros:
        data.effective_balance_micros ?? data.amount_micros,
      effectiveBalanceAuthoritative: data.effective_balance_authoritative,
      pendingChargesCents:
        data.pending_charges_cents ?? data.pending_charges_micros,
      prepaidBalanceMicros: data.prepaid_balance_micros ?? 0,
      cloudCreditBalanceMicros: data.cloud_credit_balance_micros ?? 0,
      cloudCreditDisplayBalanceCents: data.cloud_credit_display_balance_cents,
      suggestedTopupAmountCents: data.suggested_topup_amount_cents,
      minTopupCents: data.min_topup_cents,
      minTopupCredits: data.min_topup_credits,
      maxTopupCents: data.max_topup_cents,
      maxTopupCredits: data.max_topup_credits,
      lowBalance: data.low_balance,
      agentScopedBalanceCents: data.scoped_balance_cents?.agent,
    }
  })

  const billingStatus = computed(() => statusData.value?.billing_status ?? null)
  const subscriptionStatus = computed(
    () => statusData.value?.subscription_status ?? null,
  )
  const subscriptionState = computed(
    () => statusData.value?.subscription_state ?? null,
  )
  const tier = computed(() => statusData.value?.subscription_tier ?? null)
  const renewalDate = computed(() => statusData.value?.renewal_date ?? null)
  const renewalInvoice = computed(
    () => statusData.value?.renewal_invoice ?? null,
  )
  const periodCreditGrant = computed(
    () => statusData.value?.period_credit_grant ?? null,
  )
  const nextCreditRefillAt = computed(
    () => statusData.value?.next_credit_refill_at ?? null,
  )

  const plans = computed(() => billingPlans.plans.value)
  const currentPlanSlug = computed(
    () => statusData.value?.plan_slug ?? billingPlans.currentPlanSlug.value,
  )
  const teamCreditStops = computed(() => billingPlans.teamCreditStops.value)
  const subscriptionPaymentRecovery = computed(
    () => billingPlans.subscriptionPaymentRecovery.value,
  )
  const statusPaymentRecovery = computed(
    () => statusData.value?.subscription_payment_recovery ?? null,
  )
  const currentTeamCreditStop = computed(
    () => statusData.value?.team_credit_stop ?? null,
  )
  const maxSeats = computed(() => seatCapacity.value?.maxSeats ?? null)
  const occupiedSeats = computed(
    () => seatCapacity.value?.occupiedSeats ?? null,
  )

  watch(
    () => workspaceStore.activeWorkspace?.id,
    () => {
      seatCapacity.value = null
    },
  )

  watch(
    () => {
      const capabilities = useBillingCapabilities()
      if (!capabilities.hasResolvedCapabilities.value) return false
      return !capabilities.canViewWorkspaceUsage.value
    },
    (hidden) => {
      if (!hidden) return
      latestBillingReadIds.balance++
      balanceData.value = null
      lastBalanceReadFailed.value = false
      isLoading.value = false
    },
  )

  async function initialize(): Promise<void> {
    if (isInitialized.value) return

    isLoading.value = true
    error.value = null
    try {
      await Promise.all([fetchStatus(), fetchBalance(), fetchPlans()])
      const freeTierCreditsMayBeGrantingLazily =
        isFreeTier.value && balance.value?.amountMicros === 0
      if (freeTierCreditsMayBeGrantingLazily) await fetchBalance()
      isInitialized.value = true
    } catch (err) {
      error.value =
        err instanceof Error ? err.message : 'Failed to initialize billing'
      throw err
    } finally {
      isLoading.value = false
    }
  }

  async function resumePendingOperation(
    status: BillingStatusResponse,
  ): Promise<boolean> {
    if (!status.pending_billing_op_id) return false
    if (billingOperationStore.getOperation(status.pending_billing_op_id)) {
      return true
    }
    if (flags.billingSdkRailEnabled) {
      return useBillingSdkStore()
        .recover()
        .catch(() => false)
    }
    void billingOperationStore.startOperation(
      status.pending_billing_op_id,
      resumeModeFor(status.pending_billing_op_type),
      { resumed: true },
      status.action_url,
    )
    return true
  }

  function isStaleBillingRead(
    billingResource: keyof typeof latestBillingReadIds,
    requestId: number,
    workspaceId: string | undefined,
  ): boolean {
    return (
      requestId !== latestBillingReadIds[billingResource] ||
      workspaceId !== workspaceStore.activeWorkspace?.id
    )
  }

  async function readAndAdoptPendingOperation(): Promise<boolean> {
    await fetchStatus()
    return adoption
  }

  function adoptStatus(status: BillingStatusResponse): void {
    seatCapacity.value = seatCapacityFrom(status)
    statusData.value = status
    statusReadAuthoritative.value = true
    adoption = resumePendingOperation(status)
  }

  async function fetchStatusFresh(
    options?: BillingStatusReadOptions,
  ): Promise<boolean> {
    adoption = Promise.resolve(false)
    const requestId = ++latestBillingReadIds.status
    const workspaceId = workspaceStore.activeWorkspace?.id
    const rail: BillingReadRail | null = useBillingReadRail()
    isLoading.value = true
    error.value = null
    try {
      const status = rail
        ? await readOnRail(() => rail.readStatus(options), 'getBillingStatus')
        : await billingApi.getBillingStatus()
      if (
        status === undefined ||
        isStaleBillingRead('status', requestId, workspaceId)
      )
        return false

      adoptStatus(status)
      return true
    } catch (err) {
      if (requestId === latestBillingReadIds.status) {
        statusReadAuthoritative.value = false
        error.value =
          err instanceof Error ? err.message : 'Failed to fetch billing status'
      }
      throw err
    } finally {
      if (requestId === latestBillingReadIds.status) isLoading.value = false
    }
  }

  async function fetchStatus(
    options?: BillingStatusReadOptions,
  ): Promise<void> {
    await fetchStatusFresh(options)
  }

  async function fetchBalance(
    options?: BillingStatusReadOptions,
  ): Promise<void> {
    const requestId = ++latestBillingReadIds.balance
    const workspaceId = workspaceStore.activeWorkspace?.id
    const capabilities = useBillingCapabilities()
    if (!capabilities.hasResolvedCapabilities.value) {
      isLoading.value = true
      await capabilities.initialize()
      if (isStaleBillingRead('balance', requestId, workspaceId)) return
    }
    if (capabilities.hasResolvedCapabilities.value) {
      if (!capabilities.canViewWorkspaceUsage.value) {
        balanceData.value = null
        lastBalanceReadFailed.value = false
        isLoading.value = false
        return
      }
    }
    const rail: BillingReadRail | null = useBillingReadRail()
    isLoading.value = true
    error.value = null
    try {
      const balance = rail
        ? await readOnRail(() => rail.readBalance(options), 'getBillingBalance')
        : await billingApi.getBillingBalance()
      if (
        balance !== undefined &&
        !isStaleBillingRead('balance', requestId, workspaceId)
      ) {
        balanceData.value = balance
        lastBalanceReadFailed.value = false
      }
    } catch (err) {
      if (isStaleBillingRead('balance', requestId, workspaceId)) return
      if (isBalanceRefused(err)) {
        await capabilities.refresh()
        if (isStaleBillingRead('balance', requestId, workspaceId)) return
        const refreshed = useBillingCapabilities()
        if (refreshed.hasResolvedCapabilities.value) {
          if (!refreshed.canViewWorkspaceUsage.value) {
            balanceData.value = null
            lastBalanceReadFailed.value = false
            return
          }
        }
      }
      lastBalanceReadFailed.value = true
      error.value =
        err instanceof Error ? err.message : 'Failed to fetch balance'
      throw err
    } finally {
      if (requestId === latestBillingReadIds.balance) isLoading.value = false
    }
  }

  async function retryBillingRead(
    fetchBillingResource: () => Promise<void>,
    billingResource: keyof typeof latestBillingReadIds,
  ): Promise<{ failed: boolean; requestId: number }> {
    const firstAttempt = fetchBillingResource()
    const firstRequestId = latestBillingReadIds[billingResource]
    try {
      await firstAttempt
      return { failed: false, requestId: firstRequestId }
    } catch {
      if (firstRequestId !== latestBillingReadIds[billingResource]) {
        return { failed: false, requestId: firstRequestId }
      }
    }

    const retry = fetchBillingResource()
    const retryRequestId = latestBillingReadIds[billingResource]
    try {
      await retry
      return { failed: false, requestId: retryRequestId }
    } catch {
      return {
        failed: retryRequestId === latestBillingReadIds[billingResource],
        requestId: retryRequestId,
      }
    }
  }

  async function reconcileBillingStateAfterSubscribe(): Promise<void> {
    const [statusResult, balanceResult] = await Promise.all([
      retryBillingRead(fetchStatus, 'status'),
      retryBillingRead(fetchBalance, 'balance'),
    ])
    const statusFailed =
      statusResult.failed &&
      statusResult.requestId === latestBillingReadIds.status
    const balanceFailed =
      balanceResult.failed &&
      balanceResult.requestId === latestBillingReadIds.balance

    if (statusFailed || balanceFailed) {
      error.value = 'Subscription succeeded, but billing state refresh failed'
    }
  }

  async function subscribe(
    planSlug: string,
    options?: SubscribeOptions,
  ): Promise<SettledSubscribeResponse> {
    const rail = useSubscriptionRail()
    const attemptStartedAt = options?.attemptStartedAt
    if (rail?.subscriptionRouteAvailable) {
      const response = await onSubscriptionRail(() =>
        rail.subscribe(subscribeInputFrom(planSlug, options), {
          callerStarted: attemptStartedAt !== undefined,
        }),
      )
      if (response !== DECLINED) return response
      if (attemptStartedAt !== undefined) {
        telemetry?.trackBillingEvent({
          operation: 'operation',
          stage: 'failed',
          outcome: 'failure',
          operation_type: 'subscription',
          billing_client: 'sdk',
          failure_category: 'api_rejected',
          duration_ms: Date.now() - attemptStartedAt,
        })
        telemetry?.trackBillingEvent({
          operation: 'operation',
          stage: 'started',
          outcome: 'pending',
          operation_type: 'subscription',
          billing_client: 'legacy',
        })
      }
    }

    isLoading.value = true
    error.value = null
    try {
      const response = await billingApi.subscribe(planSlug, options)
      isLoading.value = false
      void reconcileBillingStateAfterSubscribe()
      return response
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to subscribe'
      isLoading.value = false
      throw err
    }
  }

  async function previewSubscribe(
    planSlug: string,
    options?: PreviewSubscribeOptions,
  ): Promise<PreviewSubscribeResponse | null> {
    const rail = useSubscriptionRail()
    if (rail) {
      const quote = await onSubscriptionRail(() =>
        rail.previewSubscribe(previewSubscribeInputFrom(planSlug, options)),
      )
      if (quote !== DECLINED) return quote
    }

    isLoading.value = true
    error.value = null
    try {
      return await billingApi.previewSubscribe(planSlug, options)
    } catch (err) {
      error.value =
        err instanceof Error ? err.message : 'Failed to preview subscription'
      throw err
    } finally {
      isLoading.value = false
    }
  }

  let stopPortalReturnRefresh: (() => void) | null = null
  function refreshOnPortalReturn() {
    stopPortalReturnRefresh?.()
    stopPortalReturnRefresh = registerRefreshOnReturn(() =>
      Promise.allSettled([
        fetchStatus(),
        fetchBalance(),
        useBillingCapabilities().refresh(),
      ]),
    )
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      stopPortalReturnRefresh?.()
    })
  }

  async function onSubscriptionRail<T>(
    run: () => Promise<SubscriptionRailOutcome<T>>,
  ): Promise<T | typeof DECLINED> {
    isLoading.value = true
    error.value = null
    try {
      const outcome = await run()
      if (outcome.status === 'unavailable') return DECLINED
      if (outcome.status === 'error') {
        error.value = outcome.error.message
        throw outcome.error
      }
      return outcome.value
    } finally {
      isLoading.value = false
    }
  }

  function reportBillingTabBlocked(): void {
    useToast().warning(t('g.warning'), {
      description: t('subscription.billingTabBlocked'),
    })
  }

  function reportBillingPortalUnavailable(): void {
    useToast().error(t('g.error'), {
      description: t('subscription.billingPortalUnavailable'),
    })
  }

  async function requestPortalUrl(): Promise<{
    url: string | undefined
    billingClient: BillingClient
  }> {
    const rail = useSubscriptionRail()
    if (rail) {
      const url = await onSubscriptionRail(() =>
        rail.openPaymentPortal(window.location.href),
      )
      if (url !== DECLINED) return { url, billingClient: 'sdk' }
    }

    isLoading.value = true
    error.value = null
    try {
      const returnUrl = window.location.href
      const response = await billingApi.getPaymentPortalUrl(returnUrl)
      return { url: response.url || undefined, billingClient: 'legacy' }
    } catch (err) {
      error.value =
        err instanceof Error ? err.message : 'Failed to open billing portal'
      throw err
    } finally {
      isLoading.value = false
    }
  }

  async function manageSubscription(): Promise<BillingPortalOutcome> {
    error.value = null
    const hosted = openHostedBillingTabOutcome('payment-methods')
    if (hosted === 'opened') return { ok: true }
    if (hosted === 'blocked') {
      reportBillingTabBlocked()
      return { ok: false, reason: 'blocked' }
    }

    const portal = createBillingPortalReporter(telemetry, 'manage_subscription')
    const portalTab = reserveBillingTab()
    if (!portalTab) {
      portal.blocked()
      reportBillingTabBlocked()
      return { ok: false, reason: 'blocked' }
    }
    try {
      const { url, billingClient } = await requestPortalUrl()
      if (!url) {
        portal.failed(undefined, billingClient)
        portalTab.close()
        reportBillingPortalUnavailable()
        return { ok: false, reason: 'missing_url' }
      }
      portalTab.navigate(url)
      portal.opened(billingClient)
      refreshOnPortalReturn()
      return { ok: true }
    } catch (err) {
      portalTab.close()
      portal.failed(err)
      throw err
    }
  }

  async function cancelSubscription(
    isScopeCurrent: () => boolean = () => true,
  ): Promise<void> {
    assertCancellationScopeCurrent(isScopeCurrent)
    const attemptStartedAt = Date.now()
    const rail = useSubscriptionRail()
    const trackCancelStarted = (billingClient: BillingClient) =>
      telemetry?.trackBillingEvent({
        operation: 'operation',
        stage: 'started',
        outcome: 'pending',
        operation_type: 'cancel',
        billing_client: billingClient,
      })
    const trackCancelSucceeded = (billingClient: BillingClient) =>
      telemetry?.trackBillingEvent({
        operation: 'operation',
        stage: 'succeeded',
        outcome: 'success',
        operation_type: 'cancel',
        billing_client: billingClient,
        duration_ms: Date.now() - attemptStartedAt,
      })
    const trackCancelFailed = (
      failureCategory: BillingTelemetryFailure['failure_category'],
      billingClient: BillingClient,
    ) =>
      telemetry?.trackBillingEvent({
        operation: 'operation',
        stage: 'failed',
        outcome: 'failure',
        operation_type: 'cancel',
        billing_client: billingClient,
        failure_category: failureCategory,
        duration_ms: Date.now() - attemptStartedAt,
      })

    if (rail?.subscriptionRouteAvailable) {
      trackCancelStarted('sdk')
      const settled = await onSubscriptionRail(() =>
        rail.cancelSubscription(),
      ).catch((err: unknown) => {
        if (!(err instanceof SettledOperationError)) {
          trackCancelFailed(categorizeBillingApiError(err), 'sdk')
        }
        throw err
      })
      if (settled !== DECLINED) {
        if (!settled.operationObserved) trackCancelSucceeded('sdk')
        return
      }
      trackCancelFailed('api_rejected', 'sdk')
    }

    assertCancellationScopeCurrent(isScopeCurrent)
    trackCancelStarted('legacy')

    isLoading.value = true
    error.value = null
    let billingOpId: string | undefined
    try {
      const response = await billingApi.cancelSubscription()
      billingOpId = response.billing_op_id
      const operation = await billingOperationStore.startOperation(
        billingOpId,
        'cancel',
        { attemptStartedAt },
      )

      if (operation.status !== 'succeeded') {
        throw new Error(
          operation.errorMessage ?? 'Failed to cancel subscription',
        )
      }
    } catch (err) {
      if (isAlreadyInRequestedState(err, 'ALREADY_CANCELED')) {
        await resyncQuietly(fetchStatus)
        error.value = null
        trackCancelSucceeded('legacy')
        return
      }
      if (billingOpId === undefined) {
        trackCancelFailed(categorizeBillingApiError(err), 'legacy')
      }
      error.value =
        err instanceof Error ? err.message : 'Failed to cancel subscription'
      throw err
    } finally {
      isLoading.value = false
    }
  }

  async function resubscribe(_options?: {
    source?: 'pricing_dialog' | 'settings_billing_panel'
  }): Promise<void> {
    const rail = useSubscriptionRail()
    if (
      rail &&
      (await onSubscriptionRail(() => rail.resubscribe())) !== DECLINED
    ) {
      return
    }

    isLoading.value = true
    error.value = null
    try {
      const response = await billingApi.resubscribe()
      await Promise.allSettled([fetchStatus(), fetchBalance()])
      if (response.status === 'pending') {
        const operation = await billingOperationStore.startOperation(
          response.billing_op_id,
          'subscription',
        )
        if (operation.status !== 'succeeded') {
          throw new Error(operation.errorMessage ?? 'Failed to resubscribe')
        }
        await Promise.allSettled([fetchStatus(), fetchBalance()])
      }
    } catch (err) {
      if (isAlreadyInRequestedState(err, 'NOT_SCHEDULED_FOR_CANCELLATION')) {
        await resyncQuietly(() =>
          Promise.allSettled([fetchStatus(), fetchBalance()]),
        )
        error.value = null
        return
      }
      error.value = err instanceof Error ? err.message : 'Failed to resubscribe'
      throw err
    } finally {
      isLoading.value = false
    }
  }

  async function topup(
    amountCents: number,
  ): Promise<CreateTopupResponse | undefined> {
    isLoading.value = true
    error.value = null
    try {
      return await billingApi.createTopup(amountCents, crypto.randomUUID())
    } catch (err) {
      error.value =
        err instanceof Error ? err.message : 'Failed to top up credits'
      throw err
    } finally {
      isLoading.value = false
    }
  }

  async function fetchPlans(): Promise<void> {
    isLoading.value = true
    error.value = null
    try {
      await billingPlans.fetchPlans()
      if (billingPlans.error.value) {
        error.value = billingPlans.error.value
      }
    } finally {
      isLoading.value = false
    }
  }

  return {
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
    balanceReadFailed: computed(() => lastBalanceReadFailed.value),
    canAccessSubscriptionFeatures,
    isFreeTier,
    billingStatus,
    subscriptionStatus,
    subscriptionState,
    tier,
    renewalDate,
    renewalInvoice,
    periodCreditGrant,
    nextCreditRefillAt,
    readAndAdoptPendingOperation,

    initialize,
    fetchStatus,
    fetchStatusFresh,
    fetchBalance,
    subscribe,
    previewSubscribe,
    manageSubscription,
    cancelSubscription,
    resubscribe,
    topup,
    fetchPlans,
  }
}
