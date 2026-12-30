import type {
  BillingClient,
  BillingTelemetryFailure,
  PreviewSubscribeInput,
} from '@comfyorg/account-core/billing'
import type {
  BillingBalanceResponse,
  BillingStatusResponse,
  CreateTopupResponse,
  PreviewSubscribeOptions,
  PreviewSubscribeResponse,
  SubscribeOptions,
} from '@comfyorg/billing-core'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import {
  computed,
  getCurrentScope,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { t } from '@/i18n'
import { billingApi } from '@/platform/billing/api/billingApi'
import { reserveBillingTab } from '@/platform/billing/billingTab'
import { readOnRail } from '@/platform/billing/composables/readOnRail'
import type {
  BalanceInfo,
  BillingActions,
  BillingPortalOutcome,
  BillingState,
  BillingStatusReadOptions,
  SubscriptionInfo,
} from '@/platform/billing/composables/types'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import type { BillingReadRail } from '@/platform/billing/composables/useBillingReadRail'
import { useBillingReadRail } from '@/platform/billing/composables/useBillingReadRail'
import { useSubscriptionRail } from '@/platform/billing/composables/useSubscriptionRail'
import { openHostedBillingTabOutcome } from '@/platform/billing/openHostedBillingTab'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { useBillingSdkStore } from '@/platform/billing/sdk/billingSdkStore'
import type {
  SettledSubscribeResponse,
  SubscriptionRailOutcome,
} from '@/platform/billing/sdk/subscriptionOperationView'
import { SettledOperationError } from '@/platform/billing/sdk/subscriptionOperationView'
import { useBillingOperationStore } from '@/platform/billing/stores/billingOperationStore'
import { subscribeInputFrom } from '@/platform/billing/subscribeInput'
import { useBillingPlans } from '@/platform/billing/subscription/composables/useBillingPlans'
import { categorizeBillingApiError } from '@/platform/billing/utils/billingFailureCategory'
import { createBillingPortalReporter } from '@/platform/billing/utils/billingPortalTelemetry'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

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

/**
 * Which client path resumes a recovered operation. Exhaustive on purpose: the
 * two-way check this replaces sent anything that was not `topup` down the
 * subscription path, which covers the customer's real plan with a "setting up
 * your subscription" spinner until the operation settles.
 */
function resumeModeFor(
  type: BillingStatusResponse['pending_billing_op_type'],
): 'subscription' | 'topup' {
  switch (type) {
    case 'topup':
      return 'topup'
    case 'subscription':
      return 'subscription'
    // A server predating the field only ever had subscriptions to hand back.
    case undefined:
      return 'subscription'
    default: {
      const unexpected: never = type
      // JSON.stringify, not String: the latter throws on a value with no
      // callable toString/valueOf, and throwing out of the branch that exists
      // to absorb a bad value would abort recovery entirely. The value came
      // from a parsed response, so it cannot be circular.
      reportError(
        new Error(
          `Unknown pending billing op type: ${JSON.stringify(unexpected)}`,
        ),
        {
          surface: 'workspace',
          errorType: 'billing_unknown_resume_mode',
        },
      )
      // Reachable only against a newer server. Dropping recovery strands a
      // customer who cannot reach the payment page; a wrong panel clears on
      // reload, so recovery wins.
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

/**
 * Whether a rejection means the subscription already holds the state the caller
 * asked for. The request did nothing, but the user's intent is satisfied, so
 * surfacing it as a failure would report a problem that does not exist — most
 * visibly when a request succeeds and its response is lost, and the retry is
 * then refused.
 *
 * The 4xx check keeps a server fault that happens to echo one of these codes
 * from being swallowed as success.
 */
function isAlreadyInRequestedState(err: unknown, code: string): boolean {
  return (
    err instanceof WorkspaceApiError &&
    err.code === code &&
    err.status !== undefined &&
    err.status >= 400 &&
    err.status < 500
  )
}

/**
 * Refreshes local state after a no-op, without letting the refresh overturn the
 * outcome. The desired state already holds on the server, so a failed read must
 * not turn it back into a reported failure — which is exactly what would happen
 * on the flaky network that caused the no-op in the first place.
 */
async function resyncQuietly(refresh: () => Promise<unknown>): Promise<void> {
  try {
    await refresh()
  } catch {
    // Intentionally ignored: the next read corrects the view.
  }
}

/** The SDK rail refusing an action, distinct from any value it could return. */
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

/**
 * Adapter for workspace-scoped billing via /billing/* endpoints.
 * Used for team workspaces.
 * @internal - Use useBillingContext() instead of importing directly.
 */
export type WorkspaceBilling = BillingState &
  BillingActions & {
    /**
     * Reads status and resolves true once the operation it reports pending
     * has been adopted, so its own polling shows progress and outcome.
     */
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
  // Prevent older status and balance responses from overwriting newer state.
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
      spendableBalance: data.spendable_balance,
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
      // Re-fetch balance if free tier credits were just lazily granted
      if (isFreeTier.value && balance.value?.amountMicros === 0) {
        await fetchBalance()
      }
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
      // The SDK waited for the operation, so the refresh the legacy path fires
      // and forgets has already run on the rail.
      if (response !== DECLINED) return response
      if (attemptStartedAt !== undefined) {
        // The caller started this attempt on the rail; the legacy call is its own attempt.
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

  // A cancellation or card change made in the portal window never pushes
  // back to this one — status has no return refetch and capability reads
  // are paced — so the next return to the app re-reads everything the
  // portal could have changed.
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

  /**
   * Runs one action on the SDK rail and reports into this adapter's own
   * state. `DECLINED` means the routes are not deployed on this backend, so
   * the caller runs its legacy path.
   */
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

  /** The rail's portal URL, or the legacy client's when the rail declines. */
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

    // A rail that already learned its routes are missing goes straight to the
    // legacy call, so it never starts an SDK attempt.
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
      // The backend refused the SDK request; the legacy call is its own attempt.
      trackCancelFailed('api_rejected', 'sdk')
    }

    assertCancellationScopeCurrent(isScopeCurrent)
    trackCancelStarted('legacy')

    isLoading.value = true
    error.value = null
    // Once set, the poller (billingOperationStore) owns failure telemetry; until then, this must report it.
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
        // fetchStatus records its own read failure; the cancellation still
        // holds, so the operation is not in error.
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
    // Workspace's resubscribe() call is itself the terminal reactivation, so
    // the click-time source isn't needed here the way the legacy adapter
    // needs it for its pending-checkout-recovery terminal event.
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
      // A pending resubscribe (e.g. SCA/3DS re-authentication) isn't done
      // yet: wait for the tracked billing op to actually resolve instead of
      // reporting success the instant the request was accepted. fetchStatus
      // above may have already started tracking this op via
      // pending_billing_op_id; startOperation dedupes by opId either way.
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
        // Mirrors the success path, which refreshes balance too. allSettled,
        // not all: a rejection from one read must not release this branch while
        // the other is still in flight, or that one writes its failure into
        // error after the clear below.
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
    dispatchSignal?: AbortSignal,
  ): Promise<CreateTopupResponse | undefined> {
    isLoading.value = true
    error.value = null
    try {
      const key = crypto.randomUUID()
      return await (dispatchSignal
        ? billingApi.createTopup(amountCents, key, dispatchSignal)
        : billingApi.createTopup(amountCents, key))
    } catch (err) {
      if (
        dispatchSignal?.aborted &&
        (err === dispatchSignal.reason ||
          (err instanceof Error && err.name === 'AbortError'))
      )
        return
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
    // State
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

    // Actions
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
