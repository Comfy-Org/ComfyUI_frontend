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

/** A plan change the server already scheduled, its plan as the server's catalog lists it. */
export interface ScheduledChange {
  readonly plan: Pick<BillingPlansData['plans'][number], 'tier' | 'duration'>
  readonly effectiveAt: string
}

/** A quote the server refused in its own words: its code, and the sentence it wrote for the customer. */
export interface ServerRefusal {
  readonly code: string
  readonly message?: string
  readonly details?: BillingFailure['details']
}

/** `none` means the read succeeded and the workspace has no saved method. */
type SavedStatus = 'loading' | 'ready' | 'none' | 'failed'

export type PaymentTab = 'saved' | 'new'

/** A saved-methods read as it arrives: how many methods, or that it failed. */
export type SavedArrival = number | 'failed'

/**
 * How capture collects the money. `on_file` is a plan change, which the
 * server charges to the method already on file, so no card form mounts.
 * `collect` is a new subscription: the Stripe element and the saved methods
 * load independently, and `tab` is only ever changed by the customer.
 */
type PaymentRail =
  | {
      readonly method: 'collect'
      readonly element: ElementStatus
      readonly saved: SavedStatus
      readonly tab: PaymentTab
    }
  | { readonly method: 'on_file' }

type CollectRail = Extract<PaymentRail, { method: 'collect' }>

/**
 * What the last Pay left above the button. A `processing_error` with a
 * `code` is a Pay the server refused outright, before any operation existed.
 * `reconciling` is a Pay the page re-reads before anything else: one the
 * server refused because an operation is already pending or settled, or one
 * `because` it got no answer or was rate limited. No card, and the page stays
 * locked until the re-read lands.
 */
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

/** Why a Pay is re-read: `unanswered` may have moved money for this page; `rate_limited` was refused before it was taken. */
export type Recheck = 'unanswered' | 'rate_limited'

/**
 * A plan set to end is kept only once the customer ticks the consent. Pay
 * stays live meanwhile: a click without the tick sends nothing and marks
 * the consent `invalid` until it is ticked.
 */
export type Reactivation = 'not_required' | 'required' | 'invalid' | 'confirmed'

/**
 * Cancel payment on a challenge still pending. `canceling` from the click
 * until the server settles it, the code once the server kept the payment.
 */
type PaymentCancel = 'canceling' | 'unanswered' | CancelRefusalCode

/**
 * `sent` from the Pay click until the attempt settles, so an operation the
 * lifecycle publishes meanwhile is known to be this page's own and is kept
 * here. `redirectMethod` names a method that authenticates on its own site
 * (Alipay and every other non-card type), which the server answers with a
 * hosted step instead of a challenge. `quote` is the quote the Pay was
 * priced on, kept because a stale-quote answer re-prices the page after the
 * money may already have settled.
 */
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
  /** The operation the server canceled from here; a later read of it is stale. */
  readonly canceled?: string
}

/**
 * Who a settled payment belongs to, which decides what its screen may claim.
 * `started`: this page's own Pay, which may name the plan it quoted when the
 * server reports none for the operation. `returned`: this tab's own Pay,
 * settled after a reload or a provider's page took the quote away. `followed`: money
 * this page did not send, watched settle from a screen that promised to
 * update. `settled`: found already through on arrival or on a re-read.
 */
type Attribution = 'started' | 'returned' | 'followed' | 'settled'

/**
 * The full-page checkout, one state at a time. `resolving` renders the
 * capture skeleton, and carries a verdict a recovered operation already
 * reached so the capture it resolves into opens on that card, or a success
 * this tab already saw, which ends the page only if the quote is refused
 * (the same link revisited) and gives way to a form otherwise. `waiting` is
 * money in flight that this page did not start: no fresh form until it
 * settles, only the rail its quote asks for, locked. `unconfirmed` is money
 * whose outcome the page could not learn, so it neither offers a form nor
 * claims a charge. `sibling` on either marks
 * money another tab sent while this one had its form open, whose verdict and
 * challenge belong to that tab. `unanswered` on `waiting` marks money a
 * Pay with no answer may have become, which it never claims as settled
 * before it arrived. `unavailable` is a read that failed before
 * any form showed: the capabilities, the quote, or the re-read of what the
 * workspace is waiting on, after which the page cannot say whether money is
 * moving.
 * `terminal` is a payment that went through.
 */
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
      /** The quote this page's own Pay was priced on, on a `started` terminal. */
      readonly quote?: SubscriptionPreview
    }

/** A verdict an operation reached on its own, for the card above Pay. */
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
  /** The capabilities read failed, so the page cannot say whether this workspace may check out. */
  | {
      readonly type: 'capabilitiesFailed'
      readonly code: string
      readonly httpStatus?: number
    }
  /** The lifecycle could not say what the workspace is waiting on. */
  | { readonly type: 'recheckFailed'; readonly code: string }
  | { readonly type: 'taxAddressUnavailable' }
  | { readonly type: 'planUnavailable'; readonly reason: PlanUnavailableReason }
  /**
   * The server will not sell this link: a quote answering `allowed: false`,
   * whose free-text reason is never read, or a coded 4xx refusal (`server`).
   */
  | { readonly type: 'notAllowed'; readonly server?: ServerRefusal }
  /** Try again on a checkout that could not load. */
  | { readonly type: 'retried' }
  | ({
      readonly type: 'quoted'
      readonly reactivation: boolean
      /** The applied code a re-read found lapsed; the quote is priced without it. */
      readonly expiredPromo?: string
    } & (
      | {
          readonly method: 'collect'
          readonly saved: SavedArrival
          /** No Stripe key resolved, so the card form arrives failed. */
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
  /** Pay clicked while the keep-subscription consent was still unticked. */
  | { readonly type: 'consentMissing' }
  /** `redirectMethod` is the chosen method's type when it pays on its own site. */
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
  /** The server activated the plan on the spot, issuing no operation to follow. */
  | { readonly type: 'paySettled' }
  /** A fresh quote after the server refused the old one; the form stays as typed. */
  | {
      readonly type: 'requoted'
      readonly reactivation: boolean
      readonly priceUpdated: boolean
      /** The applied code Pay found lapsed; the fresh quote is priced without it. */
      readonly expiredPromo?: string
    }
  /** The mandatory re-quote failed, so the refused price cannot be paid again. */
  | { readonly type: 'requoteFailed'; readonly code: string }
  | { readonly type: 'requoteStopped'; readonly stop: StopEvent }
  /** The lifecycle's answer to "what is this workspace waiting on"; `follows` is the payment kind this page is bound to. */
  | {
      readonly type: 'reconciled'
      readonly operation: BillingOperationState | undefined
      readonly outcome?: OperationOutcome
      readonly follows: BillingOperationKind
    }
  /** A followed operation moved; `outcome` is its verdict once it has one. */
  | {
      readonly type: 'operationChanged'
      readonly operation: BillingOperationState
      readonly outcome?: OperationOutcome
    }
  /** Cancel payment clicked on a challenge still pending. */
  | { readonly type: 'cancelRequested' }
  /** The server dropped the operation; nothing was charged. */
  | { readonly type: 'paymentCanceled'; readonly operationId: string }
  /** The server kept the payment it was asked to cancel. */
  | { readonly type: 'cancelRefused'; readonly code: CancelRefusalCode }
  /** The cancel got no answer that names the payment's fate. */
  | { readonly type: 'cancelFailed' }
  | {
      readonly type: 'cancelStillPending'
      readonly operation: PendingBillingOperation
    }
  | { readonly type: 'cancelUnconfirmed'; readonly operationId: string }

export const RESOLVING: CheckoutPage = { kind: 'resolving' }

/**
 * Why nothing can be quoted for this link: the checkout's 404. `retired` is
 * a slug the catalog no longer has; the rest are links nobody could have
 * been sent, a team plan named without its commit stop, a top-up with no
 * readable amount, or a URL the entry contract cannot read at all.
 */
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

/** The first read picks the tab: Saved whenever the tab row shows at all. */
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

/** Nothing about a Pay moves while the page re-reads the operation it collided with. */
function withCapture(
  page: CheckoutPage,
  change: (capture: Capture) => Capture | undefined,
): CheckoutPage {
  if (page.kind !== 'capture' || page.outcome?.kind === 'reconciling')
    return page
  return change(page) ?? page
}

/** A page-level move that only a live capture can make. */
function leavingCapture(page: CheckoutPage, next: CheckoutPage): CheckoutPage {
  return page.kind === 'capture' ? next : page
}

const reactivationOf = (required: boolean): Reactivation =>
  required ? 'required' : 'not_required'

/**
 * A re-read that finds nothing hides the tab row, so the one rail left is
 * Add new; with methods on file the customer's tab stands.
 */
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

/**
 * The page a read that ends resolving leaves behind. A refused quote over a
 * success this tab already saw is that success revisited; any other is a
 * checkout the server will not sell, in its own words when it coded them.
 */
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

/** A link the server will not sell is the success this tab already saw, revisited, or a refusal. */
function notSoldOn(
  page: Extract<CheckoutPage, { kind: 'resolving' }>,
  event: Extract<CheckoutPageEvent, { type: 'notAllowed' }>,
): CheckoutPage {
  if (page.settled !== undefined)
    return { kind: 'terminal', operation: page.settled, attribution: 'settled' }
  return event.server === undefined
    ? { kind: 'refused', reason: 'unspecified' }
    : { kind: 'refused', server: event.server }
}

/** An event that means nothing in the current state returns it untouched. */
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

/** Cancel payment on a challenge, from the click to the server's answer. */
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

/** The customer asked to cancel the payment, whatever the server answered. */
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

/**
 * The operation Cancel payment would cancel: a plan payment whose challenge
 * is still pending, with no cancel already asked or refused.
 */
export function cancelTarget(page: CheckoutPage): string | undefined {
  if (page.kind !== 'capture' && page.kind !== 'waiting') return undefined
  const phase = submitPhaseOf(page)
  return (phase.kind === 'challenge' || phase.kind === 'payment_action') &&
    phase.cancel === 'offered'
    ? phase.operation.id
    : undefined
}

/** A card the canceled operation earned on its way out is not a verdict to show. */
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

/**
 * Cancel is navigation, never an outcome: this page's own Pay goes back to
 * the form it was sent from, as typed; a page that arrived on the money
 * resolves a fresh one.
 */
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

/** A verdict reached while the server settles a cancel waits for its answer. */
const heldForCancel = (
  page: CheckoutPage,
  outcome: OperationOutcome | undefined,
) => outcome !== undefined && isCanceling(page)

/**
 * A read of a canceled operation still short of its end, or ending unpaid,
 * says nothing new: a poll taken before the cancel committed can land after
 * it, and the unpaid end is the cancel itself, not a verdict.
 */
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

/** A lapsed code changed the price, so its card outranks a carried verdict. */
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

/** A quote opens capture, or lays the rail under money already in flight. */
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

/** The two collection rails and the tab the customer is on. */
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

/** The Pay attempt and what it leaves above the button. */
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

/**
 * Parked on a card is capture's business, not money in flight (rule 4), and
 * so is a challenge the bank refused: the operation stays pending, and the
 * next Pay resubmits it.
 */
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

/** In flight past card collection: an invoice, a challenge, or processing. */
function isInFlight(
  operation: BillingOperationState,
): operation is PendingBillingOperation {
  return operation.phase === 'pending' && !isParked(operation)
}

/**
 * Nothing pending releases a Pay that was held for a re-read, and sends a
 * page that was watching money back to resolve a fresh capture.
 */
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

/**
 * What money in flight is waiting on, from the operation's own facts.
 * `received`: the charge went through and the plan is still landing.
 * `settling`: the bank is still capturing it, with nothing for the customer
 * to do. `verifying`: anything else, which the page is still checking.
 */
export type WaitingOn = 'verifying' | 'settling' | 'received'

export function waitingOn(operation: PendingBillingOperation): WaitingOn {
  if (operation.authenticationState === 'succeeded') return 'received'
  const settling =
    operation.authenticationState === 'processing' &&
    operation.serverPhase === 'in_progress' &&
    operation.actionUrl === undefined
  return settling ? 'settling' : 'verifying'
}

/**
 * A screen that promised to update but whose operation the lifecycle no
 * longer polls: an outcome parked for a human, or a success whose credits
 * or auto top-up the server has not recorded yet. The page re-reads it itself.
 */
export function awaitingServer(page: CheckoutPage): boolean {
  if (page.kind === 'unconfirmed') return page.needsSupport !== true
  if (cancelOf(page) === 'unanswered') return true
  return (
    page.kind === 'terminal' &&
    page.operation !== undefined &&
    (isGrantLanding(page.operation) || isAutoTopUpActivating(page.operation))
  )
}

/** The server parked the operation for a human and cannot say whether money moved. */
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

/**
 * A verdict is shown only by the tab that sent the payment, so a decline in
 * another tab sends this one back to a plain form. A tab that arrived on the
 * money (a reload, or the return from a provider's page) counts as the one
 * that sent it, and so does one that re-opened the challenge and saw it
 * refused.
 */
function ownsVerdict(page: Watching, operation: BillingOperationState) {
  if (page.sibling !== true) return true
  return (
    operation.phase === 'pending' && operation.challenge?.status === 'failed'
  )
}

/**
 * Where an operation the lifecycle follows puts the page. Money in flight
 * that this page did not send lands on `waiting`; a success lands on
 * `terminal`, attributed by who sent it. A failure of this page's own Pay is
 * left to that Pay's verdict, which also knows about re-quotes; any other
 * failure becomes the card above Pay. An outcome nobody can vouch for is
 * never a card and never a claim (rule 12).
 */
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

/**
 * A terminal reached before its operation arrived takes the operation, and a
 * later read of the same operation replaces it, since the server may since
 * have recorded the credits it added.
 */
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

/**
 * No form yet: this tab's own payment that went through while it was away
 * is its Success, any other success waits for the quote to say whether this
 * link is still for sale, money in flight is waiting, and anything else
 * (parked on a card, a challenge the bank refused, or settled short of
 * success) resolves a capture, opening on the verdict when there is one.
 */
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

/**
 * Money this page is watching. A watch that lapses while the page was still
 * verifying becomes "we couldn't confirm"; one over a charge it knows is
 * settling or received keeps its screen while the page re-reads. An
 * unconfirmed page holds until a verdict arrives. A verdict resolves a fresh
 * capture, on its card only when this tab owns it.
 */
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

/** A charge that went through, or a challenge on a payment this page is `bound` to, moves the page forward to waiting. */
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

/**
 * A screen that promised to update on its own resolves to the success it
 * was waiting for, and so does money an unanswered Pay may have become. A
 * first read that finds the money already through, which the page only ever
 * saw as verifying, was settled before it arrived.
 */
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

/**
 * This page's own Pay stays on the form, following its operation through
 * the challenge, until a verdict: the Pay's own once it settles, or the
 * operation's while it is still pending (a challenge the bank refused never
 * settles the Pay). A success is attributed to it. An operation nobody here
 * sent takes the form away while in flight; its verdict belongs to the tab
 * that sent it, so this form stays plain, and one parked on a card releases
 * a Pay held for the re-read.
 */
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

/**
 * The page's own operation, still pending, rides along on the attempt so
 * the submit area can read its phase; a verdict it reaches while pending
 * is the card, since the Pay itself will never settle. Once it settles the
 * Pay's own verdict, which also knows about re-quotes, has the last word.
 */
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

/**
 * A challenge is pending only on the server's word: an operation parked on
 * a card answers neither `action_url` nor `authentication_state`, and a
 * link alone is the hosted invoice page (FE-2643).
 */
function isChallengePending(operation: PendingBillingOperation): boolean {
  return operation.authenticationState === 'requires_action'
}

type PaymentAction = {
  readonly operation: PendingBillingOperation
  readonly cancel?: CancelOffer
}

/**
 * The submit area's phase. `challenge` (Phase A): the bank is waiting on
 * the customer, nothing charged, the challenge re-openable. `processing`
 * (Phase B): the server says the charge is in flight and cannot be called
 * back. `unknown`: sent, but the server has not said which of the two it
 * is, so the page claims neither. `redirecting`: the chosen method pays on
 * its own site, so the page is about to unload with nothing charged.
 * `capture` is Pay at rest.
 */
export type SubmitPhase =
  | { readonly kind: 'capture' }
  | { readonly kind: 'unknown'; readonly operationId?: string }
  | { readonly kind: 'processing'; readonly cancel?: 'canceling' }
  | ({ readonly kind: 'challenge' } & PaymentAction)
  | ({ readonly kind: 'payment_action' } & PaymentAction)
  | { readonly kind: 'redirecting'; readonly method: string }

/**
 * What Cancel payment offers on a challenge. Absent for an operation the
 * server never cancels (a top-up), and while Stripe's challenge window covers
 * the page, where the button cannot be reached and closing the window is the
 * way out.
 */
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

/**
 * The server reports an intent it has not confirmed yet as `processing`, the
 * same as one past the bank, so this page's own Pay is past a challenge only
 * once the customer was asked for one.
 */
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

/** A payment the server would not cancel because it is already moving is Phase B on its word. */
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

/** Past the bank's challenge on the server's word, so it can no longer be called back. */
function isProcessing(operation: PendingBillingOperation): boolean {
  return (
    operation.authenticationState === 'processing' ||
    operation.authenticationState === 'succeeded'
  )
}

/**
 * Money on its way locks the page: the back arrow, the tabs, the saved
 * methods and the card form are inert until the attempt, or the re-read of
 * a Pay, resolves back to capture or reaches a terminal. Only Cancel payment
 * stays live.
 */
export function isLocked(page: CheckoutPage): boolean {
  return (
    page.kind === 'waiting' ||
    (page.kind === 'capture' &&
      (page.attempt.kind === 'sent' || page.outcome?.kind === 'reconciling'))
  )
}

/**
 * The challenge can be handed back to the customer: a hosted page to
 * open, or an embedded challenge this tab is not already showing.
 */
export function isChallengeReopenable(
  operation: PendingBillingOperation,
): boolean {
  if (operation.presentation === 'hosted')
    return operation.actionUrl !== undefined
  return operation.challenge?.status === 'required'
}

/**
 * A plan payment whose in-page challenge Stripe's window ended unfinished,
 * closed by the customer or failed by the bank. Nothing was charged, but the
 * server still holds the plan change for it until it is canceled.
 */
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

/**
 * The in-page challenge a page that arrived on it re-opens without a click,
 * by its client secret. A hosted page is never opened unasked: it would
 * take a customer who just came back from it straight out again.
 */
export function challengeToReopen(page: CheckoutPage): string | undefined {
  if (page.kind !== 'waiting' || page.sibling === true) return undefined
  const { operation } = page
  if (!isChallengePending(operation) || operation.presentation !== 'embedded')
    return undefined
  return operation.challenge?.status === 'required'
    ? operation.challenge.clientSecret
    : undefined
}

/**
 * What the payment column shows for a rail. With no saved method to fall
 * back on, a failed element takes the whole column; otherwise each failure
 * stays inside its own tab and the other tab stays live.
 */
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

/** The keep-subscription consent was asked for and is not ticked. */
export function needsConsent(page: CheckoutPage): boolean {
  return (
    page.kind === 'capture' &&
    (page.reactivation === 'required' || page.reactivation === 'invalid')
  )
}

/**
 * Pay waits for the quote and for the rail the customer is on: the ready
 * element on Add new, a loaded list on Saved, nothing for a method on file.
 * A collided Pay keeps it locked; an unticked consent does not, since Pay
 * is what marks it invalid.
 */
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
