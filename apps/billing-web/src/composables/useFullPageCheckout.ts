import type { StripeAddressElementChangeEvent } from '@stripe/stripe-js'
import {
  tryOnScopeDispose,
  useEventListener,
  useIntervalFn,
} from '@vueuse/core'
import { computed, nextTick, shallowReadonly, shallowRef, watch } from 'vue'

import {
  useBillingClient,
  useCheckout,
  usePaymentMethods,
} from '@comfyorg/account-ui/billing'
import type { StripePaymentPhase } from '@comfyorg/account-ui/billing/stripe'
import type {
  BillingOperationState,
  BillingResult,
  CancelOperationResult,
  CapabilitiesSnapshot,
  SubscribeInput,
  SubscriptionCommandFailure,
  SubscriptionCommandResult,
  SubscriptionPreview,
} from '@comfyorg/account-core/billing'
import {
  OPERATION_POLL_TIMING,
  matchesServerCode,
  unwrapServerCode,
} from '@comfyorg/account-core/billing'
import type { BillingEntry } from '@comfyorg/billing-contract'

import type {
  CheckoutPage,
  CheckoutPageEvent,
  PaymentTab,
  SavedArrival,
  ServerRefusal,
} from '@/checkout/checkoutPage'
import {
  RESOLVING,
  UNREADABLE_LINK,
  abandonedChallengeOf,
  awaitingServer,
  cancelTarget,
  challengeToReopen,
  isCancelAsked,
  isLocked,
  cancelingOperationId,
  isParked,
  needsConsent,
  railAcceptsPay,
  reduceCheckoutPage,
} from '@/checkout/checkoutPage'
import { createNamedSignup } from '@/checkout/namedSignup'
import { withinCancellationDeadline } from '@/checkout/cancellationDeadline'
import {
  cancellationSettled,
  useUnsettledCancellation,
} from '@/checkout/unsettledCancellation'
import { methodKindOf } from '@/checkout/checkoutJourney'
import { endingOf } from '@/checkout/endingScreen'
import { platformPlansUrl } from '@/checkout/platformLinks'
import { createOperationChannel } from '@/checkout/operationChannel'
import {
  createAutoApplyClaim,
  autoAppliesCode,
} from '@/checkout/promoAutoApply'
import type { PromoRemoval } from '@/checkout/promoMemory'
import { promoEntryLive, promoRejectionOf } from '@/checkout/promoEntry'
import {
  checkoutIdentity,
  createPromoMemory,
  createPromoRemoval,
} from '@/checkout/promoMemory'
import type { PayVerdict } from '@/checkout/payVerdict'
import {
  outcomeFor,
  payVerdictOf,
  reconciledEvent,
} from '@/checkout/payVerdict'
import {
  buildSubscribeRequest,
  checkoutReturnUrl,
} from '@/checkout/subscribeRequest'
import { requiresSubscriptionTax } from '@/checkout/subscriptionTax'
import { acceptsPromoCode } from '@/checkout/summaryLedger'
import { useBilledWorkspace } from '@/composables/useBilledWorkspace'
import { useCheckoutExit } from '@/composables/useCheckoutExit'
import { useCheckoutTaxQuote } from '@/composables/useCheckoutTaxQuote'
import { useCheckoutJourney } from '@/composables/useCheckoutJourney'
import { useCheckoutPromo } from '@/composables/useCheckoutPromo'
import {
  awaitPlanChangeCardChoice,
  awaitServedPromotion,
} from '@/config/checkoutUi'
import type { ServedPromotion } from '@/config/checkoutUi'
import { awaitBillingWebStripeKey } from '@/config/stripeKey'
import { useBillingEntry } from '@/entry/billingEntry'
import type { BillingEntryState } from '@/entry/billingEntry'
import { useBilledScope } from '@/session/billingWebAuth'
import { createDeferredStripeChallengePort } from '@/session/stripeChallengePort'
import {
  checkoutAttemptOf,
  createSubscriptionCheckoutTelemetry,
} from '@/telemetry/subscriptionCheckoutTelemetry'
import { reportBillingWebError } from '@/telemetry/rum'

/**
 * What Pay charges: a new method's token, a saved method, or the method on
 * file. `methodType` is the provider's type (`card`, `alipay`, …); any
 * non-card type finishes paying on its own site.
 */
export type PayChoice =
  | { readonly confirmationToken: string; readonly methodType: string }
  | { readonly savedMethodId: string; readonly methodType: string }
  | undefined

const CARD_METHOD_TYPE = 'card'

/** How often, and how many times, a cancel the server has not settled is asked again. */
const CANCEL_REASK_MS = OPERATION_POLL_TIMING.initialMs
const CANCEL_ASKS = 10

function selectedRailOf(choice: PayChoice) {
  if (choice === undefined) return 'on_file'
  return 'confirmationToken' in choice ? 'new' : 'saved'
}

/** The method's type when it authenticates away from this page, else nothing. */
function redirectMethodOf(choice: PayChoice): string | undefined {
  if (choice === undefined || choice.methodType === CARD_METHOD_TYPE)
    return undefined
  return choice.methodType
}

type PlannedEntry = BillingEntry & { plan: string }

/** What the quote answers for a plan slug the catalog does not have. */
const UNKNOWN_PLAN_SERVER_CODE = 'INVALID_PLAN'

const RATE_LIMITED = 429

/** The status the server answered a failed read with, when it answered. */
function withHttpStatus(failure: object) {
  return 'httpStatus' in failure && typeof failure.httpStatus === 'number'
    ? { httpStatus: failure.httpStatus }
    : {}
}

/**
 * A quote the server refused in its own words: a 4xx carrying its code. A
 * 5xx, a rate limit, or a request that never reached it is a quote it could
 * not give, which Try again can still get.
 */
function refusalOf(
  failure: SubscriptionCommandFailure,
): ServerRefusal | undefined {
  if (!('serverCode' in failure) || failure.serverCode === undefined)
    return undefined
  const { httpStatus, serverMessage } = failure
  if (
    httpStatus === undefined ||
    httpStatus < 400 ||
    httpStatus >= 500 ||
    httpStatus === RATE_LIMITED
  )
    return undefined
  return {
    code: unwrapServerCode(failure.serverCode),
    ...(serverMessage === undefined ? {} : { message: serverMessage }),
  }
}

/** A capability read that ends the page before any quote: unreadable, or refused. */
function capabilityStop(
  allowed: BillingResult<CapabilitiesSnapshot>,
): CheckoutPageEvent | undefined {
  if (allowed.status === 'error')
    return {
      type: 'capabilitiesFailed',
      code: allowed.code,
      ...withHttpStatus(allowed),
    }
  if (allowed.value.capabilities.can_subscribe_self_serve) return undefined
  return {
    type: 'refused',
    reason: allowed.value.denials.can_subscribe_self_serve ?? 'unspecified',
  }
}

function quotedStop(
  quoted: SubscriptionPreview,
  arrival: BillingEntry,
  onFile: boolean,
):
  | Extract<
      CheckoutPageEvent,
      { type: 'notAllowed' | 'planUnavailable' | 'taxAddressUnavailable' }
    >
  | undefined {
  if (!quoted.allowed) return { type: 'notAllowed' }
  if (quoted.new_plan.tier === 'TEAM' && arrival.teamCreditStopId === undefined)
    return { type: 'planUnavailable', reason: 'team_stop_missing' }
  if (onFile && requiresSubscriptionTax(quoted))
    return { type: 'taxAddressUnavailable' }
  return undefined
}

function railOf(
  quoted: SubscriptionPreview,
  saved: SavedArrival,
  stripeKey: string | undefined,
  planChangeCardChoice: boolean,
) {
  if (quoted.transition_type !== 'new_subscription' && !planChangeCardChoice)
    return { method: 'on_file' } as const
  return {
    method: 'collect',
    saved,
    ...(stripeKey === undefined ? { element: 'failed' as const } : {}),
  } as const
}

/** A link that names no plan has nothing to quote, so it is as unreadable as a malformed one. */
function arrivalPage({ entry, error }: BillingEntryState): CheckoutPage {
  return error.value === undefined && entry.value?.plan !== undefined
    ? RESOLVING
    : UNREADABLE_LINK
}

/**
 * The full-page checkout's effects around one `CheckoutPage` state: the
 * reconciliation with whatever operation the workspace is already waiting
 * on, the capabilities read, the quote, the saved methods and the Stripe key
 * on arrival, the payment element's readiness, the operation the lifecycle
 * follows, and the subscribe on Pay. Every change goes through
 * `reduceCheckoutPage`; the quote itself stays with `usePreviewSubscribe`.
 * The key is awaited because the payment form reads it only when it mounts.
 *
 * Reconciliation converges: every run reads the server afresh, and a run
 * that a later one overtook drops its answer, so a reload, a return from a
 * provider page, a restore from the back-forward cache and a sibling tab's
 * nudge all land on the same page for the same server state.
 *
 * Sibling tabs on this checkout hear when this page's own Pay starts an
 * operation and when it settles, and re-read the server for themselves. The
 * notice carries no state, and only an operation this page sent is announced,
 * so no tab ever re-broadcasts what it merely heard.
 */
export function useFullPageCheckout() {
  const { entry, error: unreadableLink } = useBillingEntry()
  const session = useBilledScope()
  const billedWorkspace = useBilledWorkspace()
  const { capabilities, commands, lifecycle, plans, status } = useBillingClient<
    'capabilities' | 'commands' | 'lifecycle' | 'plans' | 'status'
  >(undefined)
  const taxQuote = useCheckoutTaxQuote(() =>
    checkoutIdentity(entry.value, billedWorkspace()),
  )
  const {
    preview,
    quote,
    ready: taxQuoteReady,
    failed: taxQuoteFailed,
  } = taxQuote
  const saved = usePaymentMethods({ immediate: false })
  const journey = useCheckoutJourney('full_page')
  journey.enter()
  const planChangeCardChoice = awaitPlanChangeCardChoice()
  const promotion = awaitServedPromotion()
  let servedPromotion: ServedPromotion | null = null
  void promotion.then((served) => {
    servedPromotion = served
  })

  const page = shallowRef<CheckoutPage>(
    arrivalPage({ entry, error: unreadableLink }),
  )

  /** Busy from the Pay click until the attempt resolves, whatever the lifecycle's promise does. */
  const submitting = computed(
    () => page.value.kind === 'capture' && page.value.attempt.kind === 'sent',
  )

  const challengePort = createDeferredStripeChallengePort(
    awaitBillingWebStripeKey,
  )
  /**
   * Only this page's own Pay continues on its own; money it is waiting on
   * reopens only a challenge that stays on this page (below), and anything
   * else waits for Complete verification.
   */
  let handedToHostedStep = false
  const checkout = useCheckout({
    openUrl: (url) => {
      handedToHostedStep = true
      window.location.assign(url)
    },
    navigationMode: 'redirect',
    challengePort,
    autoContinue: () => submitting.value,
    methodKind: () =>
      page.value.kind === 'capture' && page.value.attempt.kind === 'sent'
        ? methodKindOf(page.value.attempt.redirectMethod)
        : undefined,
  })
  const attempts = createSubscriptionCheckoutTelemetry({ ui: 'full_page' })

  let disposed = false
  let payGeneration = 0
  let cancelGeneration = 0

  function dispatch(event: CheckoutPageEvent) {
    journey.observe(event, preview.value)
    const before = page.value
    const next = reduceCheckoutPage(before, event)
    const cancelId = cancelingOperationId(before)
    if (cancelId !== undefined && cancelingOperationId(next) !== cancelId) {
      cancelGeneration++
      if (event.type === 'operationChanged' || event.type === 'reconciled')
        payGeneration++
    }
    page.value = next
    if (before.kind !== 'resolving' && page.value.kind === 'resolving') {
      taxQuote.change(undefined, requoteTaxAddress)
      void readCapture()
    }
  }

  let generation = 0
  let latest: Promise<void> = Promise.resolve()
  const namedSignup = createNamedSignup()
  const unsettledCancellation = useUnsettledCancellation(billedWorkspace())

  function recoverPayment(cancelId: string | undefined, signal?: AbortSignal) {
    const named =
      cancelId === undefined
        ? namedSignup.recoverOptions(entry.value)
        : { operation: { id: cancelId, kind: 'subscription' as const } }
    return lifecycle
      .recover({
        includeSettled: true,
        ...(signal === undefined ? {} : { signal }),
        ...(named.operation && cancelId === undefined
          ? { preferWorkspacePending: true }
          : {}),
        ...named,
      })
      .catch((): BillingResult<never> => ({
        status: 'error',
        code: 'REQUEST_FAILED',
      }))
  }

  function reconcileCancellation(
    id: string,
    recovered: BillingResult<BillingOperationState | undefined>,
  ) {
    if (cancelingOperationId(page.value) !== id || recovered.status === 'error')
      return
    if (recovered.value === undefined) {
      dispatch({ type: 'cancelFailed' })
    } else if (recovered.value.id === id) {
      if (cancellationSettled(recovered.value)) unsettledCancellation.clear(id)
      dispatch(reconciledEvent(recovered, 'subscription'))
    }
  }

  function reconcileRememberedCancellation(
    remembered: string | undefined,
    recovered: BillingResult<BillingOperationState | undefined>,
  ) {
    if (
      remembered === undefined ||
      remembered !== unsettledCancellation.operationId.value
    )
      return false
    const operation = recovered.status === 'ok' ? recovered.value : undefined
    if (operation?.id === remembered) return retainCancellation(operation)
    if (page.value.kind === 'resolving')
      dispatch({ type: 'cancelUnconfirmed', operationId: remembered })
    return true
  }

  async function reconcileOnce(signal?: AbortSignal): Promise<void> {
    const mine = ++generation
    const workspace = billedWorkspace()
    const activeCancel = cancelingOperationId(page.value)
    const remembered = unsettledCancellation.operationId.value
    const cancelRequest = cancelGeneration
    const recovered = await recoverPayment(activeCancel ?? remembered, signal)
    if (
      signal?.aborted ||
      disposed ||
      mine !== generation ||
      billedWorkspace() !== workspace
    )
      return
    if (activeCancel !== undefined) {
      if (cancelRequest === cancelGeneration)
        reconcileCancellation(activeCancel, recovered)
      return
    }
    if (reconcileRememberedCancellation(remembered, recovered)) return
    dispatch(reconciledEvent(recovered, 'subscription'))
  }

  /** Re-reads what the workspace is waiting on; the newest run's answer wins. */
  function reconcile(signal?: AbortSignal): Promise<void> {
    latest = reconcileOnce(signal)
    return latest
  }

  /** Resolves once no reconciliation started before now is still unanswered. */
  async function reconciliationSettled(): Promise<void> {
    let awaited: Promise<void> | undefined
    while (awaited !== latest) {
      awaited = latest
      await awaited
    }
  }

  function quoteArrival(
    arrival: PlannedEntry,
    promotionCode?: string,
    intent?: 'promotion',
  ) {
    return quote(
      {
        planSlug: arrival.plan,
        ...(arrival.teamCreditStopId === undefined
          ? {}
          : { teamCreditStopId: arrival.teamCreditStopId }),
        ...(promotionCode === undefined ? {} : { promotionCode }),
      },
      intent,
    )
  }

  let addressRefresh: typeof taxQuote.address.value

  function mayRefreshTaxAddress() {
    return (
      !disposed &&
      page.value.kind === 'capture' &&
      !isLocked(page.value) &&
      !promo.busy.value
    )
  }

  function applyRequote(
    quoted: SubscriptionPreview,
    arrival: BillingEntry,
    expiredPromo?: string,
    because?: Extract<PayVerdict, { kind: 'requote' }>['because'],
  ) {
    const onFile =
      page.value.kind === 'capture' && page.value.rail.method === 'on_file'
    const stop = quotedStop(quoted, arrival, onFile)
    if (stop) return dispatch({ type: 'requoteStopped', stop })
    if (expiredPromo !== undefined) promo.expire()
    dispatch({
      type: 'requoted',
      reactivation: consentAsked(
        because === 'reactivation_required' || asksReactivation(quoted),
      ),
      priceUpdated: because === 'quote_expired',
      ...(expiredPromo === undefined ? {} : { expiredPromo }),
    })
  }

  function pendingTaxAddress() {
    const address = taxQuote.address.value
    if (taxQuoteReady.value || address === addressRefresh) return
    return address
  }

  async function requoteTaxAddress() {
    const arrival = entry.value
    const address = pendingTaxAddress()
    if (!mayRefreshTaxAddress() || !address || arrival?.plan === undefined)
      return

    addressRefresh = address
    const workspace = billedWorkspace()
    const isCurrent = () =>
      mayRefreshTaxAddress() &&
      billedWorkspace() === workspace &&
      entry.value === arrival &&
      (!taxQuote.requiresAddress.value || taxQuote.address.value === address)

    try {
      const { requoted, expiredPromo } = await requoteWithPromo(
        { ...arrival, plan: arrival.plan },
        isCurrent,
      )
      if (!isCurrent() || requoted.status !== 'ok') return
      applyRequote(requoted.value, arrival, expiredPromo)
    } finally {
      if (addressRefresh === address) addressRefresh = undefined
    }
  }

  function changeBillingAddress(
    value: StripeAddressElementChangeEvent['value']['address'] | undefined,
  ) {
    taxQuote.change(value, () => void requoteTaxAddress())
  }

  /** When the plan is set to end, for the notice's title; read only once a quote asks for consent. */
  const cancelAt = shallowRef<string>()

  async function readCancelAt() {
    const read = await status.read()
    cancelAt.value =
      read.status === 'ok' ? read.value.status.cancel_at : undefined
  }

  /** An operation parked on a card is what a Pay resubmits, so it is not money in flight. */
  const moneyInFlight = computed(() => {
    const operation = checkout.operation.value
    return operation?.phase === 'pending' && !isParked(operation)
  })

  const promoLive = computed(() =>
    promoEntryLive(
      page.value,
      checkout.submitting.value || moneyInFlight.value,
    ),
  )

  const promoMemory = createPromoMemory(() =>
    checkoutIdentity(entry.value, billedWorkspace()),
  )
  const claimAutoApply = createAutoApplyClaim(() =>
    checkoutIdentity(entry.value, billedWorkspace()),
  )

  const promo = useCheckoutPromo({
    prefill: entry.value,
    memory: promoMemory,
    removal: campaignRemoval(
      createPromoRemoval(() =>
        checkoutIdentity(entry.value, billedWorkspace()),
      ),
    ),
    live: () => promoLive.value,
    requote: async (promotionCode) => {
      const arrival = entry.value
      if (arrival?.plan === undefined)
        return { status: 'error', code: 'REQUEST_FAILED' }
      const quoted = await quoteArrival(
        { ...arrival, plan: arrival.plan },
        promotionCode,
        'promotion',
      )
      if (quoted.status === 'ok') applyRequote(quoted.value, arrival)
      return quoted
    },
  })

  watch(promo.entry, (after, before) =>
    journey.promoEntryChanged(before, after),
  )
  watch(mayRefreshTaxAddress, (available) => {
    if (available && !taxQuoteFailed.value) void requoteTaxAddress()
  })

  const asksReactivation = (quoted: SubscriptionPreview) =>
    quoted.requires_reactivation_confirmation === true

  function consentAsked(asked: boolean): boolean {
    if (asked) void readCancelAt()
    return asked
  }

  /**
   * A refusal for a change already scheduled names that change as the
   * server has it: the date from its status, the plan from its catalog.
   */
  async function withScheduledChange(
    stopped: CheckoutPageEvent,
  ): Promise<CheckoutPageEvent> {
    if (
      stopped.type !== 'refused' ||
      stopped.reason !== 'subscription_change_in_progress'
    )
      return stopped
    const [read, catalog] = await Promise.all([status.read(), plans.read()])
    const change =
      read.status === 'ok' ? read.value.status.scheduled_change : undefined
    const listed =
      change && catalog.status === 'ok'
        ? catalog.value.data.plans.find(
            (plan) => plan.slug === change.plan_slug,
          )
        : undefined
    if (!change || !listed) return stopped
    const { tier, duration } = listed
    return {
      ...stopped,
      scheduled: { plan: { tier, duration }, effectiveAt: change.effective_at },
    }
  }

  /** A capture read again after the page went back to resolving keeps the applied code, or says it lapsed. */
  async function captureEvent(
    arrival: PlannedEntry,
    isCurrent: () => boolean,
  ): Promise<CheckoutPageEvent | undefined> {
    const [
      allowed,
      { requoted: quoted, expiredPromo },
      methods,
      stripeKey,
      cardChoice,
    ] = await Promise.all([
      capabilities.read(),
      requoteWithPromo(arrival, isCurrent),
      saved.refresh(),
      awaitBillingWebStripeKey(),
      planChangeCardChoice,
    ])
    if (!isCurrent()) return undefined
    if (expiredPromo !== undefined) promo.expire()
    const stopped = capabilityStop(allowed)
    if (stopped !== undefined) return withScheduledChange(stopped)
    if (quoted.status === 'error') return quoteFailureEvent(quoted, arrival)
    const rail = railOf(quoted.value, arrivalOf(methods), stripeKey, cardChoice)
    const unquotable = quotedStop(
      quoted.value,
      arrival,
      rail.method === 'on_file',
    )
    if (unquotable !== undefined) return unquotable
    const facts = {
      reactivation: consentAsked(asksReactivation(quoted.value)),
      ...(expiredPromo === undefined ? {} : { expiredPromo }),
    }
    return {
      type: 'quoted',
      ...rail,
      ...facts,
    }
  }

  /**
   * A quote the server would not give: a slug its catalog lacks, a team
   * plan its catalog lists but the link names without a stop, a refusal in
   * its own words, or a read that failed.
   */
  async function quoteFailureEvent(
    failure: SubscriptionCommandFailure,
    arrival: PlannedEntry,
  ): Promise<CheckoutPageEvent> {
    if (
      'serverCode' in failure &&
      matchesServerCode(failure, UNKNOWN_PLAN_SERVER_CODE)
    )
      return { type: 'planUnavailable', reason: 'retired' }
    const server = refusalOf(failure)
    if (server === undefined)
      return {
        type: 'unavailable',
        code: failure.code,
        ...withHttpStatus(failure),
      }
    if (await namesTeamWithoutStop(arrival))
      return { type: 'planUnavailable', reason: 'team_stop_missing' }
    return { type: 'notAllowed', server }
  }

  async function namesTeamWithoutStop(arrival: PlannedEntry) {
    if (arrival.teamCreditStopId !== undefined) return false
    const catalog = await plans.read()
    return (
      catalog.status === 'ok' &&
      catalog.value.data.plans.some(
        (plan) => plan.slug === arrival.plan && plan.tier === 'TEAM',
      )
    )
  }

  let captureGeneration = 0

  async function readCapture() {
    const arrival = entry.value
    if (arrival?.plan === undefined) return
    const mine = ++captureGeneration
    const isCurrent = () => !disposed && mine === captureGeneration
    const event = await captureEvent(
      { ...arrival, plan: arrival.plan },
      isCurrent,
    )
    if (!isCurrent() || event === undefined) return
    if (preview.value && !acceptsPromoCode(preview.value)) promo.withdraw()
    await reconciliationSettled()
    if (!isCurrent()) return
    dispatch(event)
    const served = await promotion
    if (isCurrent() && autoAppliesCode(served, arrival.promotionCode))
      await autoApplyCarriedPromo()
  }

  function claimAutoApplyAttempt(): boolean {
    if (!claimAutoApply()) return false
    journey.markPromoAutoApply(true)
    return true
  }

  function campaignRemoval(removal: PromoRemoval): PromoRemoval {
    return {
      removed: removal.removed,
      remember: (code) => {
        if (autoAppliesCode(servedPromotion, code)) removal.remember(code)
      },
    }
  }

  async function autoApplyCarriedPromo() {
    if (!(await promo.applyCarried(claimAutoApplyAttempt))) return
    await nextTick()
    journey.markPromoAutoApply(false)
    const settled = promo.entry.value
    if (settled.kind === 'rejected' && settled.reason === 'unchecked')
      reportBillingWebError(
        new Error('Checkout could not check the promo code it applied itself'),
        {
          errorType: 'promo_auto_apply_unchecked',
          context: { ui_mode: 'full_page' },
        },
      )
  }

  function arrivalOf(
    read: Awaited<ReturnType<typeof saved.refresh>>,
  ): SavedArrival {
    return read.status === 'ok' ? read.value.methods.length : 'failed'
  }

  async function retrySaved() {
    dispatch({ type: 'savedRetried' })
    const read = await saved.refresh()
    const arrival = arrivalOf(read)
    dispatch(
      arrival === 'failed'
        ? { type: 'savedFailed' }
        : { type: 'savedLoaded', count: arrival },
    )
  }

  /** The whole-column error retries every rail that is down. */
  function retryColumn() {
    dispatch({ type: 'elementRetried' })
    const current = page.value
    if (
      current.kind === 'capture' &&
      current.rail.method === 'collect' &&
      current.rail.saved === 'failed'
    )
      void retrySaved()
  }

  if (page.value.kind === 'resolving') {
    void reconcile()
    void readCapture()
  }

  /** Set while Stripe says where a challenge this page means to re-open runs. */
  const reopening = shallowRef(false)

  /**
   * Money this page is waiting on reopens the bank's challenge on its own,
   * once per challenge, as long as Stripe runs it inside this page: a reload
   * mid-challenge picks it back up, and a customer back from a provider's
   * site is never sent straight back to it. A challenge replaced while Stripe
   * answers opens nothing: the page no longer shows it. Nor does one the
   * customer asked to cancel meanwhile: Stripe cannot close its window again.
   */
  watch(
    () => challengeToReopen(page.value),
    async (clientSecret) => {
      reopening.value = clientSecret !== undefined
      if (clientSecret === undefined) return
      const leavesPage = await challengePort
        .leavesPage(clientSecret)
        .catch(() => true)
      if (challengeToReopen(page.value) !== clientSecret) return
      if (!leavesPage && !isCancelAsked(page.value))
        checkout.continueVerification()
      reopening.value = false
    },
  )

  const scope = session.value
  const channel =
    scope === undefined
      ? undefined
      : createOperationChannel(scope.uid, scope.workspace.id)
  const unsubscribe = channel?.subscribe(() => void reconcile())
  tryOnScopeDispose(() => {
    disposed = true
    unsubscribe?.()
    channel?.close()
  })

  const announced = new Set<string>()

  /** Tells sibling tabs about this page's own operation, once per step. */
  function announce(operation: BillingOperationState) {
    if (scope === undefined || channel === undefined) return
    const settled = page.value.kind === 'terminal'
    const notice = `${operation.id}:${settled ? 'settled' : 'started'}`
    if (announced.has(notice)) return
    announced.add(notice)
    channel.publish({
      workspaceId: scope.workspace.id,
      operationId: operation.id,
      kind: settled ? 'settled' : 'started',
    })
  }

  function retainCancellation(operation: BillingOperationState) {
    if (operation.id !== unsettledCancellation.operationId.value) return false
    if (cancellationSettled(operation)) {
      unsettledCancellation.clear(operation.id)
      return false
    }
    if (
      operation.phase === 'pending' &&
      cancelingOperationId(page.value) === undefined
    ) {
      dispatch({ type: 'cancelStillPending', operation })
      return true
    }
    if (operation.phase !== 'pending' && page.value.kind === 'resolving') {
      dispatch({ type: 'cancelUnconfirmed', operationId: operation.id })
      return true
    }
    return false
  }

  watch(checkout.operation, (operation) => {
    if (operation === undefined) return
    journey.operationIssued(operation.id)
    if (retainCancellation(operation)) return
    const own =
      page.value.kind === 'capture' && page.value.attempt.kind === 'sent'
    dispatch({
      type: 'operationChanged',
      operation,
      ...outcomeFor(operation),
    })
    if (own) announce(operation)
    if (operation.phase === 'timed_out' && watchingMoney()) void reconcile()
  })

  /**
   * A watch whose poll budget ran out re-reads the server, which follows the
   * operation afresh: these screens promise to update on their own, and a
   * bank debit can take hours to settle.
   */
  function watchingMoney() {
    const kind = page.value.kind
    return kind === 'waiting' || kind === 'unconfirmed'
  }

  /**
   * "We couldn't confirm your payment" and "Payment received" promise to
   * update on their own, but the lifecycle stops polling an operation the
   * server parked for a human or already settled. The page re-reads it on the
   * parked cadence until the verdict, or the credits, arrive.
   */
  const recheck = useIntervalFn(
    () => void reconcile(),
    OPERATION_POLL_TIMING.parkedMs,
    { immediate: false },
  )
  watch(
    () => awaitingServer(page.value),
    (awaiting) => (awaiting ? recheck.resume() : recheck.pause()),
  )

  /** A finished checkout has no code left to re-apply. */
  watch(
    () => page.value.kind === 'terminal',
    (finished) => {
      if (finished) promoMemory.keep(undefined)
    },
  )

  function onPaymentPhase(phase: StripePaymentPhase) {
    journey.track(phase)
    if (phase.phase === 'payment_element_ready' && phase.element === 'payment')
      dispatch({ type: 'elementReady' })
    else if (phase.phase === 'payment_element_failed') {
      taxQuote.change(undefined, requoteTaxAddress)
      dispatch({ type: 'elementFailed' })
    }
  }

  const canPay = computed(
    () =>
      railAcceptsPay(page.value) &&
      preview.value?.allowed === true &&
      taxQuoteReady.value &&
      !moneyInFlight.value &&
      unsettledCancellation.operationId.value === undefined &&
      !promo.busy.value,
  )

  const { returnLink, openedByScript, close } = useCheckoutExit(page)

  watch(
    () => {
      const kind = endingOf(page.value)?.kind
      if (kind === 'amount_above_limit') return 'refused'
      return kind === 'scheduled' ? 'success' : kind
    },
    (kind) => {
      if (kind === undefined) {
        journey.resumed()
        return
      }
      const current = page.value
      journey.ended(
        kind,
        current.kind === 'terminal' ? current.attribution : undefined,
      )
    },
    { immediate: true },
  )

  /**
   * A page handed to a method's own site by the challenge of the operation
   * its Pay issued has not been abandoned.
   */
  function leftForPayment() {
    const current = page.value
    if (current.kind !== 'capture' || current.attempt.kind !== 'sent')
      return false
    const { redirectMethod, operation } = current.attempt
    const challenge = operation?.challenge?.status
    return (
      redirectMethod !== undefined &&
      operation?.presentation === 'embedded' &&
      (challenge === 'required' || challenge === 'in_progress')
    )
  }

  /** A hosted handoff covers only the page exit it caused, not one after coming Back. */
  useEventListener(window, 'pagehide', () => {
    const handedOff = handedToHostedStep
    handedToHostedStep = false
    if (!handedOff && !leftForPayment()) journey.abandoned('page_exit')
  })

  const viewPlansLink = computed(() => {
    const current = page.value
    const arrival = entry.value
    const asksTeam =
      arrival?.teamCreditStopId !== undefined ||
      (current.kind === 'plan_unavailable' &&
        current.reason === 'team_stop_missing')
    return platformPlansUrl(arrival, billedWorkspace(), asksTeam)
  })

  /** Try again re-runs the whole resolve in place: the re-read and the capture read. */
  function retryLoad() {
    void reconcile()
    dispatch({ type: 'retried' })
  }

  function requestFor(
    arrival: PlannedEntry,
    quoted: SubscriptionPreview,
    choice: PayChoice,
  ): SubscribeInput {
    const current = page.value
    return buildSubscribeRequest({
      arrival,
      plan: arrival.plan,
      quoted,
      confirmationToken:
        choice && 'confirmationToken' in choice
          ? choice.confirmationToken
          : undefined,
      ...(choice && 'savedMethodId' in choice
        ? { savedPaymentMethodId: choice.savedMethodId }
        : {}),
      confirmReactivation:
        current.kind === 'capture' && current.reactivation === 'confirmed',
      returnUrl: checkoutReturnUrl(
        arrival,
        billedWorkspace(),
        window.location.origin,
      ),
    })
  }

  async function requoteWithPromo(
    arrival: PlannedEntry,
    isCurrent = () => !disposed,
  ) {
    const code = promo.appliedCode.value
    const withCode = await quoteArrival(arrival, code)
    if (
      !isCurrent() ||
      code === undefined ||
      withCode.status === 'ok' ||
      promoRejectionOf(withCode) !== 'invalid'
    )
      return { requoted: withCode }
    return { requoted: await quoteArrival(arrival), expiredPromo: code }
  }

  /** A Pay the server refused for an operation already under way re-reads it, never a decline (rule 18). */
  async function settle(
    verdict: ReturnType<typeof payVerdictOf>,
    arrival: PlannedEntry,
  ) {
    if (verdict.kind === 'settled') {
      dispatch({ type: 'paySettled' })
    } else if (verdict.kind === 'needsSupport') {
      dispatch({ type: 'operationChanged', operation: verdict.operation })
    } else if (verdict.kind === 'outcome') {
      if (verdict.outcome.kind === 'reconciling') {
        dispatch({ type: 'payRejectedAsPending' })
        await reconcile()
        return
      }
      checkout.reset()
      dispatch({ type: 'payFailed', outcome: verdict.outcome })
    } else {
      await requote(verdict.because, arrival)
    }
  }

  /** A refused quote is never paid again, so a failed re-quote leaves capture. */
  async function requote(
    because: Extract<PayVerdict, { kind: 'requote' }>['because'],
    arrival: BillingEntry & { plan: string },
  ) {
    const { requoted, expiredPromo } = await requoteWithPromo(arrival)
    if (requoted.status !== 'ok') {
      dispatch({ type: 'requoteFailed', code: requoted.code })
      return
    }
    applyRequote(requoted.value, arrival, expiredPromo, because)
  }

  /** Pay stays live over an unticked consent; the click marks it invalid and sends nothing. */
  function payWithoutConsent() {
    dispatch({ type: 'consentMissing' })
  }

  function reportMethodSelected(choice: PayChoice) {
    journey.methodSelected(selectedRailOf(choice), choice?.methodType)
  }

  let canceling: Promise<void> | undefined
  let release:
    | {
        operationId: string
        workspace: string | undefined
        answer: Promise<CancelOperationResult | undefined> | undefined
      }
    | undefined

  async function cancelPayment() {
    const operationId = cancelTarget(page.value)
    if (operationId === undefined) return
    dispatch({ type: 'cancelRequested' })
    unsettledCancellation.remember(operationId)
    const request = ++cancelGeneration
    const workspace = billedWorkspace()
    const current = () =>
      !disposed &&
      cancelGeneration === request &&
      billedWorkspace() === workspace &&
      cancelingOperationId(page.value) === operationId
    const cancellation = withinCancellationDeadline((signal) =>
      askToCancel(operationId, () => !signal.aborted && current(), signal),
    )
    canceling = cancellation
    await cancellation
    if (canceling === cancellation) canceling = undefined
    if (!disposed && cancelGeneration === request)
      dispatch({ type: 'cancelFailed' })
  }

  const askOnce = (operationId: string, signal: AbortSignal) =>
    commands
      .cancelOperation(operationId, signal)
      .catch((): CancelOperationResult => ({
        status: 'error',
        code: 'REQUEST_FAILED',
      }))

  function releaseChallenge(
    operationId: string,
    workspace: string | undefined,
  ) {
    return withinCancellationDeadline(async (signal) => {
      let answer = await askOnce(operationId, signal)
      for (
        let asked = 1;
        answer.status === 'cancel_requested' && asked < CANCEL_ASKS;
        asked++
      ) {
        await new Promise((resolve) => setTimeout(resolve, CANCEL_REASK_MS))
        if (signal.aborted || disposed || billedWorkspace() !== workspace)
          return answer
        answer = await askOnce(operationId, signal)
      }
      return answer
    })
  }

  async function askToCancel(
    operationId: string,
    current: () => boolean,
    signal: AbortSignal,
  ) {
    const answer = await askOnce(operationId, signal)
    if (!current()) return
    if (answer.status === 'canceled' || answer.status === 'not_canceled') {
      unsettledCancellation.clear(operationId)
      settleCancel(operationId, answer)
      return
    }
    for (let attempt = 0; attempt < CANCEL_ASKS && current(); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, CANCEL_REASK_MS))
      if (current()) await reconcile(signal)
    }
  }

  watch(checkout.operation, (operation) => {
    const operationId = abandonedChallengeOf(operation)
    if (operationId === release?.operationId) return
    release = undefined
    if (operationId === undefined) return
    const workspace = billedWorkspace()
    release = {
      operationId,
      workspace,
      answer: releaseChallenge(operationId, workspace),
    }
  })

  async function finishChallengeRelease(
    pending: NonNullable<typeof release>,
    current: () => boolean,
  ): Promise<boolean> {
    const { operationId, workspace } = pending
    const answer = await (pending.answer ??= releaseChallenge(
      operationId,
      workspace,
    ))
    if (!current() || !submitting.value) return false
    if (release !== pending) {
      if (!moneyInFlight.value) return true
      dispatch({ type: 'payRejectedAsPending' })
      await reconcile()
      return false
    }
    if (
      answer === undefined ||
      answer.status === 'cancel_requested' ||
      answer.status === 'error' ||
      (answer.status === 'not_canceled' && answer.code === 'PAYMENT_IN_FLIGHT')
    ) {
      pending.answer = undefined
      dispatch({
        type: 'payFailed',
        outcome: { kind: 'processing_error', operationId },
      })
      if (answer?.status === 'not_canceled') void reconcile()
      return false
    }
    release = undefined
    return true
  }

  function settleCancel(operationId: string, answer: CancelOperationResult) {
    if (answer.status === 'canceled') {
      payGeneration++
      dispatch({ type: 'paymentCanceled', operationId })
      return
    }
    dispatch(
      answer.status === 'not_canceled'
        ? { type: 'cancelRefused', code: answer.code }
        : { type: 'cancelFailed' },
    )
    void reconcile()
  }

  watch(
    billedWorkspace,
    () => {
      if (!submitting.value) return
      payGeneration++
      dispatch({ type: 'payScopeChanged' })
    },
    { flush: 'sync' },
  )

  /**
   * A code still typed in the field is priced first, and this click ends
   * there: the customer sees the new total before a second Pay charges it.
   *
   * A challenge the bank refused leaves the operation pending, so the
   * subscribe never resolves for that attempt; the page has already moved on
   * from the operation's own verdict, and a later Pay owns the form. Only
   * the newest Pay's result may settle it.
   */
  async function pay(choice: PayChoice) {
    const arrival = entry.value
    const quoted = preview.value
    if (arrival?.plan === undefined || !quoted || !canPay.value) return
    if (promo.unapplied.value) {
      journey.track({ phase: 'pay_blocked', reason: 'promo_unapplied' })
      return promo.apply()
    }
    if (needsConsent(page.value)) return payWithoutConsent()
    const planned = { ...arrival, plan: arrival.plan }
    const workspace = billedWorkspace()
    const mine = ++payGeneration
    const isCurrent = () =>
      !disposed && mine === payGeneration && billedWorkspace() === workspace
    const redirectMethod = redirectMethodOf(choice)
    reportMethodSelected(choice)
    const press = journey.submitted()
    dispatch({
      type: 'paySubmitted',
      quote: quoted,
      ...(redirectMethod === undefined ? {} : { redirectMethod }),
    })
    let result: SubscriptionCommandResult
    try {
      const pendingRelease = release
      if (
        pendingRelease?.workspace === workspace &&
        pendingRelease &&
        !(await finishChallengeRelease(pendingRelease, isCurrent))
      )
        return
      if (!isCurrent()) return
      namedSignup.replaced(arrival)
      generation++
      result = await attempts.run(checkoutAttemptOf(quoted, arrival), () =>
        checkout.subscribe(requestFor(planned, quoted, choice)),
      )
    } finally {
      journey.submitSettled(press)
    }
    await canceling
    if (!isCurrent()) return
    await settle(payVerdictOf(result), planned)
  }

  return {
    page: shallowReadonly(page),
    preview,
    canPay,
    changeBillingAddress,
    requoteTaxAddress,
    taxQuoteFailed,
    taxQuoteReady,
    requiresBillingAddress: taxQuote.requiresAddress,
    submitting,
    returnLink,
    viewPlansLink,
    openedByScript,
    close,
    abandon: journey.abandoned,
    retryLoad,
    onPaymentPhase,
    savedMethods: computed(() =>
      saved.failure.value === undefined ? saved.methods.value : undefined,
    ),
    reconcile,
    retryElement: () => dispatch({ type: 'elementRetried' }),
    retrySaved: () => void retrySaved(),
    retryColumn,
    selectTab: (tab: PaymentTab) => dispatch({ type: 'tabSelected', tab }),
    confirmReactivation: (confirmed: boolean) =>
      dispatch({ type: 'reactivationConfirmed', confirmed }),
    payWithoutConsent,
    cancelAt: shallowReadonly(cancelAt),
    promo,
    promoLive,
    pay,
    reopening: shallowReadonly(reopening),
    continueVerification: checkout.continueVerification,
    cancelPayment: () => void cancelPayment(),
  }
}
