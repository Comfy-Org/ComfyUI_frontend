import type {
  BillingFailure,
  BillingOperationKind,
  BillingOperationState,
  BillingPlansData,
  CancelRefusalCode,
  CapabilityDenialReason,
  PaymentReasonKey,
  PendingBillingOperation,
  SubscriptionPreview,
  TerminalBillingOperation,
} from '@comfyorg/account-core/billing'
import {
  isAutoTopUpActivating,
  isGrantLanding,
} from '@comfyorg/account-core/billing'

type ElementStatus = 'loading' | 'ready' | 'failed'

export interface ScheduledChange {
  readonly plan: Pick<BillingPlansData['plans'][number], 'tier' | 'duration'>
  readonly effectiveAt: string
}

export interface ServerRefusal {
  readonly code: string
  readonly message?: string
  readonly details?: BillingFailure['details']
}

type SavedStatus = 'loading' | 'ready' | 'none' | 'failed'

export type PaymentTab = 'saved' | 'new'

export type SavedArrival = number | 'failed'

type PaymentRail =
  | {
      readonly method: 'collect'
      readonly element: ElementStatus
      readonly saved: SavedStatus
      readonly tab: PaymentTab
    }
  | { readonly method: 'on_file' }

type CollectRail = Extract<PaymentRail, { method: 'collect' }>

export type InlineOutcome =
  | {
      readonly kind: 'declined'
      readonly reason?: PaymentReasonKey
      readonly replacePaymentMethod?: true
      readonly operationId?: string
    }
  | { readonly kind: 'processing_error'; readonly operationId?: string }
  | {
      readonly kind: 'processing_error'
      readonly code: string
      readonly serverMessage?: string
      readonly details?: BillingFailure['details']
    }
  | { readonly kind: 'not_completed'; readonly operationId?: string }
  | { readonly kind: 'not_verified'; readonly operationId?: string }
  | { readonly kind: 'price_updated' }
  | { readonly kind: 'promo_expired'; readonly code: string }
  | { readonly kind: 'reconciling'; readonly because?: Recheck }

export type Recheck = 'unanswered' | 'rate_limited'

export type Reactivation = 'not_required' | 'required' | 'invalid' | 'confirmed'

type PaymentCancel = 'canceling' | 'unanswered' | CancelRefusalCode

export type Attempt =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'sent'
      readonly redirectMethod?: string
      readonly quote?: SubscriptionPreview
      readonly operation?: PendingBillingOperation
      readonly cancel?: PaymentCancel
    }

const IDLE: Attempt = { kind: 'idle' }

type Capture = {
  readonly kind: 'capture'
  readonly rail: PaymentRail
  readonly reactivation: Reactivation
  readonly attempt: Attempt
  readonly outcome?: InlineOutcome
  readonly canceled?: string
}

type Attribution = 'started' | 'returned' | 'followed' | 'settled'

export type LoadFailure = 'capabilities' | 'quote' | 'recheck' | 'tax_address'

export type CheckoutPage =
  | {
      readonly kind: 'resolving'
      readonly outcome?: InlineOutcome
      readonly settled?: TerminalBillingOperation
      readonly canceled?: string
    }
  | {
      readonly kind: 'refused'
      readonly reason: CapabilityDenialReason
      readonly scheduled?: ScheduledChange
    }
  | { readonly kind: 'refused'; readonly server: ServerRefusal }
  | {
      readonly kind: 'unavailable'
      readonly cause: LoadFailure
      readonly code: string
    }
  | {
      readonly kind: 'plan_unavailable'
      readonly reason: PlanUnavailableReason
    }
  | Capture
  | {
      readonly kind: 'waiting'
      readonly operation: PendingBillingOperation
      readonly sibling?: true
      readonly unanswered?: true
      readonly rail?: PaymentRail
      readonly cancel?: PaymentCancel
    }
  | {
      readonly kind: 'unconfirmed'
      readonly operationId?: string
      readonly topupSupportReference?: string
      readonly sibling?: true
      readonly needsSupport?: true
    }
  | {
      readonly kind: 'terminal'
      readonly operation?: TerminalBillingOperation
      readonly attribution: Attribution
      readonly quote?: SubscriptionPreview
    }

export type OperationOutcome = Exclude<
  InlineOutcome,
  { kind: 'reconciling' | 'price_updated' }
>

export type CheckoutPageEvent =
  | {
      readonly type: 'refused'
      readonly reason: CapabilityDenialReason
      readonly scheduled?: ScheduledChange
    }
  | {
      readonly type: 'unavailable'
      readonly code: string
      readonly httpStatus?: number
    }
  | {
      readonly type: 'capabilitiesFailed'
      readonly code: string
      readonly httpStatus?: number
    }
  | { readonly type: 'recheckFailed'; readonly code: string }
  | { readonly type: 'taxAddressUnavailable' }
  | { readonly type: 'planUnavailable'; readonly reason: PlanUnavailableReason }
  | { readonly type: 'notAllowed'; readonly server?: ServerRefusal }
  | { readonly type: 'retried' }
  | ({
      readonly type: 'quoted'
      readonly reactivation: boolean
      readonly expiredPromo?: string
    } & (
      | {
          readonly method: 'collect'
          readonly saved: SavedArrival
          readonly element?: 'failed'
        }
      | { readonly method: 'on_file' }
    ))
  | { readonly type: 'elementReady' }
  | { readonly type: 'elementFailed' }
  | { readonly type: 'elementRetried' }
  | { readonly type: 'savedLoaded'; readonly count: number }
  | { readonly type: 'savedFailed' }
  | { readonly type: 'savedRetried' }
  | { readonly type: 'tabSelected'; readonly tab: PaymentTab }
  | { readonly type: 'reactivationConfirmed'; readonly confirmed: boolean }
  | { readonly type: 'consentMissing' }
  | {
      readonly type: 'paySubmitted'
      readonly redirectMethod?: string
      readonly quote?: SubscriptionPreview
    }
  | {
      readonly type: 'payFailed'
      readonly outcome: Exclude<InlineOutcome, { kind: 'reconciling' }>
    }
  | { readonly type: 'payRejectedAsPending'; readonly because?: Recheck }
  | { readonly type: 'payScopeChanged' }
  | { readonly type: 'paySettled' }
  | {
      readonly type: 'requoted'
      readonly reactivation: boolean
      readonly priceUpdated: boolean
      readonly expiredPromo?: string
    }
  | { readonly type: 'requoteFailed'; readonly code: string }
  | { readonly type: 'requoteStopped'; readonly stop: StopEvent }
  | {
      readonly type: 'reconciled'
      readonly operation: BillingOperationState | undefined
      readonly outcome?: OperationOutcome
      readonly follows: BillingOperationKind
    }
  | {
      readonly type: 'operationChanged'
      readonly operation: BillingOperationState
      readonly outcome?: OperationOutcome
    }
  | { readonly type: 'cancelRequested' }
  | { readonly type: 'paymentCanceled'; readonly operationId: string }
  | { readonly type: 'cancelRefused'; readonly code: CancelRefusalCode }
  | { readonly type: 'cancelFailed' }
  | {
      readonly type: 'cancelStillPending'
      readonly operation: PendingBillingOperation
    }
  | { readonly type: 'cancelUnconfirmed'; readonly operationId: string }

export const RESOLVING: CheckoutPage = { kind: 'resolving' }

export type PlanUnavailableReason =
  | 'retired'
  | 'team_stop_missing'
  | 'amount_invalid'
  | 'unreadable'

export const UNREADABLE_LINK: CheckoutPage = {
  kind: 'plan_unavailable',
  reason: 'unreadable',
}

export const INVALID_AMOUNT_LINK: CheckoutPage = {
  kind: 'plan_unavailable',
  reason: 'amount_invalid',
}

function arrivedRail(
  saved: SavedArrival,
  element: ElementStatus = 'loading',
): CollectRail {
  if (saved === 'failed')
    return { method: 'collect', element, saved, tab: 'saved' }
  return saved > 0
    ? { method: 'collect', element, saved: 'ready', tab: 'saved' }
    : { method: 'collect', element, saved: 'none', tab: 'new' }
}

function withCollect(
  page: CheckoutPage,
  change: (rail: CollectRail) => CollectRail | undefined,
): CheckoutPage {
  if (page.kind !== 'capture' || page.rail.method !== 'collect') return page
  const next = change(page.rail)
  return next === undefined ? page : { ...page, rail: next }
}

function withCapture(
  page: CheckoutPage,
  change: (capture: Capture) => Capture | undefined,
): CheckoutPage {
  if (page.kind !== 'capture' || page.outcome?.kind === 'reconciling')
    return page
  return change(page) ?? page
}

function leavingCapture(page: CheckoutPage, next: CheckoutPage): CheckoutPage {
  return page.kind === 'capture' ? next : page
}

const reactivationOf = (required: boolean): Reactivation =>
  required ? 'required' : 'not_required'

function settledSaved(rail: CollectRail, count: number): CollectRail {
  return count > 0
    ? { ...rail, saved: 'ready' }
    : { ...rail, saved: 'none', tab: 'new' }
}

function requoteNotice(
  event: Extract<CheckoutPageEvent, { type: 'requoted' }>,
): Pick<Capture, 'outcome'> {
  if (event.expiredPromo !== undefined)
    return { outcome: { kind: 'promo_expired', code: event.expiredPromo } }
  return event.priceUpdated ? { outcome: { kind: 'price_updated' } } : {}
}

type StopEvent = Extract<
  CheckoutPageEvent,
  {
    type:
      | 'refused'
      | 'unavailable'
      | 'capabilitiesFailed'
      | 'recheckFailed'
      | 'planUnavailable'
      | 'taxAddressUnavailable'
      | 'notAllowed'
  }
>

const STOP_EVENT: Readonly<Record<StopEvent['type'], true>> = {
  refused: true,
  unavailable: true,
  capabilitiesFailed: true,
  recheckFailed: true,
  planUnavailable: true,
  taxAddressUnavailable: true,
  notAllowed: true,
}

function isStopEvent(event: CheckoutPageEvent): event is StopEvent {
  return Object.hasOwn(STOP_EVENT, event.type)
}

function stoppedOn(
  page: Extract<CheckoutPage, { kind: 'resolving' }>,
  event: StopEvent,
): CheckoutPage {
  switch (event.type) {
    case 'notAllowed':
      return notSoldOn(page, event)
    case 'refused':
      return {
        kind: 'refused',
        reason: event.reason,
        ...(event.scheduled === undefined
          ? {}
          : { scheduled: event.scheduled }),
      }
    case 'taxAddressUnavailable':
      return {
        kind: 'unavailable',
        cause: 'tax_address',
        code: 'TAX_ADDRESS_FORM_UNAVAILABLE',
      }
    case 'unavailable':
      return { kind: 'unavailable', cause: 'quote', code: event.code }
    case 'capabilitiesFailed':
      return { kind: 'unavailable', cause: 'capabilities', code: event.code }
    case 'recheckFailed':
      return { kind: 'unavailable', cause: 'recheck', code: event.code }
    case 'planUnavailable':
      return { kind: 'plan_unavailable', reason: event.reason }
  }
}

function notSoldOn(
  page: Extract<CheckoutPage, { kind: 'resolving' }>,
  event: Extract<CheckoutPageEvent, { type: 'notAllowed' }>,
): CheckoutPage {
  const successThisTabSaw = page.settled
  if (successThisTabSaw !== undefined)
    return {
      kind: 'terminal',
      operation: successThisTabSaw,
      attribution: 'settled',
    }
  return event.server === undefined
    ? { kind: 'refused', reason: 'unspecified' }
    : { kind: 'refused', server: event.server }
}

export function reduceCheckoutPage(
  page: CheckoutPage,
  event: CheckoutPageEvent,
): CheckoutPage {
  if (isRailEvent(event)) return reduceRail(page, event)
  if (isAttemptEvent(event)) return reduceAttempt(page, event)
  if (isCancelEvent(event)) return reduceCancel(page, event)
  if (isStopEvent(event)) {
    if (page.kind === 'resolving') return stoppedOn(page, event)
    return event.type === 'recheckFailed' ? recheckLost(page) : page
  }
  switch (event.type) {
    case 'payScopeChanged':
      return leavingCapture(page, {
        kind: 'unavailable',
        cause: 'recheck',
        code: 'SUPERSEDED',
      })
    case 'requoteStopped':
      return leavingCapture(page, stoppedOn({ kind: 'resolving' }, event.stop))
    case 'requoteFailed':
      return leavingCapture(page, {
        kind: 'unavailable',
        cause: 'quote',
        code: event.code,
      })
    case 'retried':
      return page.kind === 'unavailable' ? RESOLVING : page
    case 'quoted':
      return quotedOn(page, event)
    case 'reconciled':
      return event.operation === undefined
        ? nothingPending(page)
        : followed(
            page,
            event.operation,
            event.outcome,
            event.operation.kind === event.follows,
          )
    case 'operationChanged':
      return followed(page, event.operation, event.outcome, true)
  }
}

type CancelEvent = Extract<
  CheckoutPageEvent,
  {
    type:
      | 'cancelRequested'
      | 'cancelRefused'
      | 'cancelFailed'
      | 'cancelStillPending'
      | 'cancelUnconfirmed'
      | 'paymentCanceled'
  }
>

const CANCEL_EVENT: Readonly<Record<CancelEvent['type'], true>> = {
  cancelRequested: true,
  cancelRefused: true,
  cancelFailed: true,
  cancelStillPending: true,
  cancelUnconfirmed: true,
  paymentCanceled: true,
}

function isCancelEvent(event: CheckoutPageEvent): event is CancelEvent {
  return Object.hasOwn(CANCEL_EVENT, event.type)
}

function reduceCancel(page: CheckoutPage, event: CancelEvent): CheckoutPage {
  switch (event.type) {
    case 'cancelRequested':
      return cancelTarget(page) === undefined
        ? page
        : withCancel(page, 'canceling')
    case 'cancelRefused':
      return isCanceling(page) ? withCancel(page, event.code) : page
    case 'cancelFailed':
      return isCanceling(page) ? withCancel(page, 'unanswered') : page
    case 'cancelStillPending':
      return page.kind === 'waiting' && page.operation.id === event.operation.id
        ? { ...page, operation: event.operation, cancel: 'unanswered' }
        : { kind: 'waiting', operation: event.operation, cancel: 'unanswered' }
    case 'cancelUnconfirmed':
      return { kind: 'unconfirmed', operationId: event.operationId }
    case 'paymentCanceled':
      return canceled(page, event.operationId)
  }
}

function cancelOf(page: CheckoutPage): PaymentCancel | undefined {
  if (page.kind === 'waiting') return page.cancel
  return page.kind === 'capture' && page.attempt.kind === 'sent'
    ? page.attempt.cancel
    : undefined
}

const isCanceling = (page: CheckoutPage) => cancelOf(page) === 'canceling'

export function cancelingOperationId(page: CheckoutPage): string | undefined {
  if (!isCanceling(page)) return undefined
  if (page.kind === 'waiting') return page.operation.id
  return page.kind === 'capture' && page.attempt.kind === 'sent'
    ? page.attempt.operation?.id
    : undefined
}

export const isCancelAsked = (page: CheckoutPage) =>
  cancelOf(page) !== undefined

function withCancel(
  page: CheckoutPage,
  cancel: PaymentCancel | undefined,
): CheckoutPage {
  if (page.kind === 'waiting') return { ...page, cancel }
  if (page.kind !== 'capture' || page.attempt.kind !== 'sent') return page
  return { ...page, attempt: { ...page.attempt, cancel } }
}

export function cancelTarget(page: CheckoutPage): string | undefined {
  if (page.kind !== 'capture' && page.kind !== 'waiting') return undefined
  const phase = submitPhaseOf(page)
  return (phase.kind === 'challenge' || phase.kind === 'payment_action') &&
    phase.cancel === 'offered'
    ? phase.operation.id
    : undefined
}

function namesOperation(
  outcome: InlineOutcome | undefined,
  operationId: string,
): boolean {
  return (
    outcome !== undefined &&
    'operationId' in outcome &&
    outcome.operationId === operationId
  )
}

function canceled(page: CheckoutPage, operationId: string): CheckoutPage {
  switch (page.kind) {
    case 'waiting':
      return page.operation.id === operationId
        ? { kind: 'resolving', canceled: operationId }
        : page
    case 'resolving':
      return namesOperation(page.outcome, operationId)
        ? { kind: 'resolving', canceled: operationId }
        : { ...page, canceled: operationId }
    case 'capture':
      return { ...canceledInCapture(page, operationId), canceled: operationId }
    default:
      return page
  }
}

function canceledInCapture(page: Capture, operationId: string): Capture {
  if (
    page.attempt.kind === 'sent' &&
    page.attempt.operation?.id === operationId
  )
    return { ...page, attempt: IDLE }
  return namesOperation(page.outcome, operationId)
    ? { ...page, outcome: undefined }
    : page
}

const heldForCancel = (
  page: CheckoutPage,
  outcome: OperationOutcome | undefined,
) => outcome !== undefined && isCanceling(page)

function isCanceledHere(
  page: CheckoutPage,
  operation: BillingOperationState,
): boolean {
  return (
    (page.kind === 'capture' || page.kind === 'resolving') &&
    page.canceled === operation.id &&
    operation.phase !== 'succeeded'
  )
}

function arrivedOutcome(
  page: Extract<CheckoutPage, { kind: 'resolving' }>,
  event: Extract<CheckoutPageEvent, { type: 'quoted' }>,
): InlineOutcome | undefined {
  return event.expiredPromo === undefined
    ? page.outcome
    : { kind: 'promo_expired', code: event.expiredPromo }
}

function quotedRail(
  event: Extract<CheckoutPageEvent, { type: 'quoted' }>,
): PaymentRail {
  return event.method === 'collect'
    ? arrivedRail(event.saved, event.element)
    : { method: 'on_file' }
}

function quotedOn(
  page: CheckoutPage,
  event: Extract<CheckoutPageEvent, { type: 'quoted' }>,
): CheckoutPage {
  if (page.kind === 'resolving') return arrived(page, event)
  if (page.kind === 'waiting') return { ...page, rail: quotedRail(event) }
  return page
}

function arrived(
  page: Extract<CheckoutPage, { kind: 'resolving' }>,
  event: Extract<CheckoutPageEvent, { type: 'quoted' }>,
): Capture {
  const outcome = arrivedOutcome(page, event)
  return {
    kind: 'capture',
    rail: quotedRail(event),
    reactivation: reactivationOf(event.reactivation),
    attempt: IDLE,
    ...(outcome === undefined ? {} : { outcome }),
    ...(page.canceled === undefined ? {} : { canceled: page.canceled }),
  }
}

type RailEvent = Extract<
  CheckoutPageEvent,
  {
    type:
      | 'elementReady'
      | 'elementFailed'
      | 'elementRetried'
      | 'savedLoaded'
      | 'savedFailed'
      | 'savedRetried'
      | 'tabSelected'
  }
>

const RAIL_EVENT: Readonly<Record<RailEvent['type'], true>> = {
  elementReady: true,
  elementFailed: true,
  elementRetried: true,
  savedLoaded: true,
  savedFailed: true,
  savedRetried: true,
  tabSelected: true,
}

function isRailEvent(event: CheckoutPageEvent): event is RailEvent {
  return Object.hasOwn(RAIL_EVENT, event.type)
}

function reduceRail(page: CheckoutPage, event: RailEvent): CheckoutPage {
  switch (event.type) {
    case 'elementReady':
      return withCollect(page, (rail) =>
        rail.element === 'loading' ? { ...rail, element: 'ready' } : undefined,
      )
    case 'elementFailed':
      return withCollect(page, (rail) =>
        rail.element === 'failed' ? undefined : { ...rail, element: 'failed' },
      )
    case 'elementRetried':
      return withCollect(page, (rail) =>
        rail.element === 'failed' ? { ...rail, element: 'loading' } : undefined,
      )
    case 'savedLoaded':
      return withCollect(page, (rail) =>
        rail.saved === 'loading' ? settledSaved(rail, event.count) : undefined,
      )
    case 'savedFailed':
      return withCollect(page, (rail) =>
        rail.saved === 'loading' ? { ...rail, saved: 'failed' } : undefined,
      )
    case 'savedRetried':
      return withCollect(page, (rail) =>
        rail.saved === 'failed' ? { ...rail, saved: 'loading' } : undefined,
      )
    case 'tabSelected':
      return withCollect(page, (rail) =>
        rail.saved === 'none' || rail.tab === event.tab
          ? undefined
          : { ...rail, tab: event.tab },
      )
  }
}

type AttemptEvent = Extract<
  CheckoutPageEvent,
  {
    type:
      | 'reactivationConfirmed'
      | 'consentMissing'
      | 'paySubmitted'
      | 'payFailed'
      | 'payRejectedAsPending'
      | 'paySettled'
      | 'requoted'
  }
>

const ATTEMPT_EVENT: Readonly<Record<AttemptEvent['type'], true>> = {
  reactivationConfirmed: true,
  consentMissing: true,
  paySubmitted: true,
  payFailed: true,
  payRejectedAsPending: true,
  paySettled: true,
  requoted: true,
}

function isAttemptEvent(event: CheckoutPageEvent): event is AttemptEvent {
  return Object.hasOwn(ATTEMPT_EVENT, event.type)
}

function reduceAttempt(page: CheckoutPage, event: AttemptEvent): CheckoutPage {
  switch (event.type) {
    case 'reactivationConfirmed':
      return withCapture(page, (capture) =>
        capture.reactivation === 'not_required' ||
        capture.attempt.kind === 'sent'
          ? undefined
          : {
              ...capture,
              reactivation: event.confirmed ? 'confirmed' : 'required',
            },
      )
    case 'consentMissing':
      return withCapture(page, (capture) =>
        needsConsent(capture)
          ? { ...capture, reactivation: 'invalid' }
          : undefined,
      )
    case 'paySubmitted':
      return withCapture(page, ({ outcome: _cleared, ...capture }) => ({
        ...capture,
        attempt: {
          kind: 'sent',
          ...(event.redirectMethod === undefined
            ? {}
            : { redirectMethod: event.redirectMethod }),
          ...(event.quote === undefined ? {} : { quote: event.quote }),
        },
      }))
    case 'payFailed':
      return withCapture(page, (capture) => ({
        ...capture,
        attempt: IDLE,
        outcome: event.outcome,
      }))
    case 'payRejectedAsPending':
      return withCapture(page, (capture) => ({
        ...capture,
        attempt: IDLE,
        outcome: {
          kind: 'reconciling',
          ...(event.because === undefined ? {} : { because: event.because }),
        },
      }))
    case 'paySettled':
      return page.kind === 'capture'
        ? { kind: 'terminal', attribution: 'started', ...quoteOf(page.attempt) }
        : page
    case 'requoted':
      return withCapture(page, ({ outcome: _replaced, ...capture }) => ({
        ...capture,
        attempt: IDLE,
        reactivation: reactivationOf(event.reactivation),
        ...requoteNotice(event),
      }))
  }
}

export function isParked(operation: BillingOperationState): boolean {
  if (operation.phase !== 'pending') return false
  const failedChallenge = operation.challenge?.status === 'failed'
  return (
    (operation.actionUrl === undefined ||
      (failedChallenge && operation.presentation === 'embedded')) &&
    (operation.kind !== 'subscription' ||
      operation.cancelable !== true ||
      failedChallenge) &&
    (operation.serverPhase === 'awaiting_payment_method' ||
      operation.authenticationState === 'failed_retryable') &&
    (operation.kind !== 'subscription' ||
      operation.declineReason === undefined ||
      failedChallenge)
  )
}

function isInFlight(
  operation: BillingOperationState,
): operation is PendingBillingOperation {
  return operation.phase === 'pending' && !isParked(operation)
}

function nothingPending(page: CheckoutPage): CheckoutPage {
  switch (page.kind) {
    case 'waiting':
      return isCanceling(page) || page.cancel === 'unanswered'
        ? page
        : RESOLVING
    case 'unconfirmed':
      return RESOLVING
    case 'capture':
      return page.outcome?.kind === 'reconciling'
        ? { ...page, attempt: IDLE, ...nothingChargedNotice(page.outcome) }
        : page
    default:
      return page
  }
}

function nothingChargedNotice(
  outcome: Extract<InlineOutcome, { kind: 'reconciling' }>,
): Pick<Capture, 'outcome'> {
  return outcome.because === 'rate_limited'
    ? { outcome: { kind: 'processing_error' } }
    : { outcome: undefined }
}

function recheckLost(page: CheckoutPage): CheckoutPage {
  if (page.kind !== 'capture' || page.outcome?.kind !== 'reconciling')
    return page
  return page.outcome.because === 'rate_limited'
    ? { kind: 'unconfirmed' }
    : { kind: 'unconfirmed', sibling: true }
}

export type WaitingOn = 'verifying' | 'settling' | 'received'

export function waitingOn(operation: PendingBillingOperation): WaitingOn {
  if (operation.authenticationState === 'succeeded') return 'received'
  const settling =
    operation.authenticationState === 'processing' &&
    operation.serverPhase === 'in_progress' &&
    operation.actionUrl === undefined
  return settling ? 'settling' : 'verifying'
}

export function awaitingServer(page: CheckoutPage): boolean {
  if (page.kind === 'unconfirmed') return page.needsSupport !== true
  if (cancelOf(page) === 'unanswered') return true
  return (
    page.kind === 'terminal' &&
    page.operation !== undefined &&
    (isGrantLanding(page.operation) || isAutoTopUpActivating(page.operation))
  )
}

export const signupNeedsPaymentSupport = (operation: BillingOperationState) =>
  operation.phase === 'failed' &&
  operation.kind === 'subscription' &&
  operation.recoveryAction === 'contact_support'

const outcomeUnknown = (operation: BillingOperationState) =>
  operation.phase === 'reconciliation_needed' ||
  signupNeedsPaymentSupport(operation)

type Watching = Extract<CheckoutPage, { kind: 'waiting' | 'unconfirmed' }>

interface Provenance {
  readonly sibling?: true
}

function provenanceOf(page: Provenance): Provenance {
  return page.sibling === true ? { sibling: true } : {}
}

const unconfirmed = (
  operation: BillingOperationState,
  from: Provenance = {},
): CheckoutPage => ({
  kind: 'unconfirmed',
  operationId: operation.id,
  ...(signupNeedsPaymentSupport(operation) ? { needsSupport: true } : {}),
  ...provenanceOf(from),
})

function ownsVerdict(page: Watching, operation: BillingOperationState) {
  if (page.sibling !== true) return true
  return (
    operation.phase === 'pending' && operation.challenge?.status === 'failed'
  )
}

function followed(
  page: CheckoutPage,
  operation: BillingOperationState,
  outcome: OperationOutcome | undefined,
  bound: boolean,
): CheckoutPage {
  if (isCanceledHere(page, operation)) return page
  const settledCancel = followedCancellation(page, operation, outcome)
  if (settledCancel !== undefined) return settledCancel
  if (heldForCancel(page, outcome)) return page
  if (page.kind === 'terminal') return withSettled(page, operation)
  if (page.kind === 'resolving') return arrivedOn(page, operation, outcome)
  if (page.kind === 'capture')
    return followedInCapture(page, operation, outcome)
  if (page.kind === 'waiting' || page.kind === 'unconfirmed')
    return watched(page, operation, outcome, bound)
  return page
}

function cancellationOutcomeUnknown(operation: BillingOperationState) {
  return (
    outcomeUnknown(operation) ||
    operation.phase === 'timed_out' ||
    operation.phase === 'superseded'
  )
}

function followedCancellation(
  page: CheckoutPage,
  operation: BillingOperationState,
  outcome: OperationOutcome | undefined,
): CheckoutPage | undefined {
  const cancel = cancelOf(page)
  const cancelId =
    page.kind === 'waiting' && cancel === 'unanswered'
      ? page.operation.id
      : cancelingOperationId(page)
  if (cancelId === undefined || operation.id !== cancelId) return undefined
  if (cancellationOutcomeUnknown(operation)) return unconfirmed(operation)
  if (operation.phase === 'pending' && page.kind === 'waiting')
    return { ...page, operation }
  if (operation.phase !== 'failed') return undefined
  if (outcome?.kind === 'declined' && outcome.replacePaymentMethod)
    return { kind: 'resolving', outcome }
  return canceled(page, cancelId)
}

function withSettled(
  page: Extract<CheckoutPage, { kind: 'terminal' }>,
  operation: BillingOperationState,
): CheckoutPage {
  const takes =
    page.operation === undefined || page.operation.id === operation.id
  return operation.phase === 'succeeded' && takes
    ? { ...page, operation }
    : page
}

function arrivedOn(
  page: Extract<CheckoutPage, { kind: 'resolving' }>,
  operation: BillingOperationState,
  outcome: OperationOutcome | undefined,
): CheckoutPage {
  if (operation.phase === 'succeeded')
    return operation.awaitedHere
      ? { kind: 'terminal', operation, attribution: 'returned' }
      : { ...page, settled: operation }
  if (isInFlight(operation)) return { kind: 'waiting', operation }
  if (outcomeUnknown(operation)) return unconfirmed(operation)
  if (outcome !== undefined) return { kind: 'resolving', outcome }
  return page
}

function watched(
  page: Extract<CheckoutPage, { kind: 'waiting' | 'unconfirmed' }>,
  operation: BillingOperationState,
  outcome: OperationOutcome | undefined,
  bound: boolean,
): CheckoutPage {
  if (operation.phase === 'succeeded')
    return {
      kind: 'terminal',
      operation,
      attribution: operation.awaitedHere ? 'returned' : attributionOf(page),
    }
  if (outcomeUnknown(operation)) return unconfirmed(operation, page)
  if (outcome !== undefined && !isInFlight(operation))
    return ownsVerdict(page, operation)
      ? { kind: 'resolving', outcome }
      : RESOLVING
  return page.kind === 'unconfirmed'
    ? watchedUnconfirmed(page, operation, bound)
    : watchedWaiting(page, operation)
}

function watchedUnconfirmed(
  page: Extract<CheckoutPage, { kind: 'unconfirmed' }>,
  operation: BillingOperationState,
  bound: boolean,
): CheckoutPage {
  if (
    isInFlight(operation) &&
    (waitingOn(operation) === 'received' ||
      (bound && isChallengePending(operation)))
  )
    return { kind: 'waiting', operation, ...provenanceOf(page) }
  return isInFlight(operation) || operation.phase === 'timed_out'
    ? page
    : RESOLVING
}

function watchedWaiting(
  page: Extract<CheckoutPage, { kind: 'waiting' }>,
  operation: BillingOperationState,
): CheckoutPage {
  if (operation.phase === 'timed_out')
    return waitingOn(page.operation) === 'verifying'
      ? unconfirmed(operation, page)
      : page
  if (!isInFlight(operation)) return RESOLVING
  const cancel = page.operation.id === operation.id ? page.cancel : undefined
  return { ...page, operation, cancel }
}

function attributionOf(
  page: Extract<CheckoutPage, { kind: 'waiting' | 'unconfirmed' }>,
): Attribution {
  return page.kind === 'waiting' &&
    page.unanswered !== true &&
    waitingOn(page.operation) === 'verifying'
    ? 'settled'
    : 'followed'
}

function quoteOf(attempt: Attempt) {
  return attempt.kind === 'sent' && attempt.quote !== undefined
    ? { quote: attempt.quote }
    : {}
}

function succeededInCapture(
  page: Capture,
  operation: Extract<BillingOperationState, { phase: 'succeeded' }>,
  started: boolean,
): CheckoutPage {
  return started
    ? {
        kind: 'terminal',
        operation,
        attribution: 'started',
        ...quoteOf(page.attempt),
      }
    : {
        kind: 'terminal',
        operation,
        attribution: awaitsUnansweredPay(page) ? 'followed' : 'settled',
      }
}

function awaitsUnansweredPay(page: Capture): boolean {
  return (
    page.outcome?.kind === 'reconciling' &&
    page.outcome.because === 'unanswered'
  )
}

function showsVerdict(
  page: Capture,
  operation: BillingOperationState,
  outcome: OperationOutcome | undefined,
): boolean {
  return (
    outcome?.kind === page.outcome?.kind &&
    namesOperation(page.outcome, operation.id)
  )
}

function waitingInCapture(
  page: Capture,
  operation: BillingOperationState,
  outcome: OperationOutcome | undefined,
): CheckoutPage {
  if (showsVerdict(page, operation, outcome)) return page
  if (outcome !== undefined && operation.awaitedHere && !isInFlight(operation))
    return { kind: 'resolving', outcome }
  if (!isInFlight(operation)) return nothingPending(page)
  return {
    kind: 'waiting',
    operation,
    ...(operation.awaitedHere ? {} : { sibling: true }),
    ...(awaitsUnansweredPay(page) ? { unanswered: true } : {}),
    rail: page.rail,
  }
}

function followedInCapture(
  page: Capture,
  operation: BillingOperationState,
  outcome: OperationOutcome | undefined,
): CheckoutPage {
  const started = page.attempt.kind === 'sent'
  if (operation.phase === 'succeeded')
    return succeededInCapture(page, operation, started)
  if (outcomeUnknown(operation))
    return unconfirmed(operation, started ? {} : { sibling: true })
  if (page.attempt.kind === 'sent')
    return followedOwn(page, page.attempt, operation, outcome)
  return waitingInCapture(page, operation, outcome)
}

function followedOwn(
  page: Capture,
  attempt: Extract<Attempt, { kind: 'sent' }>,
  operation: BillingOperationState,
  outcome: OperationOutcome | undefined,
): CheckoutPage {
  if (operation.phase !== 'pending') return page
  const cancel =
    attempt.operation?.id === operation.id ? attempt.cancel : undefined
  return outcome === undefined || isInFlight(operation)
    ? { ...page, attempt: { ...attempt, operation, cancel } }
    : { ...page, attempt: IDLE, outcome }
}

function isChallengePending(operation: PendingBillingOperation): boolean {
  return operation.authenticationState === 'requires_action'
}

type PaymentAction = {
  readonly operation: PendingBillingOperation
  readonly cancel?: CancelOffer
}

export type SubmitPhase =
  | { readonly kind: 'capture' }
  | { readonly kind: 'unknown'; readonly operationId?: string }
  | { readonly kind: 'processing'; readonly cancel?: 'canceling' }
  | ({ readonly kind: 'challenge' } & PaymentAction)
  | ({ readonly kind: 'payment_action' } & PaymentAction)
  | { readonly kind: 'redirecting'; readonly method: string }

export type CancelOffer = 'offered' | 'canceling' | 'not_cancelable'

export function submitPhaseOf(
  page: Extract<CheckoutPage, { kind: 'resolving' | 'capture' | 'waiting' }>,
): SubmitPhase {
  if (page.kind === 'waiting') return phaseOver(page.operation, page.cancel)
  if (page.kind !== 'capture' || page.attempt.kind === 'idle')
    return { kind: 'capture' }
  const { redirectMethod, operation, cancel } = page.attempt
  if (redirectMethod !== undefined)
    return { kind: 'redirecting', method: redirectMethod }
  return operation === undefined ||
    (cancel === undefined && isStillConfirming(operation))
    ? { kind: 'unknown' }
    : phaseOver(operation, cancel)
}

function isStillConfirming(operation: PendingBillingOperation): boolean {
  return (
    operation.authenticationState === 'processing' &&
    !operation.customerActionSeen
  )
}

function hasPaymentAction(
  operation: PendingBillingOperation,
  cancel: PaymentCancel | undefined,
) {
  return (
    operation.actionUrl !== undefined ||
    operation.cancelable === true ||
    cancel === 'canceling'
  )
}

function phaseOver(
  operation: PendingBillingOperation,
  cancel: PaymentCancel | undefined,
): SubmitPhase {
  if (cancel === 'PAYMENT_IN_FLIGHT' || isProcessing(operation))
    return cancel === 'canceling'
      ? { kind: 'processing', cancel }
      : { kind: 'processing' }
  const challenge = isChallengePending(operation)
  if (challenge || hasPaymentAction(operation, cancel))
    return {
      kind: challenge ? 'challenge' : 'payment_action',
      operation,
      ...cancelOfferOf(operation, cancel),
    }
  return operation.kind === 'subscription' &&
    operation.declineReason !== undefined
    ? { kind: 'unknown', operationId: operation.id }
    : { kind: 'unknown' }
}

const CANCEL_OFFER: Readonly<
  Record<
    Exclude<PaymentCancel, 'PAYMENT_IN_FLIGHT' | 'unanswered'>,
    CancelOffer
  >
> = {
  canceling: 'canceling',
  NOT_CANCELABLE: 'not_cancelable',
}

function cancelOfferOf(
  operation: PendingBillingOperation,
  cancel: Exclude<PaymentCancel, 'PAYMENT_IN_FLIGHT'> | undefined,
): { readonly cancel?: CancelOffer } {
  if (cancel === 'canceling') return { cancel: 'canceling' }
  if (
    operation.kind !== 'subscription' ||
    operation.challenge?.status === 'in_progress'
  )
    return {}
  if (cancel === 'NOT_CANCELABLE') return { cancel: CANCEL_OFFER[cancel] }
  return operation.cancelable === true ? { cancel: 'offered' } : {}
}

function isProcessing(operation: PendingBillingOperation): boolean {
  return (
    operation.authenticationState === 'processing' ||
    operation.authenticationState === 'succeeded'
  )
}

export function isLocked(page: CheckoutPage): boolean {
  return (
    page.kind === 'waiting' ||
    (page.kind === 'capture' &&
      (page.attempt.kind === 'sent' || page.outcome?.kind === 'reconciling'))
  )
}

export function isChallengeReopenable(
  operation: PendingBillingOperation,
): boolean {
  if (operation.presentation === 'hosted')
    return operation.actionUrl !== undefined
  return operation.challenge?.status === 'required'
}

export function abandonedChallengeOf(
  operation: BillingOperationState | undefined,
): string | undefined {
  return operation?.phase === 'pending' &&
    operation.kind === 'subscription' &&
    operation.cancelable === true &&
    operation.challenge?.status === 'failed'
    ? operation.id
    : undefined
}

export function challengeToReopen(page: CheckoutPage): string | undefined {
  if (page.kind !== 'waiting' || page.sibling === true) return undefined
  const { operation } = page
  if (!isChallengePending(operation) || operation.presentation !== 'embedded')
    return undefined
  return operation.challenge?.status === 'required'
    ? operation.challenge.clientSecret
    : undefined
}

export type RailView =
  | { readonly kind: 'column_error' }
  | { readonly kind: 'on_file' }
  | { readonly kind: 'element_only'; readonly element: ElementStatus }
  | {
      readonly kind: 'tabs'
      readonly tab: PaymentTab
      readonly element: ElementStatus
      readonly saved: Exclude<SavedStatus, 'none'>
    }

export function railView(rail: PaymentRail): RailView {
  if (rail.method === 'on_file') return { kind: 'on_file' }
  const { element, saved, tab } = rail
  const savedDown = saved === 'none' || saved === 'failed'
  if (element === 'failed' && savedDown) return { kind: 'column_error' }
  if (saved === 'none') return { kind: 'element_only', element }
  return { kind: 'tabs', tab, element, saved }
}

export function needsConsent(page: CheckoutPage): boolean {
  return (
    page.kind === 'capture' &&
    (page.reactivation === 'required' || page.reactivation === 'invalid')
  )
}

export function railAcceptsPay(page: CheckoutPage): boolean {
  if (page.kind !== 'capture') return false
  if (page.attempt.kind === 'sent') return false
  if (page.outcome?.kind === 'reconciling') return false
  const { rail } = page
  if (rail.method === 'on_file') return true
  return rail.tab === 'saved'
    ? rail.saved === 'ready'
    : rail.element === 'ready'
}
