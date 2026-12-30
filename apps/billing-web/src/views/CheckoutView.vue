<script setup lang="ts">
import type {
  BillingDeclineReason,
  BillingOperationState,
  SubscriptionCommandResult,
  WebReturnControl,
} from '@comfyorg/account-core/billing'
import {
  OPERATION_POLL_TIMING,
  awaitsHostedAction,
  declineDetailKey,
  validateActionUrl,
} from '@comfyorg/account-core/billing'
import {
  useBillingClient,
  useCheckout,
  usePaymentMethods,
  usePlans,
} from '@comfyorg/account-ui/billing'
import type { CheckoutPlan } from '@comfyorg/account-ui/billing/checkout'
import {
  CheckoutSubscribeConfirm,
  CheckoutTeamSuccess,
  CheckoutTransitionConfirm,
  formatQuoteMoney,
  isAnnualDuration,
} from '@comfyorg/account-ui/billing/checkout'
import type { StripePaymentPhase } from '@comfyorg/account-ui/billing/stripe'
import {
  buildBillingEntryUrl,
  buildReturnUrl,
} from '@comfyorg/billing-contract'
/**
 * The hosted checkout: the cloud app's embedded checkout steps
 * (`@comfyorg/account-ui/billing/checkout`) in the app's dialog frame, with
 * `commands.subscribe` behind them. The plan was chosen in the host app, so
 * every way out leads back there. A hosted continuation redirects this tab
 * and comes back on `/v1/result`.
 */
import { useEventListener, useTimeoutFn } from '@vueuse/core'
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { withinCancellationDeadline } from '@/checkout/cancellationDeadline'
import { quoteFailureEndingOf } from '@/checkout/checkoutJourney'
import type { PaymentChoice } from '@/checkout/checkoutRequest'
import {
  buildSubscribeRequest,
  paysOnOwnSite,
  teamCheckoutPlan,
  tierCheckoutPlan,
} from '@/checkout/checkoutRequest'
import { longDate } from '@/checkout/longDate'
import { createNamedSignup } from '@/checkout/namedSignup'
import { operationPlanLabel, operationPlanOf } from '@/checkout/operationPlan'
import { supportLinkWithCode } from '@/checkout/payVerdict'
import { promoRejectionOf } from '@/checkout/promoEntry'
import { taxRenewalTerms } from '@/checkout/subscriptionTax'
import {
  cancellationSettled,
  useUnsettledCancellation,
} from '@/checkout/unsettledCancellation'
import CheckoutFrame from '@/components/CheckoutFrame.vue'
import CheckoutRefusal from '@/components/CheckoutRefusal.vue'
import CheckoutTaxAlert from '@/components/CheckoutTaxAlert.vue'
import type { CheckoutToastItem } from '@/components/CheckoutToasts.vue'
import CheckoutToasts from '@/components/CheckoutToasts.vue'
import OperationPlanSummary from '@/components/OperationPlanSummary.vue'
import SignupRecoveryActions from '@/components/SignupRecoveryActions.vue'
import { useBilledWorkspace } from '@/composables/useBilledWorkspace'
import { useCheckoutCopy } from '@/composables/useCheckoutCopy'
import { useCheckoutJourney } from '@/composables/useCheckoutJourney'
import { useCheckoutTaxQuote } from '@/composables/useCheckoutTaxQuote'
import { useHostedCopy } from '@/composables/useHostedCopy'
import { BILLING_WEB_ENV } from '@/config/env'
import {
  awaitBillingWebStripeKey,
  useBillingWebStripeKey,
} from '@/config/stripeKey'
import { useBillingEntry } from '@/entry/billingEntry'
import { returnToHost } from '@/entry/returnToHost'
import { createDeferredStripeChallengePort } from '@/session/stripeChallengePort'
import { useWorkspaceInvites } from '@/session/workspaceInvites'
import {
  checkoutAttemptOf,
  createSubscriptionCheckoutTelemetry,
} from '@/telemetry/subscriptionCheckoutTelemetry'
import { reportReturnClicked } from '@/telemetry/webReturnTelemetry'

const { locale, t } = useI18n()
const { coded, refusal } = useHostedCopy()
const { copy, successCopy, inviteCopy, tierName } = useCheckoutCopy()
const invites = useWorkspaceInvites()
const { entry } = useBillingEntry()
const billedWorkspace = useBilledWorkspace()
const journey = useCheckoutJourney('embedded')
journey.enter()

const planSlug = computed(() => entry.value?.plan)
const teamCreditStopId = computed(() => entry.value?.teamCreditStopId)

const taxQuote = useCheckoutTaxQuote(() => billedWorkspace() ?? '')
const {
  ready: taxReady,
  failed: taxFailed,
  requiresAddress,
  preview,
  loading,
  failure,
  quote,
  reset: resetQuote,
} = taxQuote
const {
  methods,
  defaultMethod,
  loading: readingSavedMethods,
} = usePaymentMethods()
const { plans } = usePlans()

// Reactive: `stripeKey` still reflects a server key that resolves after this
// setup runs, instead of the fallback this ref started with.
const stripeKey = useBillingWebStripeKey()
const publishableKey = computed(() => stripeKey.value ?? '')

const { lifecycle, status, commands } = useBillingClient<
  'lifecycle' | 'status' | 'commands'
>(undefined)

/** A page handed to a hosted step or a method's own site has not been abandoned. */
const handedToHostedStep = ref(false)
const payingOnOwnSite = ref(false)

useEventListener(window, 'pageshow', (event) => {
  if (!event.persisted) return
  handedToHostedStep.value = false
  payingOnOwnSite.value = false
})

const checkout = useCheckout({
  openUrl: (url) => {
    handedToHostedStep.value = true
    window.location.assign(url)
  },
  navigationMode: 'redirect',
  // Deferred: reads the key at challenge time, not this setup's snapshot.
  challengePort: createDeferredStripeChallengePort(awaitBillingWebStripeKey),
})

const attempts = createSubscriptionCheckoutTelemetry({ ui: 'embedded' })

const quotedPlan = ref<string | undefined>()
const quotedTeamCreditStopId = ref<string | undefined>()
const quoteIsCurrent = ref(false)
const hasUnpricedPromoEdit = ref(false)
const needsTaxRefresh = ref(false)
const applyingPromotionCode = ref(false)
const submitFailure = ref<string | undefined>()
const inviteSkipped = ref<string | undefined>()
const inviteFailure = ref<string | undefined>()

let latestQuoteCall = 0

async function quotePlan(
  slug: string | undefined,
  stopId: string | undefined,
  promotionCode?: string,
  intent?: 'promotion',
) {
  quotedPlan.value = slug
  quotedTeamCreditStopId.value = stopId
  if (slug === undefined) return
  const call = ++latestQuoteCall
  const result = await quote(
    {
      planSlug: slug,
      ...(stopId === undefined ? {} : { teamCreditStopId: stopId }),
      ...(promotionCode ? { promotionCode } : {}),
    },
    intent,
  )
  if (call === latestQuoteCall) {
    if (result.status === 'ok') {
      quoteIsCurrent.value = true
      needsTaxRefresh.value = false
    }
    if (promotionCode === undefined) journey.quoted(result)
    else journey.promoQuoted(result, promotionCode)
    if (failure.value && !preview.value)
      journey.ended(quoteFailureEndingOf(failure.value), undefined)
  }
  return result
}

const namedSignup = createNamedSignup()

const namedRecovery = ref<'checking' | 'failed' | 'done'>('checking')

const awaitingRecoveredOperation = ref<string>()

function recoveryHasNotReachedCheckout(
  operation: BillingOperationState | undefined,
) {
  if (operation?.phase !== 'pending' || operation.kind !== 'subscription')
    return false
  const observed = checkout.operation.value
  return observed?.id !== operation.id || observed.phase !== 'pending'
}

function resolveUncertainCancellation(id: string | undefined) {
  if (!id || uncertainCancellationId.value !== id) return
  unsettledCancellation.clear(id)
  cancelPaymentError.value = undefined
}

function applySignupRecovery(
  operation: BillingOperationState | undefined,
  uncertainId: string | undefined,
) {
  awaitingRecoveredOperation.value = recoveryHasNotReachedCheckout(operation)
    ? operation?.id
    : undefined
  if (
    operation &&
    operation.id === uncertainId &&
    cancellationSettled(operation)
  )
    resolveUncertainCancellation(operation.id)
}

let recoveryGeneration = 0

async function recoverSignup(preferEntry = false) {
  const generation = ++recoveryGeneration
  const workspace = billedWorkspace()
  const namedId = entry.value?.operationId
  const uncertainId = uncertainCancellationId.value
  const recoveryId = preferEntry
    ? undefined
    : (uncertainId ?? awaitingRecoveredOperation.value)
  const checkingCancellation =
    uncertainId !== undefined && recoveryId === uncertainId
  const named =
    recoveryId === undefined
      ? namedSignup.recoverOptions(entry.value)
      : { operation: { id: recoveryId, kind: 'subscription' as const } }
  namedRecovery.value = 'checking'
  const result = await lifecycle
    .recover(
      named.operation === undefined
        ? named
        : checkingCancellation
          ? { ...named, includeSettled: true }
          : { ...named, includeSettled: true, preferWorkspacePending: true },
    )
    .catch(() => ({ status: 'error' as const }))
  if (
    generation !== recoveryGeneration ||
    workspace !== billedWorkspace() ||
    namedId !== entry.value?.operationId
  )
    return
  if (result.status === 'ok') {
    applySignupRecovery(result.value, uncertainId)
    if (
      checkingCancellation &&
      uncertainCancellationId.value === undefined &&
      result.value?.id !== namedId
    ) {
      await recoverSignup(true)
      return
    }
  }
  namedRecovery.value = result.status === 'error' ? 'failed' : 'done'
}

onMounted(() => {
  void recoverSignup()
  void quotePlan(planSlug.value, teamCreditStopId.value)
})

watch(
  () => entry.value?.operationId,
  () => {
    awaitingRecoveredOperation.value = undefined
    cancelPaymentError.value = undefined
    replacementOperationId.value = undefined
    void recoverSignup(true)
  },
)

// The route record is shared, so arriving with a different plan (or, for a
// team plan, a different credit stop) reuses the view. A payment in flight
// outranks the new link — repricing under it would show one plan's summary
// beside another plan's steps — but that deferral has to be made good the
// moment the operation is dismissed, or the form returns pricing what the
// customer left. Watching the operation is what closes that gap;
// `quotedPlan`/`quotedTeamCreditStopId` are what tell the two apart.
watch(
  [planSlug, teamCreditStopId, () => checkout.operation.value !== undefined],
  ([slug, stopId, busy]) => {
    if (
      busy ||
      (slug === quotedPlan.value && stopId === quotedTeamCreditStopId.value)
    ) {
      return
    }
    resetQuote()
    void quotePlan(slug, stopId)
  },
)

watch(preview, (priced) => {
  submitFailure.value = undefined
  if (!priced) hasUnpricedPromoEdit.value = false
})

async function applyPromotionCode(code: string) {
  applyingPromotionCode.value = true
  submitFailure.value = undefined
  hasUnpricedPromoEdit.value =
    code.trim() !== (preview.value?.promotion_code ?? '')
  const result = await quotePlan(
    planSlug.value,
    teamCreditStopId.value,
    code.trim(),
    'promotion',
  )
  applyingPromotionCode.value = false
  if (!result) return
  if (result.status === 'error') submitFailure.value = refusal(result)
  if (result.status === 'ok' || promoRejectionOf(result) === 'invalid')
    hasUnpricedPromoEdit.value = false
}

/**
 * The saved method the server marks default is preselected, as in the app;
 * choosing "Add new payment method" (or Change) swaps in the card form.
 */
const chosenSavedMethodId = ref<string | null>(null)
const collectingNewPaymentMethod = ref(false)

const selectedSavedMethodId = computed(() => {
  if (collectingNewPaymentMethod.value) return null
  const chosen = chosenSavedMethodId.value
  return methods.value?.some(({ id }) => id === chosen)
    ? chosen
    : (defaultMethod.value?.id ?? null)
})

function selectSavedMethod(id: string | null) {
  collectingNewPaymentMethod.value = id === null
  chosenSavedMethodId.value = id
}

const savedMethodsForConfirm = computed(() =>
  collectingNewPaymentMethod.value || !selectedSavedMethodId.value
    ? []
    : (methods.value ?? []),
)

/**
 * A plan change on an existing subscription charges its saved default
 * payment method server-side and never accepts a new one; only a genuine new
 * subscription takes a card or a saved-method choice (#18684).
 */
const isNewSubscription = computed(
  () => preview.value?.transition_type === 'new_subscription',
)

const checkoutPlan = computed<CheckoutPlan | undefined>(() => {
  const quoted = preview.value
  if (!quoted) return undefined
  const stopId = teamCreditStopId.value
  return stopId === undefined
    ? tierCheckoutPlan(quoted, tierName(quoted.new_plan.tier))
    : teamCheckoutPlan(
        quoted,
        plans.value?.team_credit_stops,
        stopId,
        t('checkout.teamPlanName'),
      )
})

const currentPlanName = computed(() => {
  const tier = preview.value?.current_plan?.tier
  if (!tier) return ''
  return tier === 'TEAM' ? t('checkout.teamPlanName') : tierName(tier)
})

const billingCycle = computed(() =>
  isAnnualDuration(preview.value?.new_plan.duration) ? 'yearly' : 'monthly',
)

function declineDetail(reason: BillingDeclineReason): string {
  return t(`checkout.operation.${declineDetailKey(reason)}`)
}

/**
 * The app keeps the confirm on screen through a payment and reports how it
 * ended: a verification that failed in this tab as the confirm's inline
 * notice, a settlement the server holds as its reconciliation notice, and a
 * decline or a timeout as an error toast, after which the confirm is usable
 * again.
 */
const pendingOperation = computed(() => {
  const operation = checkout.operation.value
  return operation?.phase === 'pending' ? operation : undefined
})

const authenticationState = computed(() => {
  const operation = pendingOperation.value
  if (!operation) return null
  if (operation.challenge?.status === 'failed') return 'failed_retryable'
  return operation.authenticationState ?? null
})

/** The app's payment-progress toast: shown while the payment is pending. */
const operationToast = computed(() => {
  const operation = pendingOperation.value
  if (!operation) return undefined
  return awaitsHostedAction(operation)
    ? {
        severity: 'warn' as const,
        summary: t('checkout.operation.subscriptionActionRequired'),
      }
    : {
        severity: 'info' as const,
        summary: t('checkout.operation.subscriptionProcessing'),
      }
})

const actionUrl = computed(() =>
  handedToHostedStep.value || payingOnOwnSite.value
    ? null
    : (validateActionUrl(pendingOperation.value?.actionUrl) ?? null),
)

const parkedCheckoutRecovery = computed(
  () => pendingOperation.value?.serverPhase === 'awaiting_payment_method',
)

const authenticationError = computed(() =>
  authenticationState.value === 'failed_retryable'
    ? declineDetail(
        pendingOperation.value?.declineReason ?? 'authentication_failed',
      )
    : null,
)

/**
 * The app's busy rule: a pending payment holds the confirm unless it waits
 * on the customer, and an in-page challenge holds it until it settles.
 */
const canReuseParkedCheckout = computed(
  () =>
    parkedCheckoutRecovery.value &&
    !actionUrl.value &&
    (!pendingOperation.value?.declineReason ||
      (Boolean(preview.value) && !isNewSubscription.value)),
)

const operationHoldsConfirm = computed(() => {
  const operation = pendingOperation.value
  if (!operation) return false
  if (operation.challenge?.status === 'in_progress') return true
  if (canReuseParkedCheckout.value) return false
  if (operation.declineReason && (!preview.value || isNewSubscription.value))
    return true
  return (
    authenticationState.value !== 'failed_retryable' &&
    authenticationState.value !== 'requires_action'
  )
})

/**
 * Offered only on the server's `cancelable`; the cancel wakes the lifecycle,
 * whose re-read settles the operation through the failed path above.
 */
const paymentCancelable = computed(
  () => pendingOperation.value?.cancelable === true,
)
const CANCEL_REFUSAL_COPY = {
  NOT_CANCELABLE: 'checkout.preview.cancelPaymentNotCancelable',
  PAYMENT_IN_FLIGHT: 'checkout.preview.cancelPaymentInFlight',
} as const
const cancelingOperationId = ref<string>()
const cancelingPayment = computed(
  () => cancelingOperationId.value !== undefined,
)
const cancelPaymentError = ref<string>()
const unsettledCancellation = useUnsettledCancellation(billedWorkspace())
const uncertainCancellationId = unsettledCancellation.operationId
const replacementOperationId = ref<string>()
const CANCEL_READS = 10
let cancelGeneration = 0
let disposed = false

onScopeDispose(() => {
  disposed = true
  recoveryGeneration++
  cancelingOperationId.value = undefined
})

async function cancelPayment() {
  const operationId = pendingOperation.value?.id
  if (
    operationId === undefined ||
    !paymentCancelable.value ||
    cancelingPayment.value
  )
    return
  const generation = ++cancelGeneration
  const current = () =>
    generation === cancelGeneration &&
    cancelingOperationId.value === operationId
  cancelingOperationId.value = operationId
  unsettledCancellation.remember(operationId)
  cancelPaymentError.value = undefined
  const answer = await withinCancellationDeadline(async (signal) => {
    const result = await commands
      .cancelOperation(operationId, signal)
      .catch(() => ({
        status: 'error' as const,
        code: 'REQUEST_FAILED' as const,
      }))
    if (signal.aborted || !current()) return
    if (result.status === 'error')
      cancelPaymentError.value = t('checkout.preview.cancelPaymentFailed')
    if (result.status === 'cancel_requested' || result.status === 'error')
      await pollCancellation(operationId, current, signal)
    return result
  })
  if (!current()) return
  cancelingOperationId.value = undefined
  if (answer?.status === 'canceled' || answer?.status === 'not_canceled') {
    resolveUncertainCancellation(operationId)
    if (answer.status === 'not_canceled')
      cancelPaymentError.value = t(CANCEL_REFUSAL_COPY[answer.code])
  } else {
    cancelPaymentError.value = t('checkout.preview.cancelPaymentFailed')
  }
}

/** The app keeps a closed progress toast closed until the operation's state changes. */
const operationToastKey = computed(() =>
  operationToast.value
    ? `${pendingOperation.value?.id}:${operationToast.value.severity}`
    : undefined,
)
const dismissedOperationToast = ref<string>()

const reconciliationOperationId = computed(() => {
  const operation = checkout.operation.value
  if (
    operation?.phase === 'reconciliation_needed' ||
    (operation?.phase === 'failed' &&
      operation.recoveryAction === 'contact_support')
  )
    return operation.id
  return null
})

async function pollCancellation(
  id: string,
  current: () => boolean,
  signal: AbortSignal,
) {
  const isCurrent = () => !signal.aborted && current()
  for (let attempt = 0; attempt < CANCEL_READS && isCurrent(); attempt++) {
    await new Promise((resolve) =>
      setTimeout(resolve, OPERATION_POLL_TIMING.initialMs),
    )
    if (!isCurrent()) return
    const result = await lifecycle
      .recover({
        includeSettled: true,
        operation: { id, kind: 'subscription' },
        signal,
      })
      .catch(() => undefined)
    if (!isCurrent()) return
    if (result?.status !== 'ok') continue
    if (result.value === undefined) return
    observeCancellation(result.value)
  }
}

function failedPayment(
  operation: Extract<BillingOperationState, { phase: 'failed' }>,
) {
  cancelPaymentError.value = undefined
  submitFailure.value = declineDetail(operation.declineReason)
  if (reconciliationOperationId.value !== null) return
  if (
    operation.retryable &&
    operation.recoveryAction === 'replace_payment_method'
  )
    replacementOperationId.value = operation.id
  checkout.reset()
}

function observeCancellation(operation: BillingOperationState) {
  if (cancellationSettled(operation)) resolveUncertainCancellation(operation.id)
  if (
    operation.id !== cancelingOperationId.value ||
    operation.phase === 'pending'
  )
    return false
  cancelingOperationId.value = undefined
  cancelPaymentError.value = undefined
  if (!cancellationSettled(operation)) {
    cancelPaymentError.value = t('checkout.preview.cancelPaymentFailed')
    return true
  }
  return false
}

watch(checkout.operation, (operation) => {
  if (!operation) return
  if (
    operation.id === awaitingRecoveredOperation.value &&
    (operation.phase === 'pending' || cancellationSettled(operation))
  ) {
    awaitingRecoveredOperation.value = undefined
  }
  journey.operationIssued(operation.id)
  if (observeCancellation(operation)) return
  switch (operation.phase) {
    case 'failed':
      failedPayment(operation)
      break
    case 'timed_out':
      submitFailure.value = t('checkout.operation.subscriptionTimeout')
      checkout.reset()
      break
    case 'pending':
      if (!operation.declineReason) break
      submitFailure.value = declineDetail(operation.declineReason)
  }
})

/**
 * The operation this page found rather than issued: one the lifecycle held
 * before this page's own subscribe was in flight. Pay joins it, never replaces
 * it, so it keeps that provenance to the end.
 */
const recoveredOperationId = ref<string>()
watch(
  () => checkout.operation.value?.id,
  (id) => {
    if (id !== undefined && !checkout.submitting.value)
      recoveredOperationId.value = id
  },
  { immediate: true, flush: 'sync' },
)

/** A recovered payment is summarized by the plan the server reports for it, never the link's. */
const recoveredPlan = computed(() => {
  const operation = checkout.operation.value
  if (operation === undefined || operation.id !== recoveredOperationId.value)
    return undefined
  if (operation.phase !== 'pending' && operation.phase !== 'succeeded')
    return undefined
  const plan = operationPlanOf(operation)
  return {
    label:
      plan &&
      operationPlanLabel(plan, {
        t,
        tierName: (tier) => coded('tier', tier),
        locale: locale.value,
      }),
  }
})

const succeeded = computed(() => checkout.projection.value.step === 'success')

/**
 * The seats the success step's team invite counts against, read once the
 * subscribe settles and again after invites are sent, as the app refreshes
 * its billing status.
 */
const seats = ref<{ max: number | null; occupied: number | null }>({
  max: null,
  occupied: null,
})

async function readSeats() {
  const result = await status.read()
  if (result.status !== 'ok') return
  seats.value = {
    max: result.value.status.max_seats,
    occupied: result.value.status.occupied_seats,
  }
}

watch(succeeded, (done) => {
  if (done) void readSeats()
})

/**
 * As in the app, a subscribe the server had to take a payment for (or one
 * this tab recovered mid-payment) announces its success for five seconds.
 */
const SUCCESS_TOAST_LIFE_MS = 5000
const {
  isPending: successToastShown,
  start: showSuccessToast,
  stop: dismissSuccessToast,
} = useTimeoutFn(() => {}, SUCCESS_TOAST_LIFE_MS, { immediate: false })

const announcedSuccess = ref<string>()
watch(
  () => [succeeded.value, checkout.submitting.value] as const,
  ([settled, submitting]) => {
    const id = checkout.projection.value.operationId
    if (!settled || submitting || id === announcedSuccess.value) return
    announcedSuccess.value = id
    const result = checkout.result.value
    journey.ended('success', result?.status === 'ok' ? 'started' : 'followed')
    const tookPayment =
      result?.status !== 'ok' || result.value.issuedStatus !== 'subscribed'
    if (tookPayment) showSuccessToast()
  },
)

const toasts = computed(() => {
  const shown: CheckoutToastItem[] = []
  const operation = operationToast.value
  if (operation && operationToastKey.value !== dismissedOperationToast.value)
    shown.push({ key: 'operation', variant: 'operation', ...operation })
  if (submitFailure.value)
    shown.push({
      key: 'failure',
      severity: 'error',
      summary: t('checkout.error'),
      detail: submitFailure.value,
    })
  if (inviteSkipped.value)
    shown.push({
      key: 'invite-skipped',
      severity: 'warn',
      summary: inviteSkipped.value,
    })
  if (inviteFailure.value)
    shown.push({
      key: 'invite',
      severity: 'error',
      summary: inviteFailure.value,
    })
  if (successToastShown.value)
    shown.push({
      key: 'success',
      severity: 'success',
      summary: t('checkout.operation.subscriptionSuccess'),
    })
  return shown
})

function clearInviteMessages() {
  inviteSkipped.value = undefined
  inviteFailure.value = undefined
}

function closeToast(key: string) {
  if (key === 'operation')
    dismissedOperationToast.value = operationToastKey.value
  if (key === 'failure') submitFailure.value = undefined
  if (key === 'invite-skipped') inviteSkipped.value = undefined
  if (key === 'invite') inviteFailure.value = undefined
  if (key === 'success') dismissSuccessToast()
}

const paying = computed(
  () =>
    namedRecovery.value !== 'done' ||
    cancelingPayment.value ||
    uncertainCancellationId.value !== undefined ||
    awaitingRecoveredOperation.value !== undefined ||
    (checkout.submitting.value && !pendingOperation.value) ||
    (operationHoldsConfirm.value && !succeeded.value),
)

const canReplacePayment = computed(
  () =>
    Boolean(replacementOperationId.value) && !collectingNewPaymentMethod.value,
)
const showCancelPayment = computed(
  () =>
    isNewSubscription.value &&
    (paymentCancelable.value || cancelingPayment.value),
)
const canRetryRecovery = computed(
  () =>
    namedRecovery.value !== 'checking' &&
    !cancelingPayment.value &&
    (namedRecovery.value === 'failed' ||
      uncertainCancellationId.value !== undefined ||
      awaitingRecoveredOperation.value !== undefined),
)

const showSignupRecovery = computed(
  () => !succeeded.value && (isNewSubscription.value || canRetryRecovery.value),
)

const heldDecline = computed(
  () => operationHoldsConfirm.value && pendingOperation.value?.declineReason,
)

const signupSupportUrl = computed(() => {
  const id =
    reconciliationOperationId.value ??
    cancelingOperationId.value ??
    uncertainCancellationId.value ??
    awaitingRecoveredOperation.value
  if (id) return supportLinkWithCode(id)
  if (namedRecovery.value === 'failed')
    return supportLinkWithCode(entry.value?.operationId)
  if (actionUrl.value) return undefined
  return authenticationError.value || heldDecline.value
    ? supportLinkWithCode(pendingOperation.value?.id)
    : undefined
})

const frameStep = computed(() => {
  if (succeeded.value) return isNewSubscription.value ? 'success' : 'fit'
  return isNewSubscription.value && savedMethodsForConfirm.value.length === 0
    ? 'payment'
    : 'confirm'
})

const awaitingSavedMethods = computed(
  () => isNewSubscription.value && readingSavedMethods.value,
)
const quoting = computed(
  () =>
    (loading.value && preview.value === undefined) ||
    awaitingSavedMethods.value,
)

const returnLink = computed(() => {
  const arrival = entry.value
  if (!arrival) return undefined
  const url = buildReturnUrl({
    target: arrival.returnTo,
    environment: BILLING_WEB_ENV,
    workspace: billedWorkspace(),
    result: succeeded.value ? 'success' : undefined,
    reference: checkout.projection.value.operationId,
  })
  return url?.href
})

/** Where a hosted payment step sends the customer back: this origin, same request. */
function resultUrl(): string | undefined {
  const arrival = entry.value
  if (!arrival) return undefined
  const workspaceId = billedWorkspace()
  const built = buildBillingEntryUrl({
    billingOrigin: window.location.origin,
    intent: 'result',
    product: arrival.product,
    returnTo: arrival.returnTo,
    ...(arrival.plan === undefined ? {} : { plan: arrival.plan }),
    ...(arrival.teamCreditStopId === undefined
      ? {}
      : { teamCreditStopId: arrival.teamCreditStopId }),
    ...(workspaceId === undefined ? {} : { workspaceId }),
  })
  return built.status === 'ok' ? built.url.href : undefined
}

function selectedRailOf(choice: PaymentChoice) {
  if (choice.confirmationToken !== undefined) return 'new'
  return choice.savedPaymentMethodId !== undefined ? 'saved' : 'on_file'
}

/** The chosen method's type: the form names a new one, and a saved one is read from the loaded methods. */
function methodTypeOf(choice: PaymentChoice): string | undefined {
  return (
    choice.methodType ??
    methods.value?.find(({ id }) => id === choice.savedPaymentMethodId)?.type
  )
}

const taxFormFailed = ref(false)
watch([requiresAddress, planSlug, teamCreditStopId, billedWorkspace], () => {
  taxFormFailed.value = false
})

const tax = computed(() => {
  const quote = preview.value
  if (!requiresAddress.value || !quote) return undefined
  return {
    label: t('checkout.fullPage.summary.tax'),
    formFailed: taxFormFailed.value,
    subtotal: t('checkout.fullPage.summary.subtotal'),
    renewalTerms: taxReady.value
      ? taxRenewalTerms({
          quote,
          t,
          money: (cents) =>
            formatQuoteMoney(cents, quote.currency, locale.value),
          date: (iso) => longDate(iso, locale.value),
        })
      : undefined,
    pending: taxReady.value
      ? undefined
      : t('checkout.fullPage.summary.taxPending'),
  }
})

const canRefreshAddress = computed(
  () =>
    taxQuote.address.value &&
    !taxReady.value &&
    !paying.value &&
    !applyingPromotionCode.value &&
    !(loading.value && taxFailed.value),
)

async function refreshAppliedPromo(
  code: string | undefined,
  request: (code?: string) => ReturnType<typeof quotePlan>,
) {
  const address = taxQuote.address.value
  const isCurrent = () =>
    !disposed && (!requiresAddress.value || taxQuote.address.value === address)
  const priced = await request(code)
  if (!isCurrent()) return
  if (
    !code ||
    priced?.status !== 'error' ||
    promoRejectionOf(priced) !== 'invalid'
  )
    return priced
  const replacement = await request()
  if (!isCurrent()) return
  if (replacement?.status === 'ok')
    submitFailure.value = t('checkout.fullPage.outcome.promo_expired.body', {
      code,
    })
  return replacement
}

async function requoteAddress() {
  const plan = planSlug.value
  if (!plan || !canRefreshAddress.value) return
  const refreshed = await refreshAppliedPromo(
    preview.value?.promotion_code,
    (promotionCode) =>
      quote({
        planSlug: plan,
        teamCreditStopId: teamCreditStopId.value,
        ...(promotionCode ? { promotionCode } : {}),
      }),
  )
  if (refreshed?.status === 'ok' && needsTaxRefresh.value) {
    quoteIsCurrent.value = true
    needsTaxRefresh.value = false
  }
}

function changeBillingAddress(address: Parameters<typeof taxQuote.change>[0]) {
  taxQuote.change(address, () => void requoteAddress())
}

function onPaymentPhase(phase: StripePaymentPhase) {
  journey.track(phase)
  if (phase.phase !== 'payment_element_failed' || !requiresAddress.value) return
  taxFormFailed.value = true
  changeBillingAddress(undefined)
}

function refreshPlanQuote(promotionCode?: string) {
  return refreshAppliedPromo(promotionCode, (code) =>
    quotePlan(planSlug.value, teamCreditStopId.value, code),
  )
}

async function retryTaxForm() {
  if (paying.value || applyingPromotionCode.value || loading.value) return
  if (taxFormFailed.value) {
    taxFormFailed.value = false
    return
  }
  changeBillingAddress(undefined)
  await refreshPlanQuote(preview.value?.promotion_code)
}

watch([paying, applyingPromotionCode], () => {
  if (!loading.value && !taxFailed.value) void requoteAddress()
})

const refusalMessage = computed(() =>
  failure.value ? refusal(failure.value) : undefined,
)
const checkoutRefused = computed(
  () => (failure.value && !preview.value) || preview.value?.allowed === false,
)
const canResumeWithoutAddress = computed(
  () => parkedCheckoutRecovery.value && !requiresAddress.value,
)
const canRetryTransitionTax = computed(
  () =>
    requiresAddress.value &&
    !taxReady.value &&
    !loading.value &&
    !paying.value &&
    !applyingPromotionCode.value,
)
const currentSubscriptionQuote = computed(
  () =>
    quoteIsCurrent.value &&
    !hasUnpricedPromoEdit.value &&
    taxReady.value &&
    !taxFormFailed.value,
)
const canPay = computed(
  () =>
    !loading.value &&
    currentSubscriptionQuote.value &&
    preview.value?.allowed === true &&
    !paying.value &&
    reconciliationOperationId.value === null &&
    !(isNewSubscription.value && actionUrl.value !== null),
)

async function pay(choice: PaymentChoice) {
  const quoted = preview.value
  const slug = planSlug.value
  if (slug === undefined || !quoted || !canPay.value) return
  replacementOperationId.value = undefined
  cancelPaymentError.value = undefined
  submitFailure.value = undefined
  const methodType = methodTypeOf(choice)
  journey.methodSelected(selectedRailOf(choice), methodType)
  const press = journey.submitted()
  const workspace = billedWorkspace()
  payingOnOwnSite.value = paysOnOwnSite(methodType)
  namedSignup.replaced(entry.value)
  let result: SubscriptionCommandResult
  try {
    result = await attempts.run(checkoutAttemptOf(quoted, entry.value), () =>
      checkout.subscribe(
        buildSubscribeRequest(
          {
            planSlug: slug,
            teamCreditStopId: teamCreditStopId.value,
            returnUrl: resultUrl(),
          },
          quoted,
          choice,
        ),
      ),
    )
  } finally {
    payingOnOwnSite.value = false
    journey.submitSettled(press)
  }
  if (disposed || billedWorkspace() !== workspace || result.status === 'ok')
    return
  if (
    result.code === 'REACTIVATION_CONFIRMATION_REQUIRED' ||
    result.code === 'QUOTE_STALE'
  ) {
    return refreshAfterRefusal(result.code, quoted.promotion_code)
  }
  submitFailure.value = refusal(result)
}

async function refreshAfterRefusal(
  reason: 'REACTIVATION_CONFIRMATION_REQUIRED' | 'QUOTE_STALE',
  promotionCode?: string,
) {
  quoteIsCurrent.value = false
  needsTaxRefresh.value = requiresAddress.value
  const requoted = await refreshPlanQuote(
    requiresAddress.value ? promotionCode : undefined,
  )
  if (!requoted) return
  if (requoted.status !== 'ok')
    submitFailure.value = coded('failure', 'QUOTE_REFRESH_FAILED')
  else if (reason === 'QUOTE_STALE' && !submitFailure.value)
    submitFailure.value = coded('failure', 'QUOTE_STALE')
}

function payWithoutCard() {
  void pay(
    isNewSubscription.value && selectedSavedMethodId.value
      ? { savedPaymentMethodId: selectedSavedMethodId.value }
      : {},
  )
}

function leaveForHost(control: WebReturnControl) {
  const href = returnLink.value
  if (href === undefined) return
  reportReturnClicked(control)
  if (control !== 'success_close') journey.abandoned(control)
  returnToHost(href)
}

useEventListener(window, 'pagehide', () => {
  if (!handedToHostedStep.value && !payingOnOwnSite.value)
    journey.abandoned('page_exit')
})
</script>

<template>
  <main
    class="fixed inset-0 overflow-auto bg-charcoal-950 px-4 py-6 font-inter sm:px-6 sm:py-10"
  >
    <section
      class="mx-auto flex min-h-full max-w-7xl flex-col items-center justify-center gap-4"
    >
      <p v-if="quoting" class="m-0 text-sm text-muted-foreground">
        {{ t('hosted.loading') }}
      </p>
      <CheckoutRefusal
        v-else-if="checkoutRefused"
        :message="refusalMessage"
        :can-return="Boolean(returnLink)"
        @back="leaveForHost('back')"
      />
      <template v-else-if="preview && checkoutPlan">
        <CheckoutFrame
          :step="frameStep"
          :close-label="t('checkout.close')"
          @close="leaveForHost('close')"
        >
          <CheckoutTeamSuccess
            v-if="succeeded"
            :plan="checkoutPlan"
            :copy="successCopy"
            :invite-copy="inviteCopy"
            :locale
            :preview-data="preview"
            :billing-cycle
            :dark-surface="isNewSubscription"
            :max-seats="seats.max"
            :occupied-seats="seats.occupied"
            :plan-replaced="recoveredPlan !== undefined"
            :invites
            @invited="readSeats"
            @sending="clearInviteMessages"
            @invites-skipped="inviteSkipped = $event"
            @invites-failed="inviteFailure = $event"
            @close="leaveForHost('success_close')"
          >
            <template #plan>
              <OperationPlanSummary
                class="mt-4 w-full rounded-xl bg-secondary p-4"
                :recovered="recoveredPlan"
              />
            </template>
          </CheckoutTeamSuccess>
          <CheckoutSubscribeConfirm
            v-else-if="isNewSubscription"
            :selected-saved-method-id="selectedSavedMethodId"
            :plan="checkoutPlan"
            :copy
            :locale
            :publishable-key
            :billing-cycle
            :is-loading="paying"
            :preview-data="preview"
            :use-payment-element="true"
            :saved-methods="savedMethodsForConfirm"
            :action-url
            :authentication-state
            :authentication-error
            :reconciliation-operation-id
            :parked-checkout-recovery="canResumeWithoutAddress"
            :tax
            :quote-is-current="currentSubscriptionQuote"
            :is-applying-promotion-code="applyingPromotionCode"
            :embedded-checkout-enabled="true"
            :summary-replaced="recoveredPlan !== undefined"
            @billing-address-change="changeBillingAddress"
            @update:selected-saved-method-id="selectSavedMethod"
            @change-payment-method="selectSavedMethod(null)"
            @add-credit-card="payWithoutCard"
            @confirm-payment="
              (token, methodType) =>
                pay({ confirmationToken: token, methodType })
            "
            @apply-promotion-code="applyPromotionCode"
            @invalidate-quote="hasUnpricedPromoEdit = true"
            @restore-quote="hasUnpricedPromoEdit = false"
            @payment-phase="onPaymentPhase"
            @back="leaveForHost('back')"
          >
            <template #payment-unavailable>
              <CheckoutTaxAlert
                :message="copy.payment.unavailable"
                @retry="retryTaxForm"
              />
            </template>
            <template #before-payment>
              <CheckoutTaxAlert :visible="taxFailed" @retry="requoteAddress" />
            </template>
            <template #summary>
              <OperationPlanSummary :recovered="recoveredPlan" />
            </template>
          </CheckoutSubscribeConfirm>
          <CheckoutTransitionConfirm
            v-else
            :preview-data="preview"
            :plan="checkoutPlan"
            :current-plan-name
            :copy
            :locale
            :subscription-loaded="true"
            :is-loading="paying"
            :action-url
            :authentication-state
            :authentication-error
            :reconciliation-operation-id
            :quote-is-current="currentSubscriptionQuote"
            :is-applying-promotion-code="applyingPromotionCode"
            :embedded-checkout-enabled="true"
            :summary-replaced="recoveredPlan !== undefined"
            :payment-cancelable
            :canceling-payment
            :cancel-payment-error
            @cancel-payment="cancelPayment"
            @confirm="pay({ confirmReactivation: $event })"
            @apply-promotion-code="applyPromotionCode"
            @invalidate-quote="hasUnpricedPromoEdit = true"
            @restore-quote="hasUnpricedPromoEdit = false"
            @back="leaveForHost('back')"
          >
            <template #summary>
              <OperationPlanSummary :recovered="recoveredPlan" />
            </template>
            <template #notice>
              <CheckoutTaxAlert
                :visible="canRetryTransitionTax"
                :message="t('checkout.fullPage.summary.taxAddressRequired')"
                @retry="refreshPlanQuote(preview.promotion_code)"
              />
            </template>
          </CheckoutTransitionConfirm>
        </CheckoutFrame>
        <SignupRecoveryActions
          v-if="showSignupRecovery"
          :can-replace="canReplacePayment"
          :show-cancel="showCancelPayment"
          :canceling-payment
          :cancel-payment-error
          :can-retry-recovery
          :support-url="signupSupportUrl"
          @retry-recovery="recoverSignup"
          @replace="selectSavedMethod(null)"
          @cancel="cancelPayment"
        />
      </template>
    </section>
    <CheckoutToasts
      :toasts
      :close-label="t('checkout.close')"
      @close="closeToast"
    />
  </main>
</template>
