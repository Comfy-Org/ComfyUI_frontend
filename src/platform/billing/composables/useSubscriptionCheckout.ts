import type {
  BillingClient,
  CheckoutEntryFlow,
  SubscriptionCheckoutType,
} from '@comfyorg/account-core/billing'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ToastId } from '@/types/toastId'
import { useToast } from '@/components/ui/toast/toastStore'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingRouting } from '@/platform/billing/composables/useBillingRouting'
import type { CheckoutTierKey } from '@/platform/billing/composables/types'
import { getComfyPlatformBaseUrl } from '@/config/comfyApi'
import { useBillingDialogsAccess } from '@/platform/billing/subscription/composables/billingDialogsAccess'
import { amountDueTodayChanged } from '@comfyorg/account-ui/billing/checkout'
import { getTeamPlanSlug } from '@/platform/billing/subscription/constants/teamPlanCreditStops'
import type { TeamPlanSelection } from '@/platform/billing/subscription/constants/teamPlanCreditStops'
import type { BillingCycle } from '@/platform/billing/subscription/utils/subscriptionTierRank'
import { isCloud } from '@/platform/distribution/types'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { PaymentIntentSource } from '@comfyorg/telemetry/types'
import { categorizeBillingApiError } from '@/platform/billing/utils/billingFailureCategory'
import { createBillingPortalReporter } from '@/platform/billing/utils/billingPortalTelemetry'
import { api } from '@/scripts/api'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { getErrorMessage } from '@comfyorg/shared-frontend-utils/errorUtil'
import type {
  Plan,
  PreviewSubscribeOptions,
  PreviewSubscribeResponse,
} from '@comfyorg/billing-core'
import { billingApi } from '@/platform/billing/api/billingApi'
import { openHostedBillingTab } from '@/platform/billing/openHostedBillingTab'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import type { SettledSubscribeResponse } from '@/platform/billing/sdk/subscriptionOperationView'
import {
  SettledOperationError,
  billingClientOf,
} from '@/platform/billing/sdk/subscriptionOperationView'
import { readOnRail } from '@/platform/billing/composables/readOnRail'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingReadRail } from '@/platform/billing/composables/useBillingReadRail'
import { useSubscriptionRail } from '@/platform/billing/composables/useSubscriptionRail'
import { useBillingUI } from '@/platform/billing/composables/useBillingUI'
import { useBillingOperationStore } from '@/platform/billing/stores/billingOperationStore'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import {
  bindOperationToCheckoutJourney,
  getActiveCheckoutJourney,
  resolveCheckoutAssignment,
  resolveCheckoutJourney,
  resolveEntrySource,
} from '@/platform/billing/utils/checkoutJourney'
import type { CheckoutJourneyRecord } from '@/platform/billing/utils/checkoutJourney'
import {
  handOffCheckoutJourney,
  trackCheckoutJourneyPhase,
  useCheckoutJourneyExit,
} from '@/platform/billing/utils/checkoutJourneyTelemetry'
import {
  clearPendingSubscriptionCheckoutIfTerminal,
  savePendingSubscriptionCheckout,
} from '@/platform/billing/utils/pendingSubscriptionCheckout'
import { trackWorkspaceCheckoutStarted } from '@/platform/billing/utils/workspaceCheckoutTelemetry'
import { openBillingUrl } from '@/platform/billing/billingTab'

type CheckoutStep = 'pricing' | 'preview' | 'success'
interface SelectedTeamCheckout {
  stop: TeamPlanSelection
  checkoutType: SubscriptionCheckoutType
}

interface SubscriptionCheckoutOptions {
  tierPlanType?: 'personal' | 'team'
  rendersPastDueNotice?: () => boolean
}

type PreviewVariant =
  | 'team-change'
  | 'team-new'
  | 'personal-change'
  | 'personal-new'
  | null

const NO_MUTATION_LOCK = 0

const BILLING_PORTAL_ORIGINS = new Set([
  'https://billing.stripe.com',
  'https://checkout.comfy.org',
])

function parseBillingPortalUrl(url: unknown): URL | null {
  if (typeof url !== 'string') return null
  try {
    const portalUrl = new URL(url)
    return BILLING_PORTAL_ORIGINS.has(portalUrl.origin) ? portalUrl : null
  } catch {
    return null
  }
}

let stopPaymentRecoveryReturnRefresh: (() => void) | null = null

function armPaymentRecoveryReturnRefresh(): void {
  stopPaymentRecoveryReturnRefresh?.()
  const { fetchStatus } = useBillingContext()
  stopPaymentRecoveryReturnRefresh = registerRefreshOnReturn(() =>
    Promise.allSettled([fetchStatus(), useBillingCapabilities().refresh()]),
  )
}

class ReactivationAmountChangedError extends Error {}

export function findPlanSlug(
  plans: Plan[],
  tierKey: CheckoutTierKey,
  billingCycle: BillingCycle,
): string | null {
  const apiDuration = billingCycle === 'yearly' ? 'ANNUAL' : 'MONTHLY'
  const apiTier = tierKey.toUpperCase()
  const plan = plans.find(
    (p) => p.tier === apiTier && p.duration === apiDuration,
  )
  return plan?.slug ?? null
}

export function useSubscriptionCheckout(
  emit: {
    (e: 'close', subscribed: boolean): void
  },
  paymentIntentSource?: PaymentIntentSource,
  {
    tierPlanType = 'personal',
    rendersPastDueNotice = () => false,
  }: SubscriptionCheckoutOptions = {},
) {
  const { t } = useI18n()
  const toast = useToast()
  const {
    subscribe,
    previewSubscribe,
    plans,
    fetchPlans,
    fetchStatus,
    isTeamPlan,
    resubscribe,
    subscription,
  } = useBillingContext()
  const { shouldUseWorkspaceBilling } = useBillingRouting()
  const { canSubscribeSelfServe, canChangeSeats, canDowngradeToPersonal } =
    useBillingCapabilities()
  const { permissions, canReactivatePlan } = useBillingUI()
  const telemetry = useTelemetry()
  const billingOperationStore = useBillingOperationStore()
  const workspaceStore = useWorkspaceIdentity()
  const subscriptionRail = useSubscriptionRail()

  const checkoutStep = ref<CheckoutStep>('pricing')
  const isLoadingPreview = ref(false)
  const loadingTier = ref<CheckoutTierKey | null>(null)
  const isSubscribing = ref(false)
  const outstandingPaymentRefusals = ref(0)
  const isResubscribing = ref(false)
  const previewData = ref<PreviewSubscribeResponse | null>(null)
  const selectedTierKey = ref<CheckoutTierKey | null>(null)
  const selectedTeamCheckout = ref<SelectedTeamCheckout | null>(null)
  let teamPreviewRequestId = 0
  let checkoutMutationOwner = NO_MUTATION_LOCK
  let checkoutMutationSeq = 0
  let activeCheckoutAttemptStartedAt: number | undefined
  let lastEmittedPreviewRevision: string | undefined
  const paymentRecoveryToasts: ToastId[] = []
  function dismissToasts(ids: ToastId[]) {
    for (const id of ids.splice(0)) toast.dismiss(id)
  }
  onScopeDispose(() => dismissToasts(paymentRecoveryToasts))
  useCheckoutJourneyExit()
  const reactivationRequired = ref(false)
  const selectedBillingCycle = ref<BillingCycle>('yearly')
  const activeCheckoutOperationId = ref<string | null>(null)
  const activeCheckoutOperation = computed(() => {
    const operationId = activeCheckoutOperationId.value
    if (!operationId) {
      return (
        subscriptionRail?.subscriptionActionOperation ??
        billingOperationStore.subscriptionActionOperation
      )
    }
    const operation =
      subscriptionRail?.getOperation(operationId) ??
      billingOperationStore.getOperation(operationId)
    return operation?.workspaceId === workspaceStore.activeWorkspaceId
      ? operation
      : undefined
  })
  const activeCheckoutActionUrl = computed(
    () =>
      activeCheckoutOperation.value?.actionUrl ??
      subscriptionRail?.subscriptionActionUrl ??
      null,
  )
  const parkedCheckoutRecovery = computed(
    () => activeCheckoutOperation.value?.phase === 'awaiting_payment_method',
  )
  const authenticationState = computed(
    () => activeCheckoutOperation.value?.authenticationState ?? null,
  )
  const isPolling = computed(() => {
    const operation = activeCheckoutOperation.value
    if (!operation) return false
    if (operation.status === 'succeeded') return true
    if (operation.status !== 'pending') return false
    if (operation.isAuthenticating) return true
    if (operation.phase === 'awaiting_payment_method') return false
    return (
      operation.authenticationState !== 'failed_retryable' &&
      operation.authenticationState !== 'requires_action'
    )
  })
  const cancelablePaymentId = computed(() => {
    const opId = activeCheckoutOperation.value?.opId
    return opId && subscriptionRail?.getOperation(opId)?.cancelable
      ? opId
      : null
  })
  const paymentCancelable = computed(() => cancelablePaymentId.value !== null)
  const isCancelingPayment = ref(false)
  const cancelPaymentError = ref<string | null>(null)

  async function cancelPayment() {
    const opId = cancelablePaymentId.value
    if (!opId || !subscriptionRail || isCancelingPayment.value) return
    isCancelingPayment.value = true
    cancelPaymentError.value = null
    const outcome = await subscriptionRail.cancelOperation(opId)
    isCancelingPayment.value = false
    if (outcome.status === 'error')
      cancelPaymentError.value = outcome.error.message
    else if (outcome.status === 'unavailable')
      cancelPaymentError.value = t('billingOperation.cancelPaymentFailed')
  }

  function beginCheckoutMutation(): number {
    if (checkoutMutationOwner !== NO_MUTATION_LOCK) return NO_MUTATION_LOCK
    checkoutMutationOwner = ++checkoutMutationSeq
    return checkoutMutationOwner
  }

  function finishCheckoutMutation(token: number) {
    if (token !== NO_MUTATION_LOCK && checkoutMutationOwner === token)
      checkoutMutationOwner = NO_MUTATION_LOCK
  }
  const selectedTeamStop = computed(
    () => selectedTeamCheckout.value?.stop ?? null,
  )
  const isTeamCheckout = computed(() => selectedTeamCheckout.value !== null)
  function isSubscriptionCanceled(): boolean {
    return subscription.value?.isCancelled ?? false
  }

  function previewRequiresReactivation(
    preview: PreviewSubscribeResponse | null | undefined,
  ): boolean {
    return (
      preview?.requires_reactivation_confirmation ?? isSubscriptionCanceled()
    )
  }

  function hasQuoteIdentity(
    preview: PreviewSubscribeResponse,
  ): preview is PreviewSubscribeResponse & {
    quote_id: string
    quote_version: number
  } {
    return Boolean(preview.quote_id) && preview.quote_version !== undefined
  }

  function installPreview(preview: PreviewSubscribeResponse): boolean {
    if (!preview.allowed) return false
    previewData.value = preview

    const journey = getActiveCheckoutJourney()
    if (journey) {
      const revision = hasQuoteIdentity(preview)
        ? `${preview.quote_id}:${preview.quote_version}`
        : undefined
      if (revision === undefined || revision !== lastEmittedPreviewRevision) {
        lastEmittedPreviewRevision = revision
        trackCheckoutJourneyPhase(journey, {
          phase: 'preview_ready',
          ...(revision !== undefined && { preview_revision: revision }),
        })
      }
    }
    return true
  }

  function requiresReactivationConfirmation(): boolean {
    return isSubscriptionCanceled() || reactivationRequired.value
  }

  function withCurrentPromotion(
    options: PreviewSubscribeOptions = {},
  ): PreviewSubscribeOptions {
    const promotionCode = previewData.value?.promotion_code
    return {
      ...options,
      ...(promotionCode && { promotionCode }),
    }
  }

  function notifyReactivationConfirmationRequired(): void {
    toast.error(t('g.error'), {
      description: t('subscription.preview.reactivation.confirmationRequired'),
    })
  }

  function isExistingPlanPreview(
    preview: PreviewSubscribeResponse | null | undefined,
  ): preview is PreviewSubscribeResponse & { allowed: true } {
    return !!preview?.allowed && preview.transition_type !== 'new_subscription'
  }

  function isFirstSubscriptionQuote(
    preview: PreviewSubscribeResponse | null | undefined,
  ): preview is PreviewSubscribeResponse & { allowed: true } {
    return (
      !!preview?.allowed &&
      preview.transition_type === 'new_subscription' &&
      !isSubscriptionCanceled() &&
      !previewRequiresReactivation(preview)
    )
  }

  function isReactivationCapablePreview(
    preview: PreviewSubscribeResponse | null | undefined,
  ): preview is PreviewSubscribeResponse & { allowed: true } {
    return (
      isExistingPlanPreview(preview) &&
      !!preview.current_plan &&
      !!(subscription.value?.endDate ?? preview.current_plan.period_end)
    )
  }

  function isUsableTeamPreview(
    preview: PreviewSubscribeResponse | null | undefined,
    checkoutType: SubscriptionCheckoutType,
  ): preview is PreviewSubscribeResponse & { allowed: true } {
    if (isSubscriptionCanceled()) return isReactivationCapablePreview(preview)
    return checkoutType === 'change'
      ? isExistingPlanPreview(preview)
      : Boolean(preview?.allowed)
  }

  function reactivationMaterialSnapshot(
    preview: PreviewSubscribeResponse,
    ignoreTimeDerivedTodayValues = false,
  ): string {
    type RuntimePlan = Omit<
      NonNullable<PreviewSubscribeResponse['new_plan']>,
      'seat_summary'
    > & {
      seat_summary?: PreviewSubscribeResponse['new_plan']['seat_summary']
    }

    const planSnapshot = (plan: RuntimePlan | undefined) => {
      if (!plan) return null
      const { seat_summary: seatSummary } = plan
      return [
        plan.slug,
        plan.tier,
        plan.duration,
        plan.price_cents,
        plan.credits_cents,
        seatSummary?.seat_count,
        seatSummary?.total_cost_cents,
        seatSummary?.total_credits_cents,
        plan.period_start,
        plan.period_end,
      ]
    }

    return JSON.stringify([
      preview.allowed,
      preview.transition_type,
      preview.is_immediate,
      preview.is_immediate ? null : preview.effective_at,
      preview.cost_next_period_cents,
      ignoreTimeDerivedTodayValues ? null : preview.credits_today_cents,
      preview.credits_next_period_cents,
      planSnapshot(preview.current_plan),
      planSnapshot(preview.new_plan),
    ])
  }

  async function assertReactivationAmountUnchanged(
    planSlug: string,
    options?: PreviewSubscribeOptions,
  ): Promise<void> {
    const confirmedPreview = previewData.value
    const freshPreview = await previewSubscribe(
      planSlug,
      withCurrentPromotion(options),
    )
    if (!freshPreview?.allowed) {
      throw new Error(freshPreview?.reason || t('subscription.subscribeFailed'))
    }

    if (confirmedPreview?.proration_at) {
      const isImmediateTransition = confirmedPreview.is_immediate
      const amountChanged = isImmediateTransition
        ? freshPreview.cost_today_cents > confirmedPreview.cost_today_cents
        : freshPreview.cost_today_cents !== confirmedPreview.cost_today_cents
      const materialChanged =
        reactivationMaterialSnapshot(freshPreview, isImmediateTransition) !==
        reactivationMaterialSnapshot(confirmedPreview, isImmediateTransition)
      if (amountChanged || materialChanged) {
        installPreview(freshPreview)
        throw new ReactivationAmountChangedError(
          t(
            amountChanged
              ? 'subscription.preview.reactivation.amountChanged'
              : 'subscription.preview.reactivation.confirmationRequired',
          ),
        )
      }
      return
    }

    const amountChanged =
      freshPreview.cost_today_cents !==
      (confirmedPreview?.cost_today_cents ?? 0)
    const materialChanged =
      !!confirmedPreview &&
      reactivationMaterialSnapshot(freshPreview) !==
        reactivationMaterialSnapshot(confirmedPreview)
    installPreview(freshPreview)
    if (amountChanged || materialChanged) {
      throw new ReactivationAmountChangedError(
        t(
          amountChanged
            ? 'subscription.preview.reactivation.amountChanged'
            : 'subscription.preview.reactivation.confirmationRequired',
        ),
      )
    }
  }

  function hasErrorCode(error: unknown, code: string): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === code
    )
  }

  async function readPaymentPortalUrl(
    returnUrl: string,
  ): Promise<{ url: string; billingClient: BillingClient }> {
    if (subscriptionRail) {
      const outcome = await subscriptionRail.openPaymentPortal(returnUrl)
      if (outcome.status === 'ok') {
        return { url: outcome.value, billingClient: 'sdk' }
      }
      if (outcome.status === 'error') throw outcome.error
    }
    const { url } = await billingApi.getPaymentPortalUrl(returnUrl)
    return { url, billingClient: 'legacy' }
  }

  function hasPaymentRecoveryCode(error: unknown): boolean {
    return (
      hasErrorCode(error, 'SUBSCRIPTION_PAYMENT_REQUIRED') ||
      hasErrorCode(error, 'OUTSTANDING_PAYMENT_REQUIRED')
    )
  }

  async function requiresPaymentRecovery(error: unknown): Promise<boolean> {
    const readRail = useBillingReadRail()
    let requiresRecovery = hasPaymentRecoveryCode(error)
    if (!requiresRecovery && hasErrorCode(error, 'TRANSITION_NOT_ALLOWED')) {
      try {
        const status =
          readRail === null
            ? await billingApi.getBillingStatus()
            : await readOnRail(readRail.readStatus, 'getBillingStatus')
        requiresRecovery =
          status?.billing_status === 'payment_failed' ||
          status?.billing_status === 'paused'
      } catch {
        return false
      }
    }
    return requiresRecovery
  }

  function offerBlockedPortalRetry(
    portalUrl: URL,
    portal: ReturnType<typeof createBillingPortalReporter>,
    billingClient: BillingClient,
    isCurrent: () => boolean,
  ): void {
    paymentRecoveryToasts.push(
      toast.warning(t('g.warning'), {
        description: t('subscription.preview.paymentPopupBlocked'),
        action: {
          label: t('subscription.planLoadErrorRetry'),
          onClick: () => {
            if (!isCurrent()) return
            if (openBillingUrl(portalUrl.href)) {
              portal.opened(billingClient)
            } else {
              portal.blocked(billingClient)
            }
            armPaymentRecoveryReturnRefresh()
          },
        },
      }),
    )
  }

  function reportRecoveryPortalFailure(
    refusal: unknown,
    portalError: unknown,
    showsNotice: boolean,
  ): void {
    reportError(portalError, {
      surface: 'workspace',
      errorType: 'billing_portal_open_failure',
    })
    if (showsNotice) return
    showSubscribeError(hasPaymentRecoveryCode(refusal) ? refusal : portalError)
  }

  async function recoverOutstandingPayment(
    error: unknown,
    isCurrent: () => boolean = () => true,
  ) {
    if (!(await requiresPaymentRecovery(error)) || !isCurrent()) return null

    const isPricingStepRefusal =
      checkoutStep.value === 'pricing' &&
      hasErrorCode(error, 'OUTSTANDING_PAYMENT_REQUIRED')
    const showsNotice = rendersPastDueNotice() && isPricingStepRefusal
    if (isPricingStepRefusal) outstandingPaymentRefusals.value++

    const portal = createBillingPortalReporter(telemetry, 'payment_recovery')
    let billingClient: BillingClient | undefined
    try {
      const returnUrl = `${globalThis.location.origin}${globalThis.location.pathname}`
      const portalResponse = await readPaymentPortalUrl(returnUrl)
      billingClient = portalResponse.billingClient
      const portalUrl = parseBillingPortalUrl(portalResponse.url)
      if (!isCurrent()) return null
      if (!portalUrl) {
        throw new Error(
          t('toastMessages.failedToAccessBillingPortal', {
            error: t('toastMessages.invalidBillingPortalUrl'),
          }),
        )
      }
      if (openBillingUrl(portalUrl.href)) {
        portal.opened(billingClient)
        armPaymentRecoveryReturnRefresh()
        return 'opened'
      }
      portal.blocked(billingClient)
      if (!showsNotice) {
        offerBlockedPortalRetry(portalUrl, portal, billingClient, isCurrent)
      }
      return 'blocked'
    } catch (portalError) {
      if (!isCurrent()) return null
      portal.failed(portalError, billingClient)
      reportRecoveryPortalFailure(error, portalError, showsNotice)
      return 'failed'
    }
  }

  async function refreshExpiredProrationQuote(
    error: unknown,
    planSlug: string,
    options?: PreviewSubscribeOptions,
  ): Promise<boolean> {
    if (!hasErrorCode(error, 'PRORATION_QUOTE_EXPIRED')) return false

    let freshPreview: PreviewSubscribeResponse | null
    try {
      freshPreview = await previewSubscribe(
        planSlug,
        withCurrentPromotion(options),
      )
    } catch (previewError) {
      if (!(await recoverOutstandingPayment(previewError))) {
        showSubscribeError(previewError)
      }
      return true
    }
    if (!isReactivationCapablePreview(freshPreview)) {
      resetToPricing()
      toast.error(t('g.error'), {
        description: t('subscription.preview.reactivation.unavailable'),
      })
      return true
    }

    const amountChanged =
      !previewData.value ||
      amountDueTodayChanged(previewData.value, freshPreview)
    installPreview(freshPreview)
    toast.error(t('g.error'), {
      description: t(
        amountChanged
          ? 'subscription.preview.reactivation.amountChanged'
          : 'subscription.preview.reactivation.confirmationRequired',
      ),
    })
    return true
  }

  async function isStillBlockedAfterPreviewRefresh(
    planSlug: string,
    options?: PreviewSubscribeOptions,
  ): Promise<boolean> {
    let freshPreview: PreviewSubscribeResponse | null = null
    try {
      freshPreview = await previewSubscribe(
        planSlug,
        withCurrentPromotion(options),
      )
    } catch (error) {
      const recovery = await recoverOutstandingPayment(error)
      if (recovery === 'failed') resetToPricing()
      if (recovery) return true
    }
    if (
      freshPreview?.requires_reactivation_confirmation !== false &&
      isReactivationCapablePreview(freshPreview)
    ) {
      installPreview(freshPreview)
      reactivationRequired.value = true
      notifyReactivationConfirmationRequired()
      return true
    }
    if (isFirstSubscriptionQuote(freshPreview)) {
      const amountChanged =
        !!previewData.value &&
        amountDueTodayChanged(previewData.value, freshPreview)
      installPreview(freshPreview)
      if (!amountChanged) return false
      toast.error(t('g.error'), {
        description: t('subscription.preview.reactivation.amountChanged'),
      })
      return true
    }
    reactivationRequired.value = false
    resetToPricing()
    toast.error(t('g.error'), {
      description: t('subscription.preview.reactivation.unavailable'),
    })
    return true
  }

  function canSelectTierPlan(): boolean {
    return (
      tierPlanType === 'team' ||
      !isTeamPlan.value ||
      (isCloud
        ? canDowngradeToPersonal.value
        : permissions.value.canDowngradeToPersonal)
    )
  }

  function canPerformCheckout(checkoutType: SubscriptionCheckoutType): boolean {
    if (!isCloud) return permissions.value.canManageSubscription
    return checkoutType === 'change'
      ? canChangeSeats.value
      : canSubscribeSelfServe.value
  }

  function needsTeamToPersonalDowngrade(): boolean {
    return tierPlanType !== 'team' && isTeamPlan.value
  }

  async function showTeamToPersonalDowngrade(
    planSlug: string,
    tierKey: CheckoutTierKey,
  ): Promise<void> {
    const result =
      await useBillingDialogsAccess().showDowngradeToPersonalDialog({
        planName: t(`subscription.tiers.${tierKey}.name`),
        planSlug,
        paymentIntentSource,
      })
    if (!result) return

    previewData.value = result.preview
    trackWorkspaceCheckoutStarted({
      tier: tierKey,
      cycle: selectedBillingCycle.value,
      checkoutType: 'change',
      billingOpId: result.response.billing_op_id,
      paymentIntentSource,
    })
    await handleSubscribeResponse(
      result.response,
      {
        tier: tierKey,
        cycle: selectedBillingCycle.value,
        checkoutType: 'change',
      },
      false,
    )
  }

  const previewVariant = computed<PreviewVariant>(() => {
    if (selectedTeamCheckout.value) {
      return selectedTeamCheckout.value.checkoutType === 'change' ||
        (previewData.value &&
          previewData.value.transition_type !== 'new_subscription')
        ? 'team-change'
        : 'team-new'
    }
    if (previewData.value) {
      return previewData.value.transition_type === 'new_subscription'
        ? 'personal-new'
        : 'personal-change'
    }
    return null
  })

  function getApiPlanSlug(
    tierKey: CheckoutTierKey,
    billingCycle: BillingCycle,
  ): string | null {
    return findPlanSlug(plans.value, tierKey, billingCycle)
  }

  async function handleSubscribeClick(payload: {
    tierKey: CheckoutTierKey
    billingCycle: BillingCycle
  }) {
    if (
      isSubscribing.value ||
      !canSelectTierPlan() ||
      (isTeamPlan.value && tierPlanType !== 'team'
        ? !(isCloud
            ? canDowngradeToPersonal.value
            : permissions.value.canDowngradeToPersonal)
        : isCloud && !canSubscribeSelfServe.value && !canChangeSeats.value)
    ) {
      return
    }

    telemetry?.trackBillingEvent({
      operation: 'subscription_checkout',
      stage: 'intent',
      outcome: 'pending',
      tier: payload.tierKey,
      cycle: payload.billingCycle,
      payment_intent_source: paymentIntentSource,
    })
    const { tierKey, billingCycle } = payload

    reactivationRequired.value = false
    isLoadingPreview.value = true
    loadingTier.value = tierKey
    selectedTierKey.value = tierKey
    selectedBillingCycle.value = billingCycle
    const enteredJourney = enterCheckoutJourney(`${tierKey}:${billingCycle}`)

    try {
      let planSlug = getApiPlanSlug(tierKey, billingCycle)
      if (!planSlug) {
        await fetchPlans()
        planSlug = getApiPlanSlug(tierKey, billingCycle)
      }
      if (!planSlug) {
        toast.error(t('subscription.unableToSubscribe'), {
          description: t('subscription.planNotAvailable'),
        })
        return
      }
      if (needsTeamToPersonalDowngrade()) {
        await showTeamToPersonalDowngrade(planSlug, tierKey)
        return
      }
      if (
        openHostedBillingTab('checkout', {
          plan: planSlug,
          source: paymentIntentSource,
          journeyId: enteredJourney?.journey_id,
        })
      ) {
        handOffCheckoutJourney()
        emit('close', false)
        return
      }
      const response = await previewSubscribe(planSlug)

      if (!response || !response.allowed) {
        const journey = getActiveCheckoutJourney()
        if (journey) {
          trackCheckoutJourneyPhase(journey, {
            phase: 'preview_failed',
            failure_category: 'unknown',
          })
        }
        toast.error(t('subscription.unableToSubscribe'), {
          description: response?.reason || t('subscription.planNotAvailable'),
        })
        return
      }
      const checkoutType =
        response.transition_type === 'new_subscription' ? 'new' : 'change'
      if (!canPerformCheckout(checkoutType)) return

      installPreview(response)
      checkoutStep.value = 'preview'
    } catch (error) {
      if (await recoverOutstandingPayment(error)) return
      const journey = getActiveCheckoutJourney()
      if (journey) {
        trackCheckoutJourneyPhase(journey, {
          phase: 'preview_failed',
          failure_category: categorizeBillingApiError(error),
        })
      }
      toast.error(t('g.error'), {
        description:
          getErrorMessage(error) ?? t('subscription.previewLoadFailed'),
      })
    } finally {
      isLoadingPreview.value = false
      loadingTier.value = null
    }
  }

  async function handleSubscribeTeamClick(payload: {
    stop: TeamPlanSelection
    billingCycle: BillingCycle
    isChange?: boolean
  }) {
    const checkoutType = payload.isChange ? 'change' : 'new'
    if (isSubscribing.value || !canPerformCheckout(checkoutType)) return

    telemetry?.trackBillingEvent({
      operation: 'subscription_checkout',
      stage: 'intent',
      outcome: 'pending',
      tier: 'team',
      cycle: payload.billingCycle,
      checkout_type: checkoutType,
      payment_intent_source: paymentIntentSource,
    })
    const previewRequestId = ++teamPreviewRequestId
    reactivationRequired.value = false
    selectedTeamCheckout.value = {
      stop: payload.stop,
      checkoutType,
    }
    selectedBillingCycle.value = payload.billingCycle
    selectedTierKey.value = null
    previewData.value = null
    const enteredJourney = enterCheckoutJourney(
      `team:${payload.stop.id}:${payload.billingCycle}`,
    )

    if (
      payload.stop.id &&
      openHostedBillingTab('checkout', {
        plan: getTeamPlanSlug(payload.billingCycle),
        teamCreditStopId: payload.stop.id,
        source: paymentIntentSource,
        journeyId: enteredJourney?.journey_id,
      })
    ) {
      handOffCheckoutJourney()
      emit('close', false)
      return
    }

    const teamCreditStopId = payload.stop.id
    if (!teamCreditStopId) {
      toast.error(t('subscription.teamPlan.name'), {
        description: t('subscription.teamPlan.unavailable'),
      })
      resetToPricing()
      return
    }
    isLoadingPreview.value = true

    let response: PreviewSubscribeResponse | null = null
    let previewError: unknown
    try {
      response = await previewSubscribe(getTeamPlanSlug(payload.billingCycle), {
        teamCreditStopId,
      })
    } catch (error) {
      previewError = error
      const recovery = await recoverOutstandingPayment(
        error,
        () => previewRequestId === teamPreviewRequestId,
      )
      if (recovery === 'failed') {
        resetToPricing()
        return
      }
      if (recovery) return
    } finally {
      if (previewRequestId === teamPreviewRequestId) {
        isLoadingPreview.value = false
      }
    }

    if (previewRequestId !== teamPreviewRequestId) return
    if (isUsableTeamPreview(response, checkoutType)) {
      installPreview(response)
      checkoutStep.value = 'preview'
      return
    }
    toast.error(t('subscription.teamPlan.name'), {
      description:
        getErrorMessage(previewError) ??
        (response?.reason || t('subscription.subscribeFailed')),
    })
    checkoutStep.value = 'pricing'
    selectedTeamCheckout.value = null
  }

  function resetToPricing() {
    teamPreviewRequestId += 1
    isLoadingPreview.value = false
    reactivationRequired.value = false
    checkoutStep.value = 'pricing'
    previewData.value = null
    selectedTeamCheckout.value = null
    activeCheckoutOperationId.value = null
    activeCheckoutAttemptStartedAt = undefined
    dismissToasts(paymentRecoveryToasts)
  }

  function handleBackToPricing() {
    if (isPolling.value || isSubscribing.value) return
    resetToPricing()
  }

  function handleSuccessClose() {
    emit('close', true)
  }

  async function handleSubscription(confirmReactivation = false) {
    if (!canSelectTierPlan()) return
    const mutationToken = beginCheckoutMutation()
    if (!mutationToken) return

    const tierKey = selectedTierKey.value
    if (!tierKey) {
      finishCheckoutMutation(mutationToken)
      return
    }

    const billingCycle = selectedBillingCycle.value
    const planSlug = getApiPlanSlug(tierKey, billingCycle)
    if (!planSlug) {
      finishCheckoutMutation(mutationToken)
      return
    }
    const checkoutType =
      previewData.value &&
      previewData.value.transition_type !== 'new_subscription'
        ? 'change'
        : 'new'
    if (!canPerformCheckout(checkoutType)) {
      finishCheckoutMutation(mutationToken)
      return
    }

    isSubscribing.value = true
    try {
      if (needsTeamToPersonalDowngrade()) {
        await showTeamToPersonalDowngrade(planSlug, tierKey)
        return
      }
      await fetchStatus()
      if (!confirmReactivation && requiresReactivationConfirmation()) {
        if (await isStillBlockedAfterPreviewRefresh(planSlug)) return
      }
      const attemptStartedAt = trackSubscriptionStarted({
        tier: tierKey,
        cycle: billingCycle,
        checkoutType,
      })
      if (confirmReactivation && requiresReactivationConfirmation()) {
        await assertReactivationAmountUnchanged(planSlug)
      }
      const submittingJourney = getActiveCheckoutJourney()
      if (submittingJourney) {
        trackCheckoutJourneyPhase(submittingJourney, { phase: 'submitted' })
      }
      const stopReleasing = releaseSubmitOnceParked(mutationToken)
      const response = await subscribe(planSlug, {
        returnUrl: `${getComfyPlatformBaseUrl()}/payment/success`,
        cancelUrl: `${getComfyPlatformBaseUrl()}/payment/failed`,
        confirmReactivation,
        prorationAt: previewData.value?.is_immediate
          ? previewData.value.proration_at
          : undefined,
        attemptStartedAt,
      }).finally(stopReleasing)

      if (response) {
        linkSubmittingJourneyToOperation(
          submittingJourney,
          response.billing_op_id,
        )
        trackWorkspaceCheckoutStarted({
          tier: tierKey,
          cycle: billingCycle,
          checkoutType,
          billingOpId: response.billing_op_id,
          paymentIntentSource,
        })
      }
      await handleSubscribeResponse(
        response,
        {
          tier: tierKey,
          cycle: billingCycle,
          checkoutType,
          attemptStartedAt,
        },
        true,
        mutationToken,
      )
      activeCheckoutAttemptStartedAt = undefined
    } catch (error) {
      if (
        hasErrorCode(error, 'REACTIVATION_CONFIRMATION_REQUIRED') &&
        (await isStillBlockedAfterPreviewRefresh(planSlug))
      ) {
        return
      }
      trackSubscriptionFailure(
        {
          tier: tierKey,
          cycle: billingCycle,
          checkoutType,
          attemptStartedAt: activeCheckoutAttemptStartedAt,
        },
        error,
      )
      activeCheckoutAttemptStartedAt = undefined
      if (await recoverOutstandingPayment(error)) return
      if (await refreshExpiredProrationQuote(error, planSlug)) return
      showSubscribeError(error)
    } finally {
      releaseSubmit(mutationToken)
    }
  }

  const attemptErrorToasts: ToastId[] = []

  function showSubscribeError(error: unknown) {
    attemptErrorToasts.push(
      toast.error(t('g.error'), {
        description:
          getErrorMessage(error) ?? t('subscription.subscribeFailed'),
      }),
    )
  }

  watch(checkoutStep, (step) => {
    if (step !== 'success') return
    dismissToasts(attemptErrorToasts)
  })

  interface SubscriptionOutcomeContext {
    tier: CheckoutTierKey | 'team'
    cycle: BillingCycle
    checkoutType: SubscriptionCheckoutType
    attemptStartedAt?: number
  }

  function currentSubscriptionEntryFlow(): CheckoutEntryFlow {
    return subscription.value?.isActive && subscription.value.tier !== 'FREE'
      ? 'paid_upgrade'
      : 'initial_subscription'
  }

  function enterCheckoutJourney(intent: string): CheckoutJourneyRecord | null {
    const workspaceId = workspaceStore.activeWorkspaceId
    const ownerUid = useAuthStore().userId
    if (!workspaceId || !ownerUid) return null

    const entrySource = resolveEntrySource(paymentIntentSource, 'pricing')
    const resolved = resolveCheckoutJourney({
      actorUid: ownerUid,
      workspaceId,
      entryFlow: currentSubscriptionEntryFlow(),
      entrySource,
      paymentIntentSource,
      intent: `${entrySource}:${intent}`,
      uiMode: 'hosted',
      assignment: resolveCheckoutAssignment(api.getServerFeatures()),
    })
    if (resolved.status === 'blocked') return null

    if (!resolved.resumed) {
      trackCheckoutJourneyPhase(resolved.record, { phase: 'entered' })
    }
    return resolved.record
  }

  function linkSubmittingJourneyToOperation(
    submittingJourney: CheckoutJourneyRecord | null,
    billingOpId: string,
  ): void {
    if (
      !submittingJourney ||
      getActiveCheckoutJourney()?.journey_id !== submittingJourney.journey_id
    ) {
      return
    }
    const linked = bindOperationToCheckoutJourney(billingOpId)
    if (linked) {
      trackCheckoutJourneyPhase(linked, {
        phase: 'operation_linked',
        billing_op_id: billingOpId,
      })
    }
  }

  function trackSubscriptionStarted(
    context: SubscriptionOutcomeContext,
  ): number | undefined {
    if (activeCheckoutAttemptStartedAt !== undefined) {
      return activeCheckoutAttemptStartedAt
    }
    if (!shouldUseWorkspaceBilling.value) return undefined

    activeCheckoutAttemptStartedAt = Date.now()

    telemetry?.trackBillingEvent({
      operation: 'subscription_checkout',
      stage: 'started',
      outcome: 'pending',
      tier: context.tier,
      cycle: context.cycle,
      checkout_type: context.checkoutType,
      payment_intent_source: paymentIntentSource,
    })
    telemetry?.trackBillingEvent({
      operation: 'operation',
      stage: 'started',
      outcome: 'pending',
      operation_type: 'subscription',
      billing_client: billingClientOf(useSubscriptionRail()),
      tier: context.tier,
      cycle: context.cycle,
      checkout_type: context.checkoutType,
      payment_intent_source: paymentIntentSource,
    })
    return activeCheckoutAttemptStartedAt
  }

  function trackSubscriptionFailure(
    context: SubscriptionOutcomeContext,
    error?: unknown,
    errorCode?: 'missing_checkout_response',
  ) {
    if (context.attemptStartedAt === undefined) return

    const failureCategory = errorCode
      ? 'unknown'
      : categorizeBillingApiError(error)

    telemetry?.trackBillingEvent({
      operation: 'subscription_checkout',
      stage: 'failed',
      outcome: 'failure',
      tier: context.tier,
      cycle: context.cycle,
      checkout_type: context.checkoutType,
      payment_intent_source: paymentIntentSource,
      failure_category: failureCategory,
      ...(errorCode && { error_code: errorCode }),
      duration_ms: Date.now() - context.attemptStartedAt,
    })
    if (error instanceof SettledOperationError) return
    telemetry?.trackBillingEvent({
      operation: 'operation',
      stage: 'failed',
      outcome: 'failure',
      operation_type: 'subscription',
      billing_client: billingClientOf(useSubscriptionRail()),
      tier: context.tier,
      cycle: context.cycle,
      checkout_type: context.checkoutType,
      payment_intent_source: paymentIntentSource,
      failure_category: failureCategory,
      ...(errorCode && { error_code: errorCode }),
      duration_ms: Date.now() - context.attemptStartedAt,
    })
  }

  function announceChargedSubscriptionInPlaceOfPoller() {
    toast.success(t('billingOperation.subscriptionSuccess'), {
      duration: 5000,
    })
  }

  async function handleSubscribeResponse(
    response: SettledSubscribeResponse | void,
    context: SubscriptionOutcomeContext,
    shouldTrackSubscriptionSuccess = true,
    mutationToken = NO_MUTATION_LOCK,
  ): Promise<void> {
    if (!response) {
      trackSubscriptionFailure(context, undefined, 'missing_checkout_response')
      return
    }

    if (response.status === 'subscribed') {
      if (
        shouldTrackSubscriptionSuccess &&
        context.attemptStartedAt !== undefined
      ) {
        const durationMs = Date.now() - context.attemptStartedAt
        telemetry?.trackBillingEvent({
          operation: 'subscription_checkout',
          stage: 'succeeded',
          outcome: 'success',
          tier: context.tier,
          cycle: context.cycle,
          checkout_type: context.checkoutType,
          payment_intent_source: paymentIntentSource,
          billing_op_id: response.billing_op_id,
          duration_ms: durationMs,
        })
        if (!response.operationObserved) {
          telemetry?.trackBillingEvent({
            operation: 'operation',
            stage: 'succeeded',
            outcome: 'success',
            operation_type: 'subscription',
            billing_client: billingClientOf(useSubscriptionRail()),
            tier: context.tier,
            cycle: context.cycle,
            checkout_type: context.checkoutType,
            payment_intent_source: paymentIntentSource,
            billing_op_id: response.billing_op_id,
            duration_ms: durationMs,
          })
        }
        if (response.requiredPayment) {
          telemetry?.trackMonthlySubscriptionSucceeded({
            tier: context.tier,
            cycle: context.cycle,
            checkout_type: context.checkoutType,
            payment_intent_source: paymentIntentSource,
            billing_op_id: response.billing_op_id,
          })
        }
      }
      if (response.requiredPayment) announceChargedSubscriptionInPlaceOfPoller()
      checkoutStep.value = 'success'
      return
    }

    savePendingCheckout(response.billing_op_id, context)

    let checkoutPaymentMethodUrl: string | undefined
    if (response.status === 'needs_payment_method') {
      if (!response.payment_method_url) {
        throw new Error(t('subscription.preview.stripeUnavailable'))
      }
      checkoutPaymentMethodUrl = response.payment_method_url
      if (!openBillingUrl(checkoutPaymentMethodUrl)) {
        const paymentMethodUrl = checkoutPaymentMethodUrl
        const opId = response.billing_op_id
        paymentRecoveryToasts.push(
          toast.warning(t('g.warning'), {
            description: t('subscription.preview.paymentPopupBlocked'),
            action: {
              label: t('subscription.planLoadErrorRetry'),
              onClick: () => {
                if (activeCheckoutOperationId.value !== opId) return
                window.open(paymentMethodUrl, '_blank')
              },
            },
          }),
        )
      }
    }
    await advanceToSuccessOnOperation(
      response.billing_op_id,
      context,
      checkoutPaymentMethodUrl,
      mutationToken,
    )
  }

  function savePendingCheckout(
    operationId: string,
    context: SubscriptionOutcomeContext,
  ): void {
    const workspaceId = workspaceStore.activeWorkspaceId
    const ownerUid = useAuthStore().userId
    if (!workspaceId || !ownerUid) return
    const attemptedAt = context.attemptStartedAt ?? Date.now()

    if (context.tier === 'team') {
      const teamCreditStopId = selectedTeamCheckout.value?.stop.id
      if (!teamCreditStopId) return
      savePendingSubscriptionCheckout({
        operationId,
        workspaceId,
        ownerUid,
        selection: {
          planMode: 'team',
          teamCreditStopId,
          billingCycle: context.cycle,
        },
        attemptedAt,
      })
      return
    }

    savePendingSubscriptionCheckout({
      operationId,
      workspaceId,
      ownerUid,
      selection: {
        planMode: 'personal',
        tierKey: context.tier,
        billingCycle: context.cycle,
      },
      attemptedAt,
    })
  }

  async function advanceToSuccessOnOperation(
    opId: string,
    context: SubscriptionOutcomeContext,
    paymentMethodUrl: string | undefined,
    mutationToken: number,
  ) {
    activeCheckoutOperationId.value = opId
    const metadata = {
      tier: context.tier,
      cycle: context.cycle,
      checkoutType: context.checkoutType,
      paymentIntentSource,
      attemptStartedAt: context.attemptStartedAt,
      paymentMethodUrl,
    }
    const terminalOperation = billingOperationStore.startOperation(
      opId,
      'subscription',
      metadata,
    )
    isSubscribing.value = false
    finishCheckoutMutation(mutationToken)
    const operation = await terminalOperation
    clearPendingSubscriptionCheckoutIfTerminal(opId, operation.status)
    if (
      operation.status === 'succeeded' &&
      activeCheckoutOperationId.value === opId &&
      operation.workspaceId === workspaceStore.activeWorkspaceId
    ) {
      checkoutStep.value = 'success'
    }
  }

  function releaseSubmitOnceParked(mutationToken: number): () => void {
    if (!subscriptionRail) return () => {}
    const stop = watch(
      () => subscriptionRail.subscriptionActionOperation,
      (operation) => {
        if (!operation) return
        stop()
        if (checkoutMutationOwner !== mutationToken) return
        activeCheckoutOperationId.value = operation.opId
        releaseSubmit(mutationToken)
      },
    )
    return stop
  }

  function releaseSubmit(mutationToken: number) {
    if (checkoutMutationOwner !== mutationToken) return
    isSubscribing.value = false
    finishCheckoutMutation(mutationToken)
  }

  async function handleTeamSubscription(confirmReactivation = false) {
    if (
      isLoadingPreview.value ||
      isSubscribing.value ||
      !selectedTeamCheckout.value ||
      !canPerformCheckout(selectedTeamCheckout.value.checkoutType)
    ) {
      return
    }
    const mutationToken = beginCheckoutMutation()
    if (!mutationToken) return

    const teamCheckout = selectedTeamCheckout.value
    if (!teamCheckout.stop.id) {
      toast.error(t('subscription.teamPlan.name'), {
        description: t('subscription.teamPlan.unavailable'),
      })
      finishCheckoutMutation(mutationToken)
      return
    }

    const { stop, checkoutType } = teamCheckout
    const billingCycle = selectedBillingCycle.value
    const planSlug = getTeamPlanSlug(billingCycle)

    isSubscribing.value = true
    try {
      await fetchStatus()
      if (!confirmReactivation && requiresReactivationConfirmation()) {
        const blocked = await isStillBlockedAfterPreviewRefresh(planSlug, {
          teamCreditStopId: stop.id,
        })
        if (blocked) return
      }
      const attemptStartedAt = trackSubscriptionStarted({
        tier: 'team',
        cycle: billingCycle,
        checkoutType,
      })
      if (confirmReactivation && requiresReactivationConfirmation()) {
        await assertReactivationAmountUnchanged(planSlug, {
          teamCreditStopId: stop.id,
        })
      }
      const submittingJourney = getActiveCheckoutJourney()
      if (submittingJourney) {
        trackCheckoutJourneyPhase(submittingJourney, { phase: 'submitted' })
      }
      const stopReleasing = releaseSubmitOnceParked(mutationToken)
      const response = await subscribe(planSlug, {
        teamCreditStopId: stop.id,
        billingCycle,
        returnUrl: `${getComfyPlatformBaseUrl()}/payment/success`,
        cancelUrl: `${getComfyPlatformBaseUrl()}/payment/failed`,
        confirmReactivation,
        prorationAt: previewData.value?.is_immediate
          ? previewData.value.proration_at
          : undefined,
        attemptStartedAt,
      }).finally(stopReleasing)

      if (response) {
        linkSubmittingJourneyToOperation(
          submittingJourney,
          response.billing_op_id,
        )
        trackWorkspaceCheckoutStarted({
          tier: 'team',
          cycle: billingCycle,
          checkoutType,
          billingOpId: response.billing_op_id,
          paymentIntentSource,
        })
      }
      await handleSubscribeResponse(
        response,
        {
          tier: 'team',
          cycle: billingCycle,
          checkoutType,
          attemptStartedAt,
        },
        true,
        mutationToken,
      )
      activeCheckoutAttemptStartedAt = undefined
    } catch (error) {
      if (
        hasErrorCode(error, 'REACTIVATION_CONFIRMATION_REQUIRED') &&
        (await isStillBlockedAfterPreviewRefresh(planSlug, {
          teamCreditStopId: stop.id,
        }))
      ) {
        return
      }
      trackSubscriptionFailure(
        {
          tier: 'team',
          cycle: billingCycle,
          checkoutType,
          attemptStartedAt: activeCheckoutAttemptStartedAt,
        },
        error,
      )
      activeCheckoutAttemptStartedAt = undefined
      if (await recoverOutstandingPayment(error)) return
      if (
        await refreshExpiredProrationQuote(error, planSlug, {
          teamCreditStopId: stop.id,
        })
      )
        return
      showSubscribeError(error)
    } finally {
      releaseSubmit(mutationToken)
    }
  }

  async function handleResubscribe() {
    if (!canReactivatePlan.value) return

    if (openHostedBillingTab('subscription', { source: paymentIntentSource })) {
      emit('close', false)
      return
    }

    const source = 'pricing_dialog' as const
    const startedAt = Date.now()
    const isWorkspaceResubscribe = shouldUseWorkspaceBilling.value

    telemetry?.trackResubscribeClicked({
      source,
      payment_intent_source: paymentIntentSource,
    })
    telemetry?.trackBillingEvent({
      operation: 'resubscribe',
      stage: 'started',
      outcome: 'pending',
      source,
      payment_intent_source: paymentIntentSource,
    })
    isResubscribing.value = true
    try {
      await resubscribe({ source })
      if (isWorkspaceResubscribe) {
        telemetry?.trackBillingEvent({
          operation: 'resubscribe',
          stage: 'succeeded',
          outcome: 'success',
          source,
          payment_intent_source: paymentIntentSource,
          duration_ms: Date.now() - startedAt,
        })
      }
      toast.success(t('subscription.resubscribeSuccess'), { duration: 5000 })
      emit('close', true)
    } catch (error) {
      telemetry?.trackBillingEvent({
        operation: 'resubscribe',
        stage: 'failed',
        outcome: 'failure',
        source,
        payment_intent_source: paymentIntentSource,
        failure_category: categorizeBillingApiError(error),
        ...(isWorkspaceResubscribe && {
          duration_ms: Date.now() - startedAt,
        }),
      })
      toast.error(t('g.error'), {
        description:
          getErrorMessage(error) ?? t('subscription.resubscribeFailed'),
      })
    } finally {
      isResubscribing.value = false
    }
  }

  return {
    checkoutStep,
    isLoadingPreview,
    loadingTier,
    isSubscribing,
    outstandingPaymentRefusals,
    isResubscribing,
    previewData,
    reactivationRequired,
    selectedTierKey,
    selectedTeamStop,
    selectedBillingCycle,
    activeCheckoutActionUrl,
    authenticationState,
    parkedCheckoutRecovery,
    isPolling,
    paymentCancelable,
    isCancelingPayment,
    cancelPaymentError,
    cancelPayment,
    isTeamCheckout,
    previewVariant,
    handleSubscribeClick,
    handleSubscribeTeamClick,
    handleBackToPricing,
    handleSuccessClose,
    handleAddCreditCard: handleSubscription,
    handleConfirmTransition: handleSubscription,
    handleTeamSubscribe: handleTeamSubscription,
    handleResubscribe,
  }
}
