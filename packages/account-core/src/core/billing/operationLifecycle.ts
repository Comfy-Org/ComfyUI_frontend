import {
  BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT,
  BILLING_OPERATION_TELEMETRY_EVENT,
} from '#/telemetry'

import type {
  BillingFailure,
  BillingResult,
  BillingTransport,
} from './billingContracts'
import type {
  BillingScope,
  BillingScopeContext,
  BillingScopeSource,
} from './billingScope'
import { createBillingScopeTracker } from './billingScope'
import type {
  BillingOperationPointer,
  BillingOperationPointerStorage,
  OperationPointerStore,
} from './operationPointer'
import {
  NO_POINTER_STORE,
  createOperationPointerStore,
} from './operationPointer'
import {
  hasExhaustedPollBudget,
  isWaitingOnCustomerWithoutAction,
  nextPollDelayMs,
} from './operationPolicy'
import type {
  BillingDeclineReason,
  BillingOpStatus,
  BillingOperationEvent,
  BillingOperationKind,
  BillingOperationState,
  BillingPresentation,
  BillingPresentationState,
  HostedBillingDestination,
  PendingBillingOperation,
} from './operationState'
import {
  BillingOpStatusSchema,
  isAutoTopUpActivating,
  isGrantLanding,
  isTerminal,
  reduceBillingOperation,
  validateActionUrl,
} from './operationState'
import type { PaymentFrictionSignal } from './paymentFriction'
import { paymentFrictionBetween } from './paymentFriction'
import { selectBillingPresentation } from './presentation'
import { readValidatedBillingResponse } from './sharedRead'
import type { BillingStatusData, BillingStatusReader } from './status'
import type { CheckoutMethodKind } from './telemetry/checkoutJourney'
import type {
  CheckoutHostedStep,
  CheckoutRedirectNavigation,
} from './telemetry/checkoutRedirectEvent'

function isStillSettling(state: BillingOperationState): boolean {
  return (
    state.phase === 'reconciliation_needed' ||
    isGrantLanding(state) ||
    isAutoTopUpActivating(state)
  )
}

export function operationRoute(operationId: string): string {
  return `/billing/ops/${encodeURIComponent(operationId)}`
}

export interface IssuedBillingOperation {
  readonly operationId: string
  readonly actionUrl?: string
  readonly clientSecret?: string
}

export type BillingOperationFailureCategory =
  | 'provider_decline'
  | 'api_rejected'
  | 'poll_timeout'
  | 'reconciliation_needed'
  | 'stale_operation'

type HostedStepEventName =
  | typeof BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT.redirectStarted
  | typeof BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT.returned

type BillingOperationTelemetryEventName = Exclude<
  | (typeof BILLING_OPERATION_TELEMETRY_EVENT)[keyof typeof BILLING_OPERATION_TELEMETRY_EVENT]
  | (typeof BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT)[keyof typeof BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT],
  HostedStepEventName
>

interface HostedStepVisit {
  readonly destination: HostedBillingDestination
  readonly step: CheckoutHostedStep
  readonly navigation: CheckoutRedirectNavigation
  readonly method_kind?: CheckoutMethodKind
}

interface BillingOperationTelemetryBase {
  readonly billing_op_id: string
  readonly operation_type: BillingOperationKind
  readonly presentation: BillingPresentation
  readonly resumed: boolean
}

export type BillingOperationTelemetryEvent = BillingOperationTelemetryBase &
  (
    | {
        readonly name: BillingOperationTelemetryEventName
        readonly failure_category?: BillingOperationFailureCategory
        readonly decline_reason?: BillingDeclineReason
        readonly duration_ms?: number
      }
    | (HostedStepVisit & { readonly name: HostedStepEventName })
  )

export type PresentationSwitchOutcome =
  | 'switched'
  | 'unchanged'
  | 'no_hosted_url'
  | 'embedded_unavailable'
  | 'not_pending'
  | 'unknown_operation'

export interface BillingOperationLifecycleOptions {
  readonly transport: BillingTransport
  readonly scopeSource: BillingScopeSource
  readonly statusReader: BillingStatusReader
  readonly pointerStorage?: BillingOperationPointerStorage
  readonly retainSettledPointer?: boolean
  readonly embeddedCheckoutAvailable?: () => boolean
  readonly hostedDestination?: () => HostedBillingDestination
  readonly onTelemetry?: (event: BillingOperationTelemetryEvent) => void
  readonly now?: () => number
}

export interface BillingRecoverOptions {
  readonly includeSettled?: boolean
  readonly preferWorkspacePending?: boolean
  readonly signal?: AbortSignal
  readonly operation?: {
    readonly id: string
    readonly kind: BillingOperationKind
  }
}

export interface BillingOperationLifecycle {
  begin: (
    kind: BillingOperationKind,
    issue: (
      scope: BillingScope,
    ) => Promise<BillingResult<IssuedBillingOperation>>,
  ) => Promise<BillingResult<BillingOperationState>>
  recover: (
    options?: BillingRecoverOptions,
  ) => Promise<BillingResult<BillingOperationState | undefined>>
  wake: () => void
  switchPresentation: (
    operationId: string,
    presentation: BillingPresentation,
  ) => PresentationSwitchOutcome
  reportHostedStepOpened: (
    operationId: string,
    navigation: CheckoutRedirectNavigation,
    methodKind?: CheckoutMethodKind,
  ) => void
  reportChallengeStarted: (operationId: string) => void
  reportChallengeSettled: (
    operationId: string,
    outcome: 'completed' | 'failed',
  ) => void
  get: (operationId: string) => BillingOperationState | undefined
  getSnapshot: () => readonly BillingOperationState[]
  subscribe: (listener: (state: BillingOperationState) => void) => () => void
  settled: (operationId: string) => Promise<BillingOperationState> | undefined
  dispose: () => void
}

const NOT_AUTHENTICATED = {
  status: 'error',
  code: 'NOT_AUTHENTICATED',
} as const satisfies BillingFailure

const SUPERSEDED = {
  status: 'error',
  code: 'SUPERSEDED',
} as const satisfies BillingFailure

const OPERATION_ALREADY_PENDING = {
  status: 'error',
  code: 'OPERATION_ALREADY_PENDING',
} as const satisfies BillingFailure

interface InFlightCommand {
  readonly context: BillingScopeContext
  readonly promise: Promise<BillingResult<BillingOperationState>>
}

interface OperationRecord {
  state: BillingOperationState
  readonly context: BillingScopeContext
  readonly resumed: boolean
  readonly reportedAs: BillingOperationPointer['settled']
  delayMs: number | undefined
  waitingWithoutActionSince: number | undefined
  timer: ReturnType<typeof setTimeout> | undefined
  inFlightPoll: Promise<void> | undefined
  awaitingReturn: HostedStepVisit | undefined
  readonly settled: Promise<BillingOperationState>
  resolveSettled: (state: BillingOperationState) => void
}

interface AdoptInput {
  readonly id: string
  readonly kind: BillingOperationKind
  readonly context: BillingScopeContext
  readonly presentation: BillingPresentation
  readonly actionUrl?: string
  readonly clientSecret?: string
  readonly attemptStartedAt: number
  readonly resumed: boolean
  readonly awaitedHere: boolean
  readonly initialStatus?: BillingOpStatus
  readonly returnedFrom?: BillingOperationPointer['redirect']
  readonly reportedAs?: BillingOperationPointer['settled']
}

type ResumedAttempt = Pick<
  AdoptInput,
  | 'presentation'
  | 'attemptStartedAt'
  | 'resumed'
  | 'awaitedHere'
  | 'returnedFrom'
  | 'reportedAs'
>

function resumedFrom(pointer: BillingOperationPointer): ResumedAttempt {
  return {
    presentation: pointer.presentation,
    attemptStartedAt: pointer.attemptStartedAt,
    resumed: true,
    awaitedHere: pointer.awaited === true,
    ...(pointer.settled === undefined ? {} : { reportedAs: pointer.settled }),
    ...(pointer.redirect === undefined
      ? {}
      : { returnedFrom: pointer.redirect }),
  }
}

interface ServerPendingOperation {
  readonly id: string
  readonly kind: BillingOperationKind
  readonly actionUrl?: string
  readonly clientSecret?: string
}

function continuationOf(issued: {
  readonly actionUrl?: string | undefined
  readonly clientSecret?: string | undefined
}): Pick<AdoptInput, 'actionUrl' | 'clientSecret'> {
  return {
    ...(issued.actionUrl === undefined ? {} : { actionUrl: issued.actionUrl }),
    ...(issued.clientSecret === undefined
      ? {}
      : { clientSecret: issued.clientSecret }),
  }
}

interface NamedRecovery {
  readonly id: string
  readonly kind: BillingOperationKind
  readonly commandsAtStart: number
}

function pendingFromStatus(
  status: BillingStatusData,
): ServerPendingOperation | undefined {
  if (status.pending_billing_op_id === undefined) return undefined
  return {
    id: status.pending_billing_op_id,
    kind: status.pending_billing_op_type === 'topup' ? 'topup' : 'subscription',
    ...continuationOf({
      actionUrl: status.action_url,
      clientSecret: status.payment_intent_client_secret,
    }),
  }
}

function initialPendingState(
  input: AdoptInput,
  observedAt: number,
  presentation: BillingPresentationState,
): PendingBillingOperation {
  const actionUrl = validateActionUrl(input.actionUrl)
  const challenge =
    input.clientSecret === undefined || input.presentation !== 'embedded'
      ? undefined
      : { clientSecret: input.clientSecret, status: 'required' as const }
  return {
    id: input.id,
    kind: input.kind,
    scope: input.context.scope,
    ...presentation,
    observedAt,
    attemptStartedAt: input.attemptStartedAt,
    ...(input.awaitedHere ? { awaitedHere: true } : {}),
    phase: 'pending',
    ...(actionUrl === undefined ? {} : { actionUrl }),
    ...(challenge === undefined ? {} : { challenge }),
    customerActionSeen:
      actionUrl !== undefined || input.clientSecret !== undefined,
  }
}

export function failureCategoryFor(
  state: Exclude<BillingOperationState, PendingBillingOperation>,
): BillingOperationFailureCategory | undefined {
  switch (state.phase) {
    case 'succeeded':
      return undefined
    case 'failed':
      return state.kind === 'cancel' ? 'api_rejected' : 'provider_decline'
    case 'timed_out':
      return 'poll_timeout'
    case 'reconciliation_needed':
      return 'reconciliation_needed'
    case 'superseded':
      return 'stale_operation'
  }
}

const FRICTION_EVENT_NAME = {
  challenge_required:
    BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT.challengeRequired,
  challenge_completed:
    BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT.challengeCompleted,
  challenge_failed: BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT.challengeFailed,
} as const satisfies Record<PaymentFrictionSignal['stage'], string>

function hostedStepOf(state: PendingBillingOperation): CheckoutHostedStep {
  if (
    state.authenticationState === 'requires_action' ||
    (state.presentation === 'embedded' && state.challenge !== undefined)
  ) {
    return 'authentication'
  }
  if (state.serverPhase === 'awaiting_payment_method') return 'payment_method'
  if (state.serverPhase === 'awaiting_invoice_payment') return 'invoice_payment'
  return 'checkout'
}

function isDrivingChallenge(state: PendingBillingOperation): boolean {
  return (
    state.presentation === 'embedded' &&
    state.challenge?.status === 'in_progress'
  )
}

export function createBillingOperationLifecycle(
  options: BillingOperationLifecycleOptions,
): BillingOperationLifecycle {
  const {
    transport,
    scopeSource,
    statusReader,
    embeddedCheckoutAvailable = () => false,
    hostedDestination = () => 'stripe',
    onTelemetry,
    now = Date.now,
  } = options
  const pointers: OperationPointerStore =
    options.pointerStorage === undefined
      ? NO_POINTER_STORE
      : createOperationPointerStore(options.pointerStorage, now, {
          retainSettled: options.retainSettledPointer === true,
        })

  const operations = new Map<string, OperationRecord>()
  const inFlightCommands = new Map<BillingOperationKind, InFlightCommand>()
  let commandsBegun = 0
  const listeners = new Set<(state: BillingOperationState) => void>()
  const lifetime = { disposed: false }

  const scopeTracker = createBillingScopeTracker(scopeSource, () => {
    for (const record of operations.values()) {
      dispatch(record, { type: 'superseded' })
    }
  })

  function isLive(context: BillingScopeContext): boolean {
    return !lifetime.disposed && scopeTracker.isCurrent(context)
  }

  function publish(record: OperationRecord) {
    for (const listener of Array.from(listeners)) listener(record.state)
  }

  function stopTimer(record: OperationRecord) {
    if (record.timer === undefined) return
    clearTimeout(record.timer)
    record.timer = undefined
  }

  function report(
    record: OperationRecord,
    event: BillingOperationTelemetryEvent,
  ) {
    if (record.reportedAs === undefined) onTelemetry?.(event)
  }

  function emitTerminalTelemetry(record: OperationRecord) {
    const state = record.state
    if (!isTerminal(state)) return
    const category = failureCategoryFor(state)
    report(record, {
      name:
        state.phase === 'succeeded'
          ? BILLING_OPERATION_TELEMETRY_EVENT.succeeded
          : state.phase === 'timed_out'
            ? BILLING_OPERATION_TELEMETRY_EVENT.timeout
            : BILLING_OPERATION_TELEMETRY_EVENT.failed,
      billing_op_id: state.id,
      operation_type: state.kind,
      presentation: state.presentation,
      resumed: record.resumed,
      ...(category === undefined ? {} : { failure_category: category }),
      ...(state.phase === 'failed'
        ? { decline_reason: state.declineReason }
        : {}),
      duration_ms: now() - state.attemptStartedAt,
    })
  }

  function emitFrictionTelemetry(
    record: OperationRecord,
    before: BillingOperationState | undefined,
  ) {
    const state = record.state
    for (const signal of paymentFrictionBetween(before, state)) {
      report(record, {
        name: FRICTION_EVENT_NAME[signal.stage],
        billing_op_id: state.id,
        operation_type: state.kind,
        presentation: state.presentation,
        resumed: record.resumed,
        ...('declineReason' in signal && signal.declineReason !== undefined
          ? { decline_reason: signal.declineReason }
          : {}),
      })
    }
  }

  function dispatch(record: OperationRecord, event: BillingOperationEvent) {
    const before = record.state
    const next = reduceBillingOperation(before, event)
    if (next === before) return
    record.state = next
    emitFrictionTelemetry(record, before)
    if (isTerminal(next)) {
      stopTimer(record)
      pointers.settle(next)
      emitTerminalTelemetry(record)
      record.resolveSettled(next)
    }
    publish(record)
  }

  function schedule(record: OperationRecord) {
    if (record.state.phase !== 'pending') return
    stopTimer(record)
    record.waitingWithoutActionSince = isWaitingOnCustomerWithoutAction(
      record.state,
    )
      ? (record.waitingWithoutActionSince ?? now())
      : undefined
    const delayMs = nextPollDelayMs(
      record.state,
      record.delayMs,
      record.waitingWithoutActionSince === undefined
        ? 0
        : now() - record.waitingWithoutActionSince,
    )
    record.delayMs = delayMs
    record.timer = setTimeout(() => void poll(record), delayMs)
  }

  function poll(record: OperationRecord): Promise<void> {
    if (record.inFlightPoll !== undefined) return record.inFlightPoll
    const request = pollOnce(record).finally(() => {
      record.inFlightPoll = undefined
    })
    record.inFlightPoll = request
    return request
  }

  function savedRedirect(scope: BillingScope, operationId: string) {
    const saved = pointers.read(scope)
    return saved?.operationId === operationId ? saved.redirect : undefined
  }

  function writePointer(
    record: OperationRecord,
    redirect?: BillingOperationPointer['redirect'],
  ) {
    const { state, reportedAs } = record
    pointers.write(record.context.scope, {
      operationId: state.id,
      kind: state.kind,
      presentation: state.presentation,
      attemptStartedAt: state.attemptStartedAt,
      ...(state.awaitedHere ? { awaited: true } : {}),
      ...(redirect === undefined ? {} : { redirect }),
      ...(reportedAs === undefined ? {} : { settled: reportedAs }),
    })
  }

  function emitHostedStepTelemetry(
    record: OperationRecord,
    name: HostedStepEventName,
    visit: HostedStepVisit,
  ) {
    report(record, {
      name,
      billing_op_id: record.state.id,
      operation_type: record.state.kind,
      presentation: record.state.presentation,
      resumed: record.resumed,
      ...visit,
    })
  }

  function readOperation(operationId: string, signal?: AbortSignal) {
    return readValidatedBillingResponse(
      transport,
      { method: 'GET', route: operationRoute(operationId), signal },
      (body) => BillingOpStatusSchema.safeParse(body),
    )
  }

  function continueOrExpire(record: OperationRecord) {
    if (record.state.phase !== 'pending') return
    if (hasExhaustedPollBudget(record.state, now())) {
      dispatch(record, { type: 'timed_out' })
      return
    }
    schedule(record)
  }

  async function pollOnce(record: OperationRecord) {
    const state = record.state
    if (state.phase !== 'pending') return
    stopTimer(record)
    if (isDrivingChallenge(state)) return
    if (!scopeTracker.isCurrent(record.context)) {
      dispatch(record, { type: 'superseded' })
      return
    }
    if (hasExhaustedPollBudget(state, now())) {
      dispatch(record, { type: 'timed_out' })
      return
    }

    const response = await readOperation(state.id)

    if (record.state.phase !== 'pending') return
    if (!isLive(record.context)) {
      dispatch(record, { type: 'superseded' })
      return
    }
    applyPollResponse(record, response)
  }

  function applyPollResponse(
    record: OperationRecord,
    response: Awaited<ReturnType<typeof readOperation>>,
  ) {
    if (response.status === 'ok') {
      dispatch(record, { type: 'status_polled', status: response.value.data })
      continueOrExpire(record)
      return
    }
    if (
      response.code === 'SUPERSEDED' ||
      response.code === 'ACCESS_DENIED' ||
      response.code === 'NOT_AUTHENTICATED'
    ) {
      dispatch(record, { type: 'superseded' })
    } else if (response.code === 'NOT_FOUND') {
      dispatch(record, { type: 'lost' })
    } else {
      continueOrExpire(record)
    }
  }

  function destinationFor(
    presentation: BillingPresentation,
  ): BillingPresentationState {
    return presentation === 'hosted'
      ? { presentation, hostedDestination: hostedDestination() }
      : { presentation }
  }

  function adopt(input: AdoptInput, includeSettled = false): OperationRecord {
    const existing = operations.get(input.id)
    if (
      existing !== undefined &&
      existing.state.phase !== 'timed_out' &&
      existing.state.phase !== 'superseded' &&
      !(includeSettled && isStillSettling(existing.state))
    ) {
      const status = input.initialStatus
      if (
        existing.state.phase === 'pending' &&
        status?.id === input.id &&
        status.status !== 'pending'
      )
        dispatch(existing, { type: 'status_polled', status })
      return existing
    }

    const state = initialPendingState(
      input,
      now(),
      destinationFor(input.presentation),
    )

    let resolveSettled: (state: BillingOperationState) => void = () => {}
    const settled = new Promise<BillingOperationState>((resolve) => {
      resolveSettled = resolve
    })
    const record: OperationRecord = {
      state,
      context: input.context,
      resumed: input.resumed,
      reportedAs: input.reportedAs,
      delayMs: undefined,
      waitingWithoutActionSince: undefined,
      timer: undefined,
      inFlightPoll: undefined,
      awaitingReturn: undefined,
      settled,
      resolveSettled,
    }
    operations.set(input.id, record)
    writePointer(record)
    report(record, {
      name: BILLING_OPERATION_TELEMETRY_EVENT.started,
      billing_op_id: input.id,
      operation_type: input.kind,
      presentation: input.presentation,
      resumed: input.resumed,
    })
    emitFrictionTelemetry(record, undefined)
    if (input.returnedFrom !== undefined) {
      emitHostedStepTelemetry(
        record,
        BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT.returned,
        {
          ...input.returnedFrom,
          navigation: 'redirect',
        },
      )
    }
    startObserving(record, input, state)
    return record
  }

  function startObserving(
    record: OperationRecord,
    input: AdoptInput,
    state: PendingBillingOperation,
  ) {
    if (input.initialStatus !== undefined) {
      dispatch(record, { type: 'status_polled', status: input.initialStatus })
      continueOrExpire(record)
      return
    }
    if (!input.resumed || state.actionUrl !== undefined) publish(record)
    void poll(record)
  }

  function routeFor(
    rail: BillingStatusData['billing_rail'],
    issued: { readonly actionUrl?: string; readonly clientSecret?: string },
  ): BillingPresentation {
    return selectBillingPresentation({
      embeddedCheckoutAvailable: embeddedCheckoutAvailable(),
      billingRail: rail,
      ...(issued.actionUrl === undefined
        ? {}
        : { hostedUrl: issued.actionUrl }),
      ...(issued.clientSecret === undefined
        ? {}
        : { clientSecret: issued.clientSecret }),
    })
  }

  async function beginOnce(
    kind: BillingOperationKind,
    context: BillingScopeContext,
    issue: (
      scope: BillingScope,
    ) => Promise<BillingResult<IssuedBillingOperation>>,
  ): Promise<BillingResult<BillingOperationState>> {
    const status = await statusReader.read()
    if (!isLive(context)) return SUPERSEDED
    if (status.status === 'error') return status

    const rail = status.value.status.billing_rail
    const parked = await resubmitTarget(
      pendingFromStatus(status.value.status),
      kind,
    )
    if (!isLive(context)) return SUPERSEDED
    if (parked === 'refused') return OPERATION_ALREADY_PENDING

    const attemptStartedAt = now()
    const issued = await issue(context.scope)
    if (!isLive(context)) {
      return leftScope(context, kind, rail, issued, attemptStartedAt)
    }
    if (issued.status === 'error') return issued

    const resumed =
      parked === undefined ? undefined : resumeParked(parked, issued.value)
    if (resumed !== undefined) return { status: 'ok', value: resumed }

    const record = adopt({
      id: issued.value.operationId,
      kind,
      context,
      presentation: routeFor(rail, issued.value),
      ...continuationOf(issued.value),
      attemptStartedAt,
      resumed: false,
      awaitedHere: true,
    })
    return { status: 'ok', value: record.state }
  }

  function leftScope(
    context: BillingScopeContext,
    kind: BillingOperationKind,
    rail: BillingStatusData['billing_rail'],
    issued: BillingResult<IssuedBillingOperation>,
    attemptStartedAt: number,
  ): typeof SUPERSEDED {
    if (issued.status === 'ok') {
      pointers.write(context.scope, {
        operationId: issued.value.operationId,
        kind,
        presentation: routeFor(rail, issued.value),
        attemptStartedAt,
        awaited: true,
      })
    }
    return SUPERSEDED
  }

  async function resubmitTarget(
    pending: ServerPendingOperation | undefined,
    kind: BillingOperationKind,
  ): Promise<OperationRecord | 'refused' | undefined> {
    if (pending?.kind !== kind) return undefined
    const record = operations.get(pending.id)
    if (
      record?.state.phase === 'pending' &&
      record.state.serverPhase === undefined
    ) {
      const read = await readOperation(pending.id)
      if (read.status === 'ok') {
        dispatch(record, { type: 'status_polled', status: read.value.data })
      }
    }
    return record?.state.phase === 'pending' &&
      record.state.serverPhase === 'awaiting_payment_method'
      ? record
      : 'refused'
  }

  function resumeParked(
    parked: OperationRecord,
    issued: IssuedBillingOperation,
  ): BillingOperationState | undefined {
    if (parked.state.id !== issued.operationId) {
      dispatch(parked, { type: 'superseded' })
      return undefined
    }
    if (issued.actionUrl !== undefined) {
      dispatch(parked, { type: 'action_reissued', actionUrl: issued.actionUrl })
    }
    return parked.state
  }

  function begin(
    kind: BillingOperationKind,
    issue: (
      scope: BillingScope,
    ) => Promise<BillingResult<IssuedBillingOperation>>,
  ): Promise<BillingResult<BillingOperationState>> {
    if (lifetime.disposed) return Promise.resolve(SUPERSEDED)
    const context = scopeTracker.capture()
    if (context === undefined) return Promise.resolve(NOT_AUTHENTICATED)
    commandsBegun++

    const inFlight = inFlightCommands.get(kind)
    if (inFlight !== undefined && isLive(inFlight.context)) {
      return inFlight.promise
    }
    const attempt = beginOnce(kind, context, issue).finally(() => {
      if (inFlightCommands.get(kind)?.promise === attempt) {
        inFlightCommands.delete(kind)
      }
    })
    inFlightCommands.set(kind, { context, promise: attempt })
    return attempt
  }

  function fromPointer(
    pointer: BillingOperationPointer,
    context: BillingScopeContext,
  ): AdoptInput {
    return {
      id: pointer.operationId,
      kind: pointer.kind,
      context,
      ...resumedFrom(pointer),
    }
  }

  function recoverFromPointer(
    failure: BillingFailure,
    pointer: BillingOperationPointer | undefined,
    context: BillingScopeContext,
    includeSettled: boolean,
  ): BillingResult<BillingOperationState | undefined> {
    if (failure.code !== 'REQUEST_FAILED' || pointer === undefined) {
      return failure
    }
    const record = adopt(fromPointer(pointer, context), includeSettled)
    return { status: 'ok', value: record.state }
  }

  function resumeServerPending(
    pending: ServerPendingOperation,
    rail: BillingStatusData['billing_rail'],
    pointer: BillingOperationPointer | undefined,
    context: BillingScopeContext,
    includeSettled: boolean,
  ): BillingResult<BillingOperationState> {
    const known = pointer?.operationId === pending.id ? pointer : undefined
    const record = adopt(
      {
        ...pending,
        context,
        ...(known === undefined
          ? {
              presentation: routeFor(rail, pending),
              attemptStartedAt: now(),
              resumed: true,
              awaitedHere: false,
            }
          : resumedFrom(known)),
      },
      includeSettled,
    )
    return { status: 'ok', value: record.state }
  }

  async function probePointer(
    pointer: BillingOperationPointer,
    context: BillingScopeContext,
    includeSettled: boolean,
    signal?: AbortSignal,
  ): Promise<BillingResult<BillingOperationState | undefined>> {
    const probe = await readOperation(pointer.operationId, signal)
    if (signal?.aborted || !isLive(context)) return SUPERSEDED
    if (probe.status === 'error') {
      if (probe.code !== 'NOT_FOUND') return probe
      pointers.clear(context.scope, pointer.operationId)
      return { status: 'ok', value: undefined }
    }
    const record = adopt(
      { ...fromPointer(pointer, context), initialStatus: probe.value.data },
      includeSettled,
    )
    return { status: 'ok', value: record.state }
  }

  function readPointer(
    scope: BillingScope,
    includeSettled: boolean,
  ): BillingOperationPointer | undefined {
    const pointer = pointers.read(scope)
    return pointer?.settled === undefined || includeSettled
      ? pointer
      : undefined
  }

  async function recoverNamed(
    named: NamedRecovery,
    rail: BillingStatusData['billing_rail'],
    pointer: BillingOperationPointer | undefined,
    context: BillingScopeContext,
    includeSettled: boolean,
    pending: ServerPendingOperation | undefined,
    signal?: AbortSignal,
  ): Promise<BillingResult<BillingOperationState | undefined>> {
    const before = operations.get(named.id)?.state
    const read = await readOperation(named.id, signal)
    if (
      signal?.aborted ||
      !isLive(context) ||
      commandsBegun !== named.commandsAtStart
    )
      return SUPERSEDED
    if (read.status === 'error') {
      if (
        pending?.id === named.id &&
        pending.kind === named.kind &&
        (read.code === 'NOT_FOUND' || read.code === 'REQUEST_FAILED')
      )
        return resumeServerPending(
          pending,
          rail,
          pointer,
          context,
          includeSettled,
        )
      return read.code === 'NOT_FOUND'
        ? { status: 'ok', value: undefined }
        : read
    }
    const served = continuationOf({
      actionUrl: read.value.data.action_url,
      clientSecret: read.value.data.payment_intent_client_secret,
    })
    const known = pointer?.operationId === named.id ? pointer : undefined
    const record = adopt(
      {
        id: named.id,
        kind: named.kind,
        context,
        ...served,
        initialStatus: read.value.data,
        ...(known === undefined
          ? {
              presentation: routeFor(rail, served),
              attemptStartedAt: now(),
              resumed: true,
              awaitedHere: false,
            }
          : resumedFrom(known)),
      },
      includeSettled,
    )
    if (before?.phase === 'pending' && record.state === before) {
      dispatch(record, { type: 'status_polled', status: read.value.data })
    }
    return { status: 'ok', value: record.state }
  }

  async function recover({
    includeSettled = false,
    preferWorkspacePending = false,
    operation,
    signal,
  }: BillingRecoverOptions = {}): Promise<
    BillingResult<BillingOperationState | undefined>
  > {
    if (lifetime.disposed || signal?.aborted) return SUPERSEDED
    const context = scopeTracker.capture()
    if (context === undefined) return NOT_AUTHENTICATED
    const named =
      operation === undefined
        ? undefined
        : { ...operation, commandsAtStart: commandsBegun }

    const status = await statusReader.read(
      signal === undefined ? undefined : { signal },
    )
    if (
      signal?.aborted ||
      !isLive(context) ||
      (named && commandsBegun !== named.commandsAtStart)
    )
      return SUPERSEDED
    const pointer = readPointer(context.scope, includeSettled)
    if (status.status === 'error') {
      return recoverFromPointer(status, pointer, context, includeSettled)
    }

    return recoverServed(
      status.value.status,
      named,
      pointer,
      context,
      includeSettled,
      preferWorkspacePending,
      signal,
    )
  }

  function recoverServed(
    status: BillingStatusData,
    operation: NamedRecovery | undefined,
    pointer: BillingOperationPointer | undefined,
    context: BillingScopeContext,
    includeSettled: boolean,
    preferWorkspacePending: boolean,
    signal?: AbortSignal,
  ): Promise<BillingResult<BillingOperationState | undefined>> {
    const pending = pendingFromStatus(status)
    if (
      operation !== undefined &&
      !(
        preferWorkspacePending &&
        pending?.kind === operation.kind &&
        pending.id !== operation.id
      )
    ) {
      return recoverNamed(
        operation,
        status.billing_rail,
        pointer,
        context,
        includeSettled,
        pending,
        signal,
      )
    }
    if (pending !== undefined) {
      return Promise.resolve(
        resumeServerPending(
          pending,
          status.billing_rail,
          pointer,
          context,
          includeSettled,
        ),
      )
    }
    if (pointer === undefined)
      return Promise.resolve({ status: 'ok', value: undefined })
    return probePointer(pointer, context, includeSettled, signal)
  }

  function wake() {
    for (const record of operations.values()) {
      reportReturnFromNewTab(record)
      if (record.state.phase !== 'pending') continue
      if (isDrivingChallenge(record.state)) continue
      void poll(record)
    }
  }

  function refusedSwitch(
    state: PendingBillingOperation,
    presentation: BillingPresentation,
  ): PresentationSwitchOutcome | undefined {
    if (state.presentation === presentation) return 'unchanged'
    if (presentation === 'hosted') {
      return state.actionUrl === undefined ? 'no_hosted_url' : undefined
    }
    return !embeddedCheckoutAvailable() || state.challenge === undefined
      ? 'embedded_unavailable'
      : undefined
  }

  function switchEvent(
    presentation: BillingPresentation,
  ): BillingOperationEvent {
    return presentation === 'hosted'
      ? {
          type: 'presentation_switched',
          presentation,
          hostedDestination: hostedDestination(),
        }
      : { type: 'presentation_switched', presentation }
  }

  function switchPresentation(
    operationId: string,
    presentation: BillingPresentation,
  ): PresentationSwitchOutcome {
    const record = operations.get(operationId)
    if (record === undefined) return 'unknown_operation'
    const state = record.state
    if (state.phase !== 'pending') return 'not_pending'
    const refusal = refusedSwitch(state, presentation)
    if (refusal !== undefined) return refusal
    dispatch(record, switchEvent(presentation))
    writePointer(record, savedRedirect(record.context.scope, operationId))
    record.delayMs = undefined
    schedule(record)
    return 'switched'
  }

  function reportReturnFromNewTab(record: OperationRecord) {
    const visit = record.awaitingReturn
    if (visit === undefined) return
    record.awaitingReturn = undefined
    emitHostedStepTelemetry(
      record,
      BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT.returned,
      visit,
    )
  }

  function reportHostedStepOpened(
    operationId: string,
    navigation: CheckoutRedirectNavigation,
    methodKind?: CheckoutMethodKind,
  ) {
    const record = operations.get(operationId)
    if (record === undefined || record.state.phase !== 'pending') return
    const state = record.state
    const redirect = {
      destination:
        state.presentation === 'hosted' ? state.hostedDestination : 'stripe',
      step: hostedStepOf(state),
      ...(methodKind === undefined ? {} : { method_kind: methodKind }),
    } as const
    const visit = { ...redirect, navigation }
    if (navigation === 'redirect') {
      writePointer(record, redirect)
    } else {
      record.awaitingReturn = visit
    }
    emitHostedStepTelemetry(
      record,
      BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT.redirectStarted,
      visit,
    )
  }

  function reportChallengeStarted(operationId: string) {
    const record = operations.get(operationId)
    if (record === undefined) return
    dispatch(record, { type: 'challenge_started' })
    if (record.state.phase === 'pending' && isDrivingChallenge(record.state)) {
      stopTimer(record)
    }
  }

  function reportChallengeSettled(
    operationId: string,
    outcome: 'completed' | 'failed',
  ) {
    const record = operations.get(operationId)
    if (record === undefined || record.state.phase !== 'pending') return
    dispatch(record, { type: 'challenge_settled', outcome })
    record.delayMs = undefined
    if (outcome === 'completed') void poll(record)
    else schedule(record)
  }

  return {
    begin,
    recover,
    wake,
    switchPresentation,
    reportHostedStepOpened,
    reportChallengeStarted,
    reportChallengeSettled,
    get: (operationId) => operations.get(operationId)?.state,
    getSnapshot: () => [...operations.values()].map((record) => record.state),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    settled: (operationId) => operations.get(operationId)?.settled,
    dispose: () => {
      lifetime.disposed = true
      for (const record of operations.values()) {
        stopTimer(record)
        const next = reduceBillingOperation(record.state, {
          type: 'superseded',
        })
        if (next === record.state) continue
        record.state = next
        record.resolveSettled(next)
      }
      operations.clear()
      inFlightCommands.clear()
      listeners.clear()
      scopeTracker.dispose()
    },
  }
}
