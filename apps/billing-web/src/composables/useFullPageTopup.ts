import type {
  BillingOperationState,
  BillingRecoverOptions,
  BillingResult,
  CarriedBalanceCheckoutBinding,
  CapabilitiesSnapshot,
  InteractiveTopupPayment,
  SavedPaymentMethod,
  TopupPurchaseState,
  TopupQuote,
  TopupQuoteResult,
  TopupResult,
} from '@comfyorg/account-core/billing'
import {
  OPERATION_POLL_BUDGET,
  OPERATION_POLL_TIMING,
  TOPUP_TAX_CLASSIFICATION_REQUIRED,
  isPreviousOperationFailed,
  isTopupTaxRefusal,
  matchesServerCode,
} from '@comfyorg/account-core/billing'
import { useBillingClient, useTopUp } from '@comfyorg/account-ui/billing'
import type { StripePaymentPhase } from '@comfyorg/account-ui/billing/stripe'
import type { EntryAutoTopUp } from '@comfyorg/billing-contract'
import { useIntervalFn, useTimeoutFn } from '@vueuse/core'
import {
  computed,
  onScopeDispose,
  shallowReadonly,
  shallowRef,
  watch,
} from 'vue'

import type {
  CheckoutPage,
  CheckoutPageEvent,
  PaymentTab,
  SavedArrival,
} from '@/checkout/checkoutPage'
import {
  INVALID_AMOUNT_LINK,
  RESOLVING,
  UNREADABLE_LINK,
  awaitingServer,
  challengeToReopen,
  isLocked,
  isParked,
  railAcceptsPay,
  reduceCheckoutPage,
} from '@/checkout/checkoutPage'
import {
  hostedEnrollmentOf,
  sameHostedEnrollment,
} from '@/checkout/hostedEnrollment'
import type { PayVerdict } from '@/checkout/payVerdict'
import {
  outcomeFor,
  reconciledEvent,
  refusalVerdict,
  topupVerdictOf,
} from '@/checkout/payVerdict'
import { platformBillingUrl } from '@/checkout/platformLinks'
import type { PurchaseRecovery } from '@/checkout/topupPurchase'
import { purchaseRecovery } from '@/checkout/topupPurchase'
import type { AutoTopUpConsent } from '@/checkout/topupRequest'
import {
  TOPUP_RETURN_PATH,
  autoTopUpConsentOf,
  interactivePaymentOf,
  interactiveVerdictOf,
  isSamePayment,
  settlesAttempt,
  topupAutoTopUpOf,
  topupReturnUrl,
} from '@/checkout/topupRequest'
import { useBilledWorkspace } from '@/composables/useBilledWorkspace'
import { useCheckoutExit } from '@/composables/useCheckoutExit'
import type { PayChoice } from '@/composables/useFullPageCheckout'
import { awaitInPageTopup, awaitTopupHostedMethods } from '@/config/checkoutUi'
import { awaitBillingWebStripeKey } from '@/config/stripeKey'
import { useBillingEntry } from '@/entry/billingEntry'
import { useAutoTopUpSettings } from '@/session/autoTopUpSettings'
import { createDeferredStripeChallengePort } from '@/session/stripeChallengePort'

/** The contract bounds the amount; the server's quote applies its own limits. */
const MAX_AMOUNT_CENTS = 999_999_999

function capabilityStop(
  allowed: BillingResult<CapabilitiesSnapshot>,
): CheckoutPageEvent | undefined {
  if (allowed.status === 'error')
    return { type: 'capabilitiesFailed', code: allowed.code }
  if (allowed.value.capabilities.can_top_up) return undefined
  return {
    type: 'refused',
    reason: allowed.value.denials.can_top_up ?? 'unspecified',
  }
}

const CARD_METHOD_TYPE = 'card'
const CARD_REQUIRED = 'CARD_REQUIRED'
const PURCHASE_NOT_PAYABLE_HERE = 'PURCHASE_NOT_PAYABLE_HERE'
const TAX_CLASSIFICATION_REFUSAL = {
  type: 'notAllowed',
  server: { code: TOPUP_TAX_CLASSIFICATION_REQUIRED },
} as const

/** A purchase is paid only by its own pay-once attempts, so a page bound to one never falls back to an unbound checkout. */
function refusesUnboundPay(
  purchaseBound: boolean,
  paysOnce: boolean,
  goesHosted: boolean,
): boolean {
  return purchaseBound && (!paysOnce || goesHosted)
}

type RecoveredOperation = BillingResult<BillingOperationState | undefined>

function eligibleCards(
  methods: readonly SavedPaymentMethod[],
): readonly SavedPaymentMethod[] {
  return methods.filter((method) => method.type === CARD_METHOD_TYPE)
}

interface HeldAttempt {
  readonly payment: InteractiveTopupPayment
  readonly idempotencyKey: string
  readonly previousOperationId: string | undefined
}

function mustReviewAtStripe(result: TopupResult) {
  return (
    result.status === 'error' &&
    'serverCode' in result &&
    matchesServerCode(result, 'HOSTED_CHECKOUT_REQUIRED')
  )
}

function endedUnpaidUnderItsKey(result: TopupResult): boolean {
  return (
    result.status === 'error' &&
    'serverCode' in result &&
    isPreviousOperationFailed(result)
  )
}

function matchesPurchase(
  recovered: RecoveredOperation,
  status: 'processing' | 'paid',
  id: string | undefined,
): boolean {
  return (
    recovered.status === 'ok' &&
    recovered.value?.kind === 'topup' &&
    recovered.value.id === id &&
    (status === 'processing' || recovered.value.phase === 'succeeded')
  )
}

function awaitedOperationOf(
  current: CheckoutPage,
): Pick<BillingRecoverOptions, 'operation'> {
  return current.kind === 'terminal' && current.operation !== undefined
    ? {
        operation: { id: current.operation.id, kind: current.operation.kind },
      }
    : {}
}

/**
 * A top-up link is always for sale, so a top-up this tab already saw
 * succeed ends the revisit on Already completed instead of a second form.
 */
function revisited(page: CheckoutPage): boolean {
  return page.kind === 'resolving' && page.settled?.kind === 'topup'
}

/**
 * The full-page credit top-up. Where `awaitInPageTopup` allows and the quote has a payment
 * configuration it pays once with a saved or new card, carrying any auto top-up; otherwise the method on file.
 */
export function useFullPageTopup() {
  const { entry, error: unreadableLink } = useBillingEntry()
  const arrival = entry.value
  const { capabilities, lifecycle, paymentMethods, topup } = useBillingClient<
    'capabilities' | 'lifecycle' | 'paymentMethods' | 'topup'
  >(undefined)

  /** This page's latest successful read only: empty while reading, and after a failure. */
  const savedMethods = shallowRef<readonly SavedPaymentMethod[]>([])
  const savedMethodsRead = shallowRef(false)
  let savedGeneration = 0

  const amountCents = entry.value?.amountCents
  const autoTopUp = entry.value?.autoTopUp
  const purchaseId = entry.value?.purchaseId
  const page = shallowRef<CheckoutPage>(arrivalPage())

  const purchaseState = shallowRef<TopupPurchaseState>()
  const enrollment = computed(() =>
    hostedEnrollmentOf(arrival, purchaseState.value),
  )
  const enrollmentConfirmed = shallowRef(false)
  const processingEnrollment = computed(
    () =>
      purchaseState.value?.status === 'processing' &&
      purchaseState.value.autoTopUp !== undefined,
  )
  const paidPurchase = computed(() =>
    purchaseState.value?.status === 'paid' ? purchaseState.value : undefined,
  )

  const autoTopUpCeilingCents = shallowRef<number>()
  const budgetReader =
    autoTopUp !== undefined && autoTopUp.monthlyBudgetCents === undefined
      ? useAutoTopUpSettings()
      : undefined

  async function readCaptureRefusal(): Promise<CheckoutPageEvent | undefined> {
    if (taxClassificationRefused) return TAX_CLASSIFICATION_REFUSAL
    if (
      !budgetReader ||
      processingEnrollment.value ||
      purchaseState.value?.effectiveMonthlyBudgetCents !== undefined
    )
      return undefined
    const read = await budgetReader.read()
    if (read.status !== 'ok') return { type: 'unavailable', code: read.code }
    autoTopUpCeilingCents.value = read.value.settings.max_monthly_budget_cents
    return undefined
  }

  const autoTopUpConsent = computed<AutoTopUpConsent | undefined>(() => {
    if (!autoTopUp || processingEnrollment.value) return undefined
    const terms = enrollment.value
    if (terms.kind === 'offered')
      return {
        ...autoTopUpConsentOf(autoTopUp, terms.limitCents, undefined),
        hostedCard: terms.saveCard ? 'save' : 'existing',
      }
    const frozenLimit = purchaseState.value?.effectiveMonthlyBudgetCents
    return autoTopUpConsentOf(
      frozenLimit === undefined
        ? autoTopUp
        : { ...autoTopUp, monthlyBudgetCents: frozenLimit },
      autoTopUpCeilingCents.value,
      savedMethodsRead.value ? savedMethods.value : undefined,
    )
  })

  function arrivalPage(): CheckoutPage {
    if (unreadableLink.value === 'INVALID_AMOUNT') return INVALID_AMOUNT_LINK
    if (unreadableLink.value !== undefined) return UNREADABLE_LINK
    return amountCents === undefined ? INVALID_AMOUNT_LINK : RESOLVING
  }
  const quote = shallowRef<TopupQuote>()
  let taxClassificationRefused = false
  const hostedRequiredOnPay = shallowRef(false)
  const hostedTax = computed(
    () =>
      hostedRequiredOnPay.value || quote.value?.hostedCheckoutRequired === true,
  )
  const inPageTopup = awaitInPageTopup()
  const interactiveAllowed = shallowRef(false)
  const hostedMethodsAllowed = shallowRef(false)
  void awaitTopupHostedMethods().then((allowed) => {
    hostedMethodsAllowed.value = allowed
  })
  const paysOnce = computed(
    () =>
      interactiveAllowed.value &&
      quote.value?.paymentMethodConfigurationId !== undefined,
  )
  const autoTopUpPaysHosted = computed(
    () => autoTopUp !== undefined && !paysOnce.value,
  )
  const autoTopUpPayGoesHosted = computed(
    () => autoTopUpPaysHosted.value || !savedMethodsRead.value,
  )
  const offeredMethods = computed(() =>
    paysOnce.value ? eligibleCards(savedMethods.value) : savedMethods.value,
  )

  const submitting = computed(
    () => page.value.kind === 'capture' && page.value.attempt.kind === 'sent',
  )

  /**
   * The lifecycle runs the bank's check in this page only when it already
   * holds this origin's Stripe key; a Pay started before then goes to the
   * hosted invoice, which never returns here.
   */
  const stripeKeyRead = awaitBillingWebStripeKey()
  const challengePort = createDeferredStripeChallengePort(
    awaitBillingWebStripeKey,
  )
  type CheckedPurchase = PurchaseRecovery & { purchase?: TopupPurchaseState }
  type FollowedPurchase = Extract<CheckedPurchase, { kind: 'follow' }>
  const paidRecovery = shallowRef<FollowedPurchase>()
  let purchaseOperationId: string | undefined
  let operationsBeforePay: Set<string> | undefined
  let requiresNewPurchase = false
  let purchaseOnly = purchaseId !== undefined
  const receiptLookup = useTimeoutFn(
    () => void reconcile(),
    OPERATION_POLL_TIMING.parkedMs,
    { immediate: false },
  )

  function refusesOpenPurchase() {
    return (
      requiresNewPurchase ||
      (purchaseId !== undefined && taxClassificationRefused)
    )
  }

  function matchesBoundOperation(operation: BillingOperationState) {
    return operation.kind === 'topup' && operation.id === purchaseOperationId
  }

  function unboundReceipt(operation: BillingOperationState) {
    return (
      purchaseId !== undefined &&
      operation.phase === 'succeeded' &&
      !matchesBoundOperation(operation)
    )
  }

  function tracksOperation(operation: BillingOperationState) {
    return (
      (!refusesOpenPurchase() && !purchaseOnly) ||
      matchesBoundOperation(operation)
    )
  }

  const paymentPreflight = new AbortController()
  const purchase = useTopUp({
    dispatchSignal: paymentPreflight.signal,
    client: {
      capabilities,
      topup,
      lifecycle: {
        ...lifecycle,
        subscribe: (notify) =>
          lifecycle.subscribe((operation) => {
            if (
              operationsBeforePay &&
              operation.kind === 'topup' &&
              operation.phase === 'pending' &&
              operation.awaitedHere &&
              !operationsBeforePay.has(operation.id)
            ) {
              purchaseOperationId = operation.id
              operationsBeforePay = undefined
            }
            if (tracksOperation(operation)) notify(operation)
          }),
      },
    },
    openUrl: (url) => window.location.assign(url),
    navigationMode: 'redirect',
    challengePort,
    autoContinue: () => submitting.value,
    minAmountCents: 1,
    maxAmountCents: MAX_AMOUNT_CENTS,
    ...(amountCents === undefined ? {} : { initialAmountCents: amountCents }),
  })

  let held: HeldAttempt | undefined
  let unsettledOperationId: string | undefined
  const carriedBalanceOffer = shallowRef<{ id: string; amountCents: number }>()
  const offersCarriedBalanceCheckout = computed(
    () =>
      purchaseId !== undefined &&
      carriedBalanceOffer.value !== undefined &&
      page.value.kind === 'capture',
  )

  function recordCarriedBalance(operation: BillingOperationState | undefined) {
    carriedBalanceOffer.value =
      purchaseId !== undefined &&
      operation?.phase === 'failed' &&
      operation.hostedCheckoutAmountCents !== undefined
        ? { id: operation.id, amountCents: operation.hostedCheckoutAmountCents }
        : undefined
    refuseMismatchedRecovery()
  }

  function refuseMismatchedRecovery() {
    const offer = carriedBalanceOffer.value
    if (offer === undefined) return
    const quotedAmount = quote.value?.amountCents
    if (
      offer.amountCents === amountCents &&
      (quotedAmount === undefined || offer.amountCents === quotedAmount)
    )
      return
    carriedBalanceOffer.value = undefined
    page.value = {
      kind: 'refused',
      server: { code: PURCHASE_NOT_PAYABLE_HERE },
    }
  }

  const moneyInFlight = computed(
    () => purchase.operation.value?.phase === 'pending',
  )

  function dispatch(event: CheckoutPageEvent) {
    const before = page.value
    const next = reduceCheckoutPage(before, event)
    page.value =
      taxClassificationRefused &&
      next.kind === 'capture' &&
      !isLocked(next) &&
      !moneyInFlight.value
        ? { kind: 'refused', server: TAX_CLASSIFICATION_REFUSAL.server }
        : next
    if (before.kind !== 'resolving' && page.value.kind === 'resolving')
      void readCapture()
  }

  let generation = 0
  let latest: Promise<void> = Promise.resolve()
  let purchaseRecoveryRead: AbortController | undefined
  let freshHostedRequest: AbortController | undefined
  onScopeDispose(() => {
    generation++
    purchaseRecoveryRead?.abort()
    freshHostedRequest?.abort()
    paymentPreflight.abort()
  })

  async function recoveryOf(): Promise<CheckedPurchase> {
    if (purchaseId === undefined)
      return {
        kind: 'follow',
        options:
          unsettledOperationId === undefined
            ? awaitedOperationOf(page.value)
            : { operation: { id: unsettledOperationId, kind: 'topup' } },
      }
    const read = await topup.readTopupPurchase(purchaseId)
    const purchase = read.status === 'ok' ? read.value : undefined
    if (purchase && purchase.purchaseId !== purchaseId)
      return { kind: 'restart' }
    return { ...purchaseRecovery(read, refusesOpenPurchase()), purchase }
  }

  function showTaxRefusalForStoppedPurchase(code: string) {
    if (
      !taxClassificationRefused ||
      (code !== 'PURCHASE_EXPIRED' &&
        code !== 'PURCHASE_SUPERSEDED' &&
        code !== PURCHASE_NOT_PAYABLE_HERE)
    )
      return false
    page.value = { kind: 'refused', server: TAX_CLASSIFICATION_REFUSAL.server }
    return true
  }

  function endPurchase(code: string) {
    purchaseOperationId = undefined
    carriedBalanceOffer.value = undefined
    if (showTaxRefusalForStoppedPurchase(code)) return
    if (
      code === 'PURCHASE_SUPERSEDED' ||
      code === PURCHASE_NOT_PAYABLE_HERE ||
      page.value.kind !== 'capture' ||
      hostedTax.value
    ) {
      page.value = { kind: 'refused', server: { code } }
      return
    }
    dispatch({ type: 'reconciled', operation: undefined, follows: 'topup' })
    dispatch({ type: 'payFailed', outcome: { kind: 'processing_error', code } })
  }

  async function recoverPayment(recovery: FollowedPurchase) {
    purchaseOnly = recovery.status !== undefined
    const request = purchaseId === undefined ? undefined : new AbortController()
    purchaseRecoveryRead = request
    if (request) purchaseOperationId = recovery.options.operation?.id
    if (recovery.status === 'paid') paidRecovery.value = recovery
    try {
      return await lifecycle.recover({
        includeSettled: true,
        ...recovery.options,
        ...(request && { signal: request.signal }),
      })
    } finally {
      if (purchaseRecoveryRead === request) purchaseRecoveryRead = undefined
    }
  }

  function stopPurchase(
    recovery: Exclude<PurchaseRecovery, { kind: 'follow' }>,
    operationId?: string,
  ) {
    if (page.value.kind === 'terminal') return
    purchaseOnly = true
    if (recovery.kind === 'unreadable') {
      if (
        page.value.kind !== 'waiting' ||
        (purchaseOperationId === undefined && !refusesOpenPurchase())
      )
        return dispatch(recovery.event)
      page.value = { kind: 'unconfirmed' }
      return
    }
    purchaseOperationId = operationId
    if (recovery.kind === 'ended') return endPurchase(recovery.code)
    if (recovery.kind === 'restart')
      return endPurchase(PURCHASE_NOT_PAYABLE_HERE)
    carriedBalanceOffer.value = undefined
    if (recovery.kind === 'paid') {
      page.value = { kind: 'terminal', attribution: 'settled' }
      if (
        !paidRecovery.value &&
        paidPurchase.value?.autoTopUpActivation !== 'pending'
      )
        receiptLookup.start()
      return
    }
    if (recovery.kind === 'support') {
      page.value = {
        kind: 'unconfirmed',
        needsSupport: true,
        topupSupportReference: recovery.reference,
      }
      return
    }
    page.value = { kind: 'unconfirmed' }
  }

  function acceptPurchase(recovery: CheckedPurchase): CheckedPurchase {
    const { purchase } = recovery
    if (!purchase || purchaseState.value?.status === 'paid') return recovery
    if (
      purchase.status === 'open' &&
      enrollmentConfirmed.value &&
      !sameHostedEnrollment(
        enrollment.value,
        hostedEnrollmentOf(arrival, purchase),
      )
    )
      return { kind: 'restart' }
    purchaseState.value = purchase
    return recovery
  }

  async function reconcileOnce(): Promise<RecoveredOperation | undefined> {
    const mine = ++generation
    purchaseRecoveryRead?.abort()
    purchaseRecoveryRead = undefined
    const checked = paidRecovery.value ?? (await recoveryOf())
    if (mine !== generation) return undefined
    const recovery = acceptPurchase(checked)
    if (recovery.kind !== 'follow') {
      stopPurchase(recovery)
      return undefined
    }
    if (
      purchaseOnly &&
      page.value.kind === 'terminal' &&
      recovery.status !== 'paid'
    )
      return undefined
    const recovered = await recoverPayment(recovery)
    if (mine !== generation) return undefined
    return finishPaymentRecovery(recovery, recovered)
  }

  function finishPaymentRecovery(
    recovery: FollowedPurchase,
    recovered: RecoveredOperation,
  ) {
    if (
      recovery.status !== undefined &&
      !matchesPurchase(recovered, recovery.status, purchaseOperationId)
    ) {
      stopPurchase({ kind: recovery.status }, purchaseOperationId)
      return undefined
    }
    if (recovered.status === 'ok') {
      const operation = recovered.value
      const tracked = operation && tracksOperation(operation)
      if (
        recovery.purchase?.status === 'open' &&
        refusesOpenPurchase() &&
        (!tracked ||
          (operation.phase === 'failed' &&
            operation.id === held?.previousOperationId))
      )
        return reconcileOnce()
      if (operation && !tracked) return undefined
      if (operation && unboundReceipt(operation)) {
        const noOperation = { status: 'ok', value: undefined } as const
        applyRecoveredOperation(noOperation, recovery.options)
        return noOperation
      }
    }
    applyRecoveredOperation(recovered, recovery.options)
    return recovered
  }

  function followRefusedPurchase(operation: BillingOperationState | undefined) {
    const bound =
      operation && tracksOperation(operation) ? operation : undefined
    if (bound?.phase === 'succeeded')
      return dispatch({ type: 'operationChanged', operation: bound })
    if (page.value.kind === 'terminal') return
    page.value =
      bound?.phase === 'pending' && !isParked(bound)
        ? { kind: 'waiting', operation: bound }
        : { kind: 'unconfirmed' }
  }

  function applyRecoveredOperation(
    recovered: RecoveredOperation,
    options: Pick<BillingRecoverOptions, 'operation'>,
  ) {
    if (requiresNewPurchase)
      return followRefusedPurchase(
        recovered.status === 'ok' ? recovered.value : undefined,
      )
    if (recovered.status === 'ok' && options.operation !== undefined) {
      const bound =
        recovered.value?.kind === 'topup' &&
        recovered.value.id === options.operation.id
          ? recovered.value
          : undefined
      if (
        purchaseId !== undefined &&
        bound?.phase === 'failed' &&
        bound.id !== held?.previousOperationId
      )
        held = undefined
      recordCarriedBalance(bound)
    }
    dispatch(reconciledEvent(recovered, 'topup'))
    if (page.value.kind === 'capture' && (hostedTax.value || hasFrozenTerms()))
      refuseUnpayablePurchase()
  }

  function refuseUnpayablePurchase() {
    if (purchaseHasPaymentPath()) return
    page.value = {
      kind: 'refused',
      server: { code: PURCHASE_NOT_PAYABLE_HERE },
    }
  }

  function reconcile(): Promise<RecoveredOperation | undefined> {
    const run = reconcileOnce()
    latest = run.then(() => undefined)
    return run
  }

  async function readSaved(): Promise<SavedArrival> {
    const mine = ++savedGeneration
    savedMethods.value = []
    savedMethodsRead.value = false
    const read = await paymentMethods.read()
    if (read.status !== 'ok') return 'failed'
    if (mine === savedGeneration) {
      savedMethods.value = read.value.methods
      savedMethodsRead.value = true
    }
    return eligibleCards(read.value.methods).length
  }

  async function quoteEvent(
    quoted: TopupQuoteResult,
    saved: Promise<SavedArrival>,
  ): Promise<CheckoutPageEvent> {
    if (
      quoted.status === 'error' &&
      quoted.code === 'INVALID_AMOUNT' &&
      quoted.details?.reason === 'above_max'
    )
      return {
        type: 'notAllowed',
        server: {
          code: quoted.code,
          details: quoted.details,
          ...('serverMessage' in quoted &&
          typeof quoted.serverMessage === 'string'
            ? { message: quoted.serverMessage }
            : {}),
        },
      }
    if (quoted.status !== 'ok')
      return { type: 'unavailable', code: quoted.code }
    if (!paysOnce.value)
      return { type: 'quoted', reactivation: false, method: 'on_file' }
    const [cards, stripeKey] = await Promise.all([saved, stripeKeyRead])
    return {
      type: 'quoted',
      reactivation: false,
      method: 'collect',
      saved: cards,
      ...(stripeKey === undefined ? { element: 'failed' as const } : {}),
    }
  }

  function canStartHostedPurchase() {
    return (
      hostedTax.value &&
      purchaseId !== undefined &&
      (enrollment.value.kind !== 'offered' ||
        quote.value?.amountCents === amountCents) &&
      enrollment.value.kind !== 'blocked' &&
      purchaseOperationId === undefined
    )
  }

  function hasFrozenTerms() {
    const purchase = purchaseState.value
    return (
      purchase?.effectiveMonthlyBudgetCents !== undefined ||
      purchase?.autoTopUpConsentToken !== undefined
    )
  }

  function purchaseHasPaymentPath() {
    if (purchaseId === undefined) return true
    const recovery = carriedBalanceOffer.value !== undefined
    if (hostedTax.value) return canStartHostedPurchase() || recovery
    return paysOnce.value && (recovery || !hasFrozenTerms())
  }

  async function readQuote(amount: number) {
    const quoted = await topup.quoteTopup({ amountCents: amount })
    if (isTopupTaxRefusal(quoted)) {
      taxClassificationRefused = true
      paymentPreflight.abort()
      if (freshHostedRequest && !freshHostedRequest.signal.aborted) {
        freshHostedRequest.abort()
        await stopForTaxRefusal()
      } else if (
        purchaseId !== undefined &&
        held !== undefined &&
        page.value.kind === 'capture' &&
        !isLocked(page.value)
      ) {
        await stopForTaxRefusal()
      }
    }
    return quoted
  }

  async function readCapture() {
    if (taxClassificationRefused) {
      await latest
      return dispatch(TAX_CLASSIFICATION_REFUSAL)
    }
    if (amountCents === undefined) return
    const saved = readSaved()
    const [allowed, quoted, inPage] = await Promise.all([
      capabilities.read(),
      readQuote(amountCents),
      inPageTopup,
    ])
    if (quoted.status === 'ok') quote.value = quoted.value
    await latest
    if (isTopupTaxRefusal(quoted)) {
      const current = page.value
      if (
        purchaseId !== undefined &&
        current.kind === 'waiting' &&
        !tracksOperation(current.operation)
      )
        await reconcile()
    }
    const refusal = await readCaptureRefusal()
    interactiveAllowed.value = inPage && !hostedTax.value
    const event =
      capabilityStop(allowed) ?? refusal ?? (await quoteEvent(quoted, saved))
    await latest
    refuseMismatchedRecovery()
    if (
      event === TAX_CLASSIFICATION_REFUSAL &&
      page.value.kind === 'refused' &&
      'server' in page.value
    ) {
      showTaxRefusalForStoppedPurchase(page.value.server.code)
      return
    }
    if (revisited(page.value)) return dispatch({ type: 'notAllowed' })
    if (event.type === 'quoted' && !purchaseHasPaymentPath())
      return dispatch({
        type: 'notAllowed',
        server: { code: PURCHASE_NOT_PAYABLE_HERE },
      })
    dispatch(event)
  }

  async function retrySaved() {
    dispatch({ type: 'savedRetried' })
    const cards = await readSaved()
    dispatch(
      cards === 'failed'
        ? { type: 'savedFailed' }
        : { type: 'savedLoaded', count: cards },
    )
  }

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

  function onPaymentPhase(phase: StripePaymentPhase) {
    if (phase.phase === 'payment_element_ready' && phase.element === 'payment')
      dispatch({ type: 'elementReady' })
    else if (phase.phase === 'payment_element_failed')
      dispatch({ type: 'elementFailed' })
  }

  if (page.value.kind === 'resolving') {
    void reconcile()
    void readCapture()
  }

  watch(purchase.operation, (operation) => {
    if (operation === undefined || !tracksOperation(operation)) return
    if (unboundReceipt(operation)) {
      const current = page.value
      if (current.kind === 'waiting' && current.operation.id === operation.id) {
        page.value = { kind: 'unconfirmed' }
        void reconcile()
      }
      return
    }
    if (requiresNewPurchase) return followRefusedPurchase(operation)
    if (operation.phase === 'failed' && operation.id === purchaseOperationId)
      recordCarriedBalance(operation)
    dispatch({ type: 'operationChanged', operation, ...outcomeFor(operation) })
    const watching =
      page.value.kind === 'waiting' || page.value.kind === 'unconfirmed'
    if (operation.phase === 'timed_out' && watching) void reconcile()
  })

  const awaitingReceipt = computed(
    () =>
      page.value.kind === 'terminal' &&
      !page.value.operation &&
      paidRecovery.value !== undefined,
  )
  let receiptChecksLeft = Math.ceil(
    OPERATION_POLL_BUDGET.defaultMs / OPERATION_POLL_TIMING.parkedMs,
  )
  const recheck = useIntervalFn(
    () => {
      if (purchaseRecoveryRead && purchaseOperationId !== undefined) return
      if (awaitingReceipt.value && --receiptChecksLeft === 0) recheck.pause()
      void reconcile()
    },
    OPERATION_POLL_TIMING.parkedMs,
    { immediate: false },
  )
  watch(
    () => awaitingServer(page.value) || awaitingReceipt.value,
    (awaiting) => (awaiting ? recheck.resume() : recheck.pause()),
  )

  function followPaidEnrollment(
    purchase: TopupPurchaseState,
    recovery: PurchaseRecovery,
  ) {
    purchaseState.value = purchase
    if (page.value.kind === 'terminal') {
      if (page.value.operation || paidRecovery.value) return
      if (recovery.kind === 'paid') {
        const activation = purchase.autoTopUpActivation
        if (activation === 'failed' || activation === 'on')
          receiptLookup.start()
        return
      }
    }
    if (recovery.kind !== 'follow') return stopPurchase(recovery)
    paidRecovery.value = recovery
    if (page.value.kind === 'capture')
      dispatch({ type: 'payRejectedAsPending' })
    return reconcile()
  }

  const activationOutcome = computed(() => {
    const current = page.value
    if (current.kind !== 'terminal') return undefined
    const operation = current.operation
    const receipt =
      operation?.phase === 'succeeded' ? operation.receipt : undefined
    const paid = paidPurchase.value
    if (paid?.autoTopUpActivation === undefined) return receipt
    if (paid.autoTopUpActivation !== 'pending') return paid
    if (!paid.billingOpId || operation?.id !== paid.billingOpId) return paid
    if (
      receipt?.autoTopUpActivation === 'on' ||
      receipt?.autoTopUpActivation === 'failed'
    )
      return receipt
    return paid
  })
  const awaitingActivation = computed(() => {
    if (page.value.kind !== 'terminal') return false
    const activation = activationOutcome.value?.autoTopUpActivation
    if (activation === 'on' || activation === 'failed') return false
    return (
      processingEnrollment.value ||
      paidPurchase.value?.autoTopUpActivation === 'pending'
    )
  })
  const activationUnconfirmed = shallowRef(false)
  let checkingActivation = false
  let activationChecksLeft = 0
  async function checkActivation() {
    if (!purchaseId || checkingActivation || activationChecksLeft === 0) return
    activationChecksLeft--
    checkingActivation = true
    try {
      const read = await topup.readTopupPurchase(purchaseId)
      if (
        activationPoll.isActive.value &&
        awaitingActivation.value &&
        read.status === 'ok' &&
        read.value.purchaseId === purchaseId &&
        read.value.status === 'paid'
      )
        await followPaidEnrollment(read.value, purchaseRecovery(read))
    } finally {
      checkingActivation = false
      if (activationChecksLeft === 0 && awaitingActivation.value) {
        activationPoll.pause()
        activationUnconfirmed.value = true
      }
    }
  }
  const activationPoll = useIntervalFn(
    () => void checkActivation(),
    OPERATION_POLL_TIMING.parkedMs,
    { immediate: false },
  )
  watch(awaitingActivation, (pending) => {
    activationUnconfirmed.value = false
    if (!pending) return activationPoll.pause()
    activationChecksLeft = Math.ceil(
      OPERATION_POLL_BUDGET.defaultMs / OPERATION_POLL_TIMING.parkedMs,
    )
    activationPoll.resume()
    if (processingEnrollment.value) void checkActivation()
  })

  const reopening = shallowRef(false)
  watch(
    () => challengeToReopen(page.value),
    async (clientSecret) => {
      reopening.value = clientSecret !== undefined
      if (clientSecret === undefined) return
      const leavesPage = await challengePort
        .leavesPage(clientSecret)
        .catch(() => true)
      if (challengeToReopen(page.value) !== clientSecret) return
      if (!leavesPage) purchase.continueVerification()
      reopening.value = false
    },
  )

  const canPay = computed(
    () =>
      (enrollment.value.kind !== 'offered' || enrollmentConfirmed.value) &&
      !offersCarriedBalanceCheckout.value &&
      (hostedTax.value || !hasFrozenTerms()) &&
      railAcceptsPay(page.value) &&
      quote.value !== undefined &&
      !moneyInFlight.value,
  )

  let payGeneration = 0
  onScopeDispose(() => payGeneration++)
  const billedWorkspace = useBilledWorkspace()

  function attemptFor(choice: NonNullable<PayChoice>): HeldAttempt | undefined {
    const returnUrl =
      arrival &&
      topupReturnUrl(arrival, billedWorkspace(), window.location.origin)
    const payment = interactivePaymentOf(choice, returnUrl)
    if (held !== undefined && isSamePayment(held.payment, payment)) return held
    if (payment === undefined) return undefined
    held = {
      payment,
      idempotencyKey: crypto.randomUUID(),
      previousOperationId: purchaseOperationId,
    }
    return held
  }

  async function send(
    attempt: HeldAttempt,
    amount: number,
  ): Promise<TopupResult> {
    if (purchaseId !== undefined)
      operationsBeforePay = new Set(lifecycle.getSnapshot().map(({ id }) => id))
    try {
      const result = await topup.createInteractiveTopup({
        amountCents: amount,
        payment: attempt.payment,
        idempotencyKey: attempt.idempotencyKey,
        signal: paymentPreflight.signal,
        ...(purchaseId === undefined ? {} : { purchaseId }),
        ...(autoTopUp === undefined
          ? {}
          : { autoTopUp: topupAutoTopUpOf(autoTopUp) }),
      })
      if (held === attempt && settlesAttempt(result)) held = undefined
      return result
    } finally {
      operationsBeforePay = undefined
    }
  }

  function sendFor(
    choice: PayChoice,
    amount: number,
  ): (() => Promise<TopupResult>) | typeof CARD_REQUIRED | undefined {
    if (!paysOnce.value) return () => purchase.submit()
    if (choice === undefined) return undefined
    const attempt = attemptFor(choice)
    if (attempt === undefined) return CARD_REQUIRED
    return () => send(attempt, amount)
  }

  async function stopForTaxRefusal() {
    taxClassificationRefused = true
    if (purchaseId !== undefined || moneyInFlight.value) {
      dispatch({ type: 'payRejectedAsPending' })
      await reconcile()
    }
    return dispatch({
      type: 'requoteStopped',
      stop: TAX_CLASSIFICATION_REFUSAL,
    })
  }

  async function follow(verdict: PayVerdict) {
    if (verdict.kind === 'settled') return dispatch({ type: 'paySettled' })
    if (verdict.kind !== 'outcome') return
    const { outcome } = verdict
    if (
      outcome.kind === 'processing_error' &&
      'code' in outcome &&
      outcome.code === TOPUP_TAX_CLASSIFICATION_REQUIRED
    ) {
      return stopForTaxRefusal()
    }
    if (outcome.kind === 'reconciling') {
      dispatch({
        type: 'payRejectedAsPending',
        ...(outcome.because === undefined ? {} : { because: outcome.because }),
      })
      return reconcile()
    }
    if (!paysOnce.value) purchase.reset()
    dispatch({ type: 'payFailed', outcome })
  }

  function hostedPurchaseBinding(
    carriedBalance?: CarriedBalanceCheckoutBinding,
  ) {
    if (carriedBalance !== undefined) return { carriedBalance }
    if (enrollment.value.kind === 'offered' && enrollmentConfirmed.value)
      return { purchaseId, autoTopUpConsentToken: enrollment.value.token }
    if (hostedTax.value && purchaseId !== undefined) return { purchaseId }
    return undefined
  }

  async function openEnrollmentPurchase(
    mine: number,
    amount: number,
    choice: EntryAutoTopUp,
    signal?: AbortSignal,
  ) {
    const workspace = billedWorkspace()
    const opened = await topup.createTopupPurchase({
      amountCents: amount,
      autoTopUp: topupAutoTopUpOf(choice),
      signal,
    })
    if (mine !== payGeneration || signal?.aborted) return
    if (!arrival || workspace !== billedWorkspace())
      return stopPurchase({ kind: 'restart' })
    if (opened.status !== 'ok') return follow(refusalVerdict(opened))
    const url = topupReturnUrl(
      { ...arrival, purchaseId: opened.value.purchaseId },
      workspace,
      window.location.origin,
    )
    if (!url || opened.value.amountCents !== amount)
      return stopPurchase({ kind: 'restart' })
    window.location.replace(url)
  }

  async function requestHostedCheckout(
    mine: number,
    amount: number,
    carriedBalance?: CarriedBalanceCheckoutBinding,
  ) {
    if (requiresNewPurchase) return
    if (carriedBalance === undefined && taxClassificationRefused)
      return stopForTaxRefusal()
    const request =
      carriedBalance === undefined ? new AbortController() : undefined
    freshHostedRequest?.abort()
    freshHostedRequest = request
    try {
      await sendHostedCheckout(mine, amount, carriedBalance, request?.signal)
    } finally {
      if (freshHostedRequest === request) freshHostedRequest = undefined
    }
  }

  async function sendHostedCheckout(
    mine: number,
    amount: number,
    carriedBalance?: CarriedBalanceCheckoutBinding,
    signal?: AbortSignal,
  ) {
    const choice = autoTopUp
    const binding = hostedPurchaseBinding(carriedBalance)
    if (!purchaseId && choice && hostedTax.value)
      return openEnrollmentPurchase(mine, amount, choice, signal)
    const result = await topup.createHostedTopupCheckout({
      amountCents: amount,
      returnUrl: new URL(TOPUP_RETURN_PATH, window.location.origin).href,
      ...binding,
      ...(signal && { signal }),
      ...(choice === undefined ? {} : { autoTopUp: topupAutoTopUpOf(choice) }),
    })
    if (mine !== payGeneration || signal?.aborted) return
    if (result.status === 'ok') return window.location.assign(result.url)
    if (
      !purchaseId &&
      choice &&
      'serverCode' in result &&
      matchesServerCode(result, 'TOPUP_ENROLLMENT_PURCHASE_REQUIRED')
    )
      return openEnrollmentPurchase(mine, amount, choice, signal)
    if (
      binding !== undefined &&
      'serverCode' in result &&
      matchesServerCode(result, 'TOPUP_CHECKOUT_NOT_PAYABLE')
    ) {
      requiresNewPurchase = true
      purchaseOperationId = undefined
      dispatch({ type: 'payRejectedAsPending' })
      return reconcile()
    }
    await follow(refusalVerdict(result))
  }

  function refusePay(code: string) {
    dispatch({ type: 'payFailed', outcome: { kind: 'processing_error', code } })
  }

  function trackDirectAttempt(result: TopupResult) {
    if (
      purchaseId !== undefined &&
      (result.status === 'ok' || result.status === 'declined') &&
      result.operation.kind === 'topup'
    ) {
      purchaseOperationId = result.operation.id
      if (result.status === 'ok')
        dispatch({ type: 'operationChanged', operation: result.operation })
    }
    if (result.status === 'declined') recordCarriedBalance(result.operation)
    unsettledOperationId =
      result.status === 'unsettled' ? result.operation.id : undefined
  }

  async function payDirect(choice: PayChoice, amount: number) {
    const run = sendFor(choice, amount)
    if (run === undefined) return
    if (run === CARD_REQUIRED) return refusePay(CARD_REQUIRED)
    const mine = ++payGeneration
    dispatch({ type: 'paySubmitted' })
    await stripeKeyRead
    if (mine !== payGeneration) return
    if (taxClassificationRefused) return stopForTaxRefusal()
    const result = await run()
    if (mine !== payGeneration) return
    if (
      paymentPreflight.signal.aborted &&
      result.status === 'error' &&
      result.code === 'SUPERSEDED'
    )
      return stopForTaxRefusal()
    const verdict = paysOnce.value
      ? interactiveVerdictOf(result)
      : topupVerdictOf(result)
    if (mustReviewAtStripe(result)) {
      hostedRequiredOnPay.value = true
      held = undefined
      page.value = RESOLVING
      void reconcile()
      return readCapture()
    }
    trackDirectAttempt(result)
    if (purchaseId !== undefined && endedUnpaidUnderItsKey(result))
      return rereadPurchaseBefore(verdict, mine)
    await follow(verdict)
  }

  async function rereadPurchaseBefore(verdict: PayVerdict, mine: number) {
    dispatch({ type: 'payRejectedAsPending' })
    const recovered = await reconcile()
    if (mine !== payGeneration) return
    const current = page.value
    if (
      recovered?.status === 'ok' &&
      current.kind === 'capture' &&
      current.outcome === undefined &&
      carriedBalanceOffer.value === undefined
    )
      await follow(verdict)
  }

  async function pay(choice: PayChoice) {
    if (requiresNewPurchase || !canPay.value || amountCents === undefined)
      return
    if (taxClassificationRefused) return stopForTaxRefusal()
    if (canStartHostedPurchase()) return startHostedCheckout(amountCents)
    const goesHosted =
      hostedTax.value ||
      (autoTopUp !== undefined && autoTopUpPayGoesHosted.value)
    if (refusesUnboundPay(purchaseId !== undefined, paysOnce.value, goesHosted))
      return refusePay(PURCHASE_NOT_PAYABLE_HERE)
    if (goesHosted) return startHostedCheckout(amountCents)
    return payDirect(choice, amountCents)
  }

  const offersHostedMethods = computed(
    () =>
      !offersCarriedBalanceCheckout.value &&
      hostedMethodsAllowed.value &&
      paysOnce.value &&
      autoTopUp === undefined &&
      page.value.kind === 'capture',
  )

  const canPayHosted = computed(() => {
    const current = page.value
    return (
      current.kind === 'capture' &&
      current.attempt.kind !== 'sent' &&
      current.outcome?.kind !== 'reconciling' &&
      quote.value !== undefined &&
      !moneyInFlight.value
    )
  })

  async function payWithHostedMethods() {
    if (
      !canPayHosted.value ||
      !offersHostedMethods.value ||
      amountCents === undefined
    )
      return
    return startHostedCheckout(amountCents)
  }

  async function payCarriedBalanceCheckout() {
    const offer = carriedBalanceOffer.value
    if (
      !offersCarriedBalanceCheckout.value ||
      !canPayHosted.value ||
      offer === undefined
    )
      return
    if (purchaseId === undefined) return
    const mine = ++payGeneration
    dispatch({ type: 'paySubmitted' })
    return requestHostedCheckout(mine, offer.amountCents, {
      purchaseId,
      expectedBillingOpId: offer.id,
    })
  }

  function needsReconciliation(purchase: TopupPurchaseState) {
    return (
      purchase.status !== 'open' ||
      (hostedTax.value && purchase.billingOpId !== undefined)
    )
  }

  async function startHostedCheckout(amount: number) {
    const mine = ++payGeneration
    dispatch({ type: 'paySubmitted' })
    if (purchaseId === undefined) return requestHostedCheckout(mine, amount)
    const read = await topup.readTopupPurchase(purchaseId)
    if (mine !== payGeneration) return
    const recovery = purchaseRecovery(read, refusesOpenPurchase())
    if (read.status !== 'ok')
      return recovery.kind === 'ended'
        ? stopPurchase(recovery)
        : follow(refusalVerdict(read))
    if (read.value.purchaseId !== purchaseId)
      return stopPurchase({ kind: 'restart' })
    if (
      read.value.status === 'paid' &&
      (enrollment.value.kind === 'offered' || read.value.autoTopUpActivation)
    )
      return followPaidEnrollment(read.value, recovery)
    if (recovery.kind !== 'follow') return stopPurchase(recovery)
    if (needsReconciliation(read.value)) {
      dispatch({ type: 'payRejectedAsPending' })
      return reconcile()
    }
    if (
      !sameHostedEnrollment(
        enrollment.value,
        hostedEnrollmentOf(arrival, read.value),
      )
    )
      return stopPurchase({ kind: 'restart' })
    return requestHostedCheckout(mine, amount)
  }

  const { returnLink, openedByScript, close } = useCheckoutExit(page)
  const settingsLink = computed(() => platformBillingUrl(billedWorkspace()))

  function retryLoad() {
    void reconcile()
    dispatch({ type: 'retried' })
  }

  return {
    page: shallowReadonly(page),
    quote: shallowReadonly(quote),
    savedMethods: offeredMethods,
    paysOnce,
    autoTopUpConsent,
    enrollmentConfirmed,
    activationUnconfirmed,
    activationOutcome,
    autoTopUpPaysHosted,
    hostedTax,
    onPaymentPhase,
    retryElement: () => dispatch({ type: 'elementRetried' }),
    retrySaved: () => void retrySaved(),
    retryColumn,
    selectTab: (tab: PaymentTab) => dispatch({ type: 'tabSelected', tab }),
    canPay,
    returnLink,
    settingsLink,
    openedByScript,
    close,
    retryLoad,
    reconcile,
    pay,
    offersHostedMethods,
    canPayHosted,
    payWithHostedMethods,
    offersCarriedBalanceCheckout,
    payCarriedBalanceCheckout,
    reopening: shallowReadonly(reopening),
    continueVerification: purchase.continueVerification,
  }
}
