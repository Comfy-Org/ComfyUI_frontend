/**
 * The one shape every billing read has: capture the scope, issue a validated
 * request, and refuse to attribute the answer to a scope that has since taken
 * over. Only the route, the decoder, and the projection into a snapshot differ
 * between reads, so only those live in the readers.
 *
 * What the skeleton owns is what a reader therefore cannot get wrong on its
 * own: one shared request per scope and route, a caller's signal releasing
 * only that caller, the publish fence that reports a late answer as
 * `SUPERSEDED`, and the denial that drops a published snapshot unless it
 * predates a change the host reported.
 */
import type {
  BillingRequest,
  BillingResult,
  BillingTransport
} from './billingContracts'
import type {
  BillingScope,
  BillingScopeContext,
  BillingScopeSource
} from './billingScope'
import { createBillingScopeTracker } from './billingScope'
import type { ParsedBillingBody, ValidatedBillingResponse } from './sharedRead'
import {
  matchesScopedRead,
  readValidatedBillingResponse,
  releaseOnAbort
} from './sharedRead'

/** The options every reader's `read` accepts. */
export interface ScopedReadOptions {
  readonly signal?: AbortSignal
  /**
   * Answers only from a request this call issues: skips the cached snapshot
   * and never joins a read already in flight.
   */
  readonly forceRefresh?: boolean
}

export interface ScopedReaderDefinition<
  TData,
  TSnapshot,
  TOptions extends ScopedReadOptions
> {
  readonly transport: BillingTransport
  /** Where the core learns which user, workspace, and role it runs as. */
  readonly scopeSource: BillingScopeSource
  /**
   * The route to request, as a function for a read whose query varies per
   * call. The resolved route joins the scope in identifying an in-flight
   * read, so two callers asking for different pages each get their own answer
   * rather than the first one's.
   */
  readonly route: string | ((options: TOptions | undefined) => string)
  readonly parse: (body: unknown) => ParsedBillingBody<TData>
  /**
   * The reader's own reading of a validated response. Returning a failure is
   * how a reader refuses an answer its decoder alone cannot reject.
   */
  readonly project: (
    response: ValidatedBillingResponse<TData>,
    scope: BillingScope
  ) => BillingResult<TSnapshot>
  /** The request budget, for a read that bounds itself or lets its caller. */
  readonly timeoutMs?: (options: TOptions | undefined) => number | undefined
  /**
   * The published snapshot this call may be served from instead of asking.
   * Absent for a reader that always requests.
   */
  readonly cached?: (
    snapshot: TSnapshot | undefined,
    scope: BillingScope,
    options: TOptions | undefined
  ) => TSnapshot | undefined
  /**
   * What to publish once the read settles in scope, given whether the host
   * fenced the request while it was in flight. `undefined` publishes nothing,
   * and the callers waiting on the request are still served what it read.
   */
  readonly publish?: (
    value: TSnapshot,
    fenced: boolean
  ) => TSnapshot | undefined
}

export interface ScopedReader<TSnapshot, TOptions extends ScopedReadOptions> {
  readonly read: (options?: TOptions) => Promise<BillingResult<TSnapshot>>
  readonly getSnapshot: () => TSnapshot | undefined
  /** Replaces what `getSnapshot` publishes; `undefined` drops it. */
  readonly setSnapshot: (snapshot: TSnapshot | undefined) => void
  /**
   * Marks every request still pending as fenced for `publish`, and keeps later
   * reads from joining the one in flight.
   */
  readonly fenceInFlight: () => void
  readonly dispose: () => void
}

interface PendingRead {
  fenced: boolean
  decided: boolean
  readonly successors: PendingRead[]
}

function overruled(pending: PendingRead): boolean {
  return pending.successors.some((successor) => successor.decided)
}

interface InFlightRead<TSnapshot> {
  readonly context: BillingScopeContext
  readonly route: string
  readonly promise: Promise<BillingResult<TSnapshot>>
  /**
   * Lives outside the attempt so the read body can consult it without
   * referencing the object that holds its own promise.
   */
  readonly pending: PendingRead
}

function publishAsRead<TSnapshot>(value: TSnapshot): TSnapshot {
  return value
}

export function createScopedReader<
  TData,
  TSnapshot,
  TOptions extends ScopedReadOptions
>(
  definition: ScopedReaderDefinition<TData, TSnapshot, TOptions>
): ScopedReader<TSnapshot, TOptions> {
  const {
    transport,
    scopeSource,
    route,
    parse,
    project,
    timeoutMs,
    cached,
    publish = publishAsRead
  } = definition

  const resolveRoute: (options: TOptions | undefined) => string =
    typeof route === 'string' ? () => route : route

  let snapshot: TSnapshot | undefined
  let inFlight: InFlightRead<TSnapshot> | undefined
  const unsettled = new Set<InFlightRead<TSnapshot>>()
  const lifetime = { disposed: false }
  const scopeTracker = createBillingScopeTracker(scopeSource, () => {
    snapshot = undefined
    inFlight = undefined
  })

  async function request(
    scope: BillingScope,
    options: TOptions | undefined,
    resolvedRoute: string
  ): Promise<BillingResult<TSnapshot>> {
    const budget = timeoutMs?.(options)
    const billingRequest: BillingRequest = {
      method: 'GET',
      route: resolvedRoute,
      ...(budget === undefined ? {} : { timeoutMs: budget })
    }
    const response = await readValidatedBillingResponse(
      transport,
      billingRequest,
      parse
    )
    if (response.status === 'error') return response

    return project(response.value, scope)
  }

  function publishSettled(
    value: TSnapshot,
    pending: PendingRead
  ): BillingResult<TSnapshot> {
    const published = publish(value, pending.fenced)
    if (published !== undefined && !overruled(pending)) {
      snapshot = published
      pending.decided = true
    }
    return { status: 'ok', value: published ?? value }
  }

  async function settle(
    context: BillingScopeContext,
    pending: PendingRead,
    options: TOptions | undefined,
    resolvedRoute: string
  ): Promise<BillingResult<TSnapshot>> {
    const result = await request(context.scope, options, resolvedRoute)
    if (lifetime.disposed || !scopeTracker.isCurrent(context)) {
      return { status: 'error', code: 'SUPERSEDED' }
    }

    if (result.status !== 'ok') {
      const deniedNow =
        result.code === 'ACCESS_DENIED' &&
        !pending.fenced &&
        !overruled(pending)
      if (deniedNow) {
        snapshot = undefined
        pending.decided = true
      }
      return result
    }

    return publishSettled(result.value, pending)
  }

  function inFlightFor(
    context: BillingScopeContext,
    resolvedRoute: string
  ): InFlightRead<TSnapshot> | undefined {
    return matchesScopedRead(inFlight, context) &&
      inFlight.route === resolvedRoute
      ? inFlight
      : undefined
  }

  function retire(
    context: BillingScopeContext,
    resolvedRoute: string,
    successor: PendingRead
  ): void {
    for (const attempt of unsettled) {
      if (
        matchesScopedRead(attempt, context) &&
        attempt.route === resolvedRoute
      ) {
        attempt.pending.successors.push(successor)
      }
    }
  }

  function join(
    context: BillingScopeContext,
    resolvedRoute: string,
    forceRefresh: boolean
  ): Promise<BillingResult<TSnapshot>> | undefined {
    if (forceRefresh) return undefined
    const previous = inFlightFor(context, resolvedRoute)
    return previous !== undefined && !previous.pending.fenced
      ? previous.promise
      : undefined
  }

  function issue(
    context: BillingScopeContext,
    options: TOptions | undefined,
    resolvedRoute: string,
    forceRefresh: boolean
  ): Promise<BillingResult<TSnapshot>> {
    const pending: PendingRead = {
      fenced: false,
      decided: false,
      successors: []
    }
    if (forceRefresh || inFlightFor(context, resolvedRoute) !== undefined) {
      retire(context, resolvedRoute, pending)
    }
    const attempt: InFlightRead<TSnapshot> = {
      context,
      route: resolvedRoute,
      promise: settle(context, pending, options, resolvedRoute),
      pending
    }

    inFlight = attempt
    unsettled.add(attempt)
    const release = () => {
      unsettled.delete(attempt)
      if (inFlight === attempt) inFlight = undefined
    }
    attempt.promise.then(release, release)
    return attempt.promise
  }

  async function read(options?: TOptions): Promise<BillingResult<TSnapshot>> {
    if (lifetime.disposed) return { status: 'error', code: 'SUPERSEDED' }

    const context = scopeTracker.capture()
    if (context === undefined) {
      return { status: 'error', code: 'NOT_AUTHENTICATED' }
    }

    const forceRefresh = options?.forceRefresh === true
    const served = forceRefresh
      ? undefined
      : cached?.(snapshot, context.scope, options)
    if (served !== undefined) return { status: 'ok', value: served }

    const resolvedRoute = resolveRoute(options)
    const shared =
      join(context, resolvedRoute, forceRefresh) ??
      issue(context, options, resolvedRoute, forceRefresh)
    return releaseOnAbort(shared, options?.signal)
  }

  return {
    read,
    getSnapshot: () => snapshot,
    setSnapshot: (next) => {
      snapshot = next
    },
    fenceInFlight: () => {
      for (const attempt of unsettled) attempt.pending.fenced = true
    },
    dispose: () => {
      lifetime.disposed = true
      snapshot = undefined
      inFlight = undefined
      scopeTracker.dispose()
    }
  }
}
