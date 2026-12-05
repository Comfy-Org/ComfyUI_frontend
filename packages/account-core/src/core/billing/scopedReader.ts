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

export interface ScopedReadOptions {
  readonly signal?: AbortSignal
}

export interface ScopedReaderDefinition<
  TData,
  TSnapshot,
  TOptions extends ScopedReadOptions
> {
  readonly transport: BillingTransport
  readonly scopeSource: BillingScopeSource
  readonly route: string | ((options: TOptions | undefined) => string)
  readonly parse: (body: unknown) => ParsedBillingBody<TData>
  readonly project: (
    response: ValidatedBillingResponse<TData>,
    scope: BillingScope
  ) => BillingResult<TSnapshot>
  readonly timeoutMs?: (options: TOptions | undefined) => number | undefined
  readonly cached?: (
    snapshot: TSnapshot | undefined,
    scope: BillingScope,
    options: TOptions | undefined
  ) => TSnapshot | undefined
  readonly publish?: (
    value: TSnapshot,
    fenced: boolean
  ) => TSnapshot | undefined
}

export interface ScopedReader<TSnapshot, TOptions extends ScopedReadOptions> {
  readonly read: (options?: TOptions) => Promise<BillingResult<TSnapshot>>
  readonly getSnapshot: () => TSnapshot | undefined
  readonly setSnapshot: (snapshot: TSnapshot | undefined) => void
  readonly fenceInFlight: (options?: { readonly detach?: boolean }) => void
  readonly dispose: () => void
}

interface InFlightRead<TSnapshot> {
  readonly context: BillingScopeContext
  readonly route: string
  readonly promise: Promise<BillingResult<TSnapshot>>
  readonly pending: { fenced: boolean }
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
    fenced: boolean
  ): BillingResult<TSnapshot> {
    const published = publish(value, fenced)
    if (published !== undefined) snapshot = published
    return { status: 'ok', value: published ?? value }
  }

  async function settle(
    context: BillingScopeContext,
    pending: { fenced: boolean },
    options: TOptions | undefined,
    resolvedRoute: string
  ): Promise<BillingResult<TSnapshot>> {
    const result = await request(context.scope, options, resolvedRoute)
    if (lifetime.disposed || !scopeTracker.isCurrent(context)) {
      return { status: 'error', code: 'SUPERSEDED' }
    }

    if (result.status !== 'ok') {
      if (result.code === 'ACCESS_DENIED' && !pending.fenced) {
        snapshot = undefined
      }
      return result
    }

    return publishSettled(result.value, pending.fenced)
  }

  async function read(options?: TOptions): Promise<BillingResult<TSnapshot>> {
    if (lifetime.disposed) return { status: 'error', code: 'SUPERSEDED' }

    const context = scopeTracker.capture()
    if (context === undefined) {
      return { status: 'error', code: 'NOT_AUTHENTICATED' }
    }

    const served = cached?.(snapshot, context.scope, options)
    if (served !== undefined) return { status: 'ok', value: served }

    const resolvedRoute = resolveRoute(options)

    if (
      matchesScopedRead(inFlight, context) &&
      inFlight.route === resolvedRoute
    ) {
      return releaseOnAbort(inFlight.promise, options?.signal)
    }

    const pending = { fenced: false }
    const attempt: InFlightRead<TSnapshot> = {
      context,
      route: resolvedRoute,
      promise: settle(context, pending, options, resolvedRoute),
      pending
    }

    inFlight = attempt
    const release = () => {
      if (inFlight === attempt) inFlight = undefined
    }
    attempt.promise.then(release, release)

    return releaseOnAbort(attempt.promise, options?.signal)
  }

  return {
    read,
    getSnapshot: () => snapshot,
    setSnapshot: (next) => {
      snapshot = next
    },
    fenceInFlight: (fenceOptions) => {
      if (inFlight === undefined) return
      inFlight.pending.fenced = true
      if (fenceOptions?.detach === true) inFlight = undefined
    },
    dispose: () => {
      lifetime.disposed = true
      snapshot = undefined
      inFlight = undefined
      scopeTracker.dispose()
    }
  }
}
