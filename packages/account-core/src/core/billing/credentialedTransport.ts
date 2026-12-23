import type {
  RequestAuthorization,
  RequestAuthorizer,
} from '#/core/requestAuth'
import type {
  WebSession,
  WebSessionErrorCode,
  WebSessionFailure,
  WebSessionResult,
} from '#/core/sessionContracts'

import type {
  BillingHttpResponse,
  BillingRequest,
  BillingResult,
  BillingTransport,
} from './billingContracts'
import { readBillingErrorCode } from './billingErrorBody'
import type { BillingScope, BillingScopeSource } from './billingScope'
import { sameBillingScope } from './billingScope'
import {
  DEFAULT_BILLING_TIMEOUT_MS,
  exchangeBillingRequest,
  startRequestBudget,
} from './transportExchange'

export interface CredentialedBillingTransportOptions {
  readonly resolveUrl: (route: string) => string
  readonly scopeSource: BillingScopeSource
  readonly credentials?: RequestCredentials
  readonly fetchImpl?: typeof fetch
  readonly defaultTimeoutMs?: number
  readonly webSession?: CredentialedWebSession
}

export interface CredentialedWebSession {
  readonly authorize: RequestAuthorizer
  readonly getSession: () => WebSession | undefined
  readonly readSession: (request: {
    readonly expectedUserId: string
    readonly signal: AbortSignal
  }) => Promise<WebSessionResult>
}

type Exchange = BillingResult<BillingHttpResponse>

function movedOutOfScope(
  source: BillingScopeSource,
  captured: BillingScope,
): boolean {
  const current = source.getScope()
  return current === undefined || !sameBillingScope(captured, current)
}

function markSessionEnded(response: BillingHttpResponse): BillingHttpResponse {
  if (response.httpStatus !== 401) return response
  return { ...response, authenticationNotRenewable: true }
}

const SESSION_ENDED: ReadonlySet<WebSessionErrorCode> = new Set([
  'NO_SESSION',
  'SESSION_EXPIRED',
  'SESSION_REVOKED',
])

function isCsrfInvalid(response: BillingHttpResponse): boolean {
  return (
    response.httpStatus === 403 &&
    readBillingErrorCode(response.body) === 'csrf_invalid'
  )
}

function rereadFailure({ code }: WebSessionFailure): Exchange {
  if (code === 'IDENTITY_CHANGED')
    return { status: 'error', code: 'SUPERSEDED' }
  return {
    status: 'error',
    code: SESSION_ENDED.has(code) ? 'NOT_AUTHENTICATED' : 'REQUEST_FAILED',
  }
}

async function exchangeWithSession(
  request: BillingRequest,
  webSession: CredentialedWebSession,
  session: WebSession,
  context: {
    readonly workspaceId: string
    readonly signal: AbortSignal
    readonly stillInScope: () => boolean
    readonly send: (authorization: RequestAuthorization) => Promise<Exchange>
  },
): Promise<Exchange> {
  const sendAs = async (current: WebSession) => {
    const authorization = await webSession.authorize(
      { kind: 'session', session: current },
      {
        target: 'ingest',
        method: request.method,
        workspaceId: context.workspaceId,
      },
    )
    return context.send(authorization)
  }

  const first = await sendAs(session)
  if (first.status === 'error' || !isCsrfInvalid(first.value)) return first
  if (!context.stillInScope()) return { status: 'error', code: 'SUPERSEDED' }

  const reread = await webSession.readSession({
    expectedUserId: session.user.id,
    signal: context.signal,
  })
  if (reread.status === 'error') return rereadFailure(reread)
  if (!context.stillInScope()) return { status: 'error', code: 'SUPERSEDED' }
  return sendAs(reread.session)
}

export function createCredentialedBillingTransport(
  options: CredentialedBillingTransportOptions,
): BillingTransport {
  const {
    resolveUrl,
    scopeSource,
    credentials = 'include',
    fetchImpl = fetch,
    defaultTimeoutMs = DEFAULT_BILLING_TIMEOUT_MS,
    webSession,
  } = options

  type Send = (
    request: BillingRequest,
    captured: BillingScope,
    signal: AbortSignal,
  ) => Promise<Exchange>

  const exchange = (
    request: BillingRequest,
    signal: AbortSignal,
    auth: {
      readonly credentials?: RequestCredentials
      readonly headers?: Readonly<Record<string, string>>
    },
  ) =>
    exchangeBillingRequest(request, {
      fetchImpl,
      url: resolveUrl(request.route),
      signal,
      ...auth,
    })

  const sendPlain: Send = (request, _captured, signal) =>
    exchange(request, signal, { credentials })

  function sessionSender(session: WebSession | undefined): Send | undefined {
    if (webSession === undefined || session === undefined) return undefined
    return (request, captured, signal) =>
      exchangeWithSession(request, webSession, session, {
        workspaceId: captured.workspaceId,
        signal,
        stillInScope: () => !movedOutOfScope(scopeSource, captured),
        send: (authorization) => exchange(request, signal, authorization),
      })
  }

  return async function transport(
    request: BillingRequest,
  ): Promise<BillingResult<BillingHttpResponse>> {
    const captured = scopeSource.getScope()
    const send =
      webSession === undefined
        ? sendPlain
        : sessionSender(webSession.getSession())
    if (captured === undefined || send === undefined) {
      return { status: 'error', code: 'NOT_AUTHENTICATED' }
    }

    const budget = startRequestBudget(
      request.signal,
      request.timeoutMs ?? defaultTimeoutMs,
    )
    try {
      const response = await send(request, captured, budget.signal)
      if (response.status === 'error') return response
      if (movedOutOfScope(scopeSource, captured)) {
        return { status: 'error', code: 'SUPERSEDED' }
      }
      return { status: 'ok', value: markSessionEnded(response.value) }
    } catch {
      return { status: 'error', code: 'REQUEST_FAILED' }
    } finally {
      budget.close()
    }
  }
}
