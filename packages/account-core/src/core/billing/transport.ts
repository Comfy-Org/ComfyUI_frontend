import type { SessionRequestOptions } from '#/core/session'
import type {
  AccountCredential,
  SessionErrorCode,
  SessionFailure,
} from '#/core/sessionContracts'

import type {
  BillingErrorCode,
  BillingFailure,
  BillingHttpResponse,
  BillingRequest,
  BillingResult,
  BillingSession,
  BillingTransport,
} from './billingContracts'
import {
  DEFAULT_BILLING_TIMEOUT_MS,
  exchangeBillingRequest,
  startRequestBudget,
} from './transportExchange'

export interface SessionBillingTransportOptions {
  readonly session: BillingSession
  readonly resolveUrl: (route: string) => string
  readonly workspaceId?: () => string | undefined
  readonly fetchImpl?: typeof fetch
  readonly defaultTimeoutMs?: number
}

function codeForSessionFailure(code: SessionErrorCode): BillingErrorCode {
  if (code === 'ACCESS_DENIED' || code === 'SSO_REQUIRED') {
    return 'ACCESS_DENIED'
  }
  if (code === 'WORKSPACE_NOT_FOUND') return 'NOT_FOUND'
  if (code === 'NOT_AUTHENTICATED' || code === 'INVALID_FIREBASE_TOKEN') {
    return 'NOT_AUTHENTICATED'
  }
  return 'REQUEST_FAILED'
}

function billingFailureForSession(failure: SessionFailure): BillingFailure {
  return {
    status: 'error',
    code: codeForSessionFailure(failure.code),
    ...(failure.httpStatus === undefined
      ? {}
      : { httpStatus: failure.httpStatus }),
  }
}

export function createSessionBillingTransport(
  options: SessionBillingTransportOptions,
): BillingTransport {
  const {
    session,
    resolveUrl,
    workspaceId,
    fetchImpl = fetch,
    defaultTimeoutMs = DEFAULT_BILLING_TIMEOUT_MS,
  } = options

  const superseded = (uid: string, workspace: string): boolean => {
    const snapshot = session.getSnapshot()
    if (snapshot.phase === 'signed-out') return true
    if (snapshot.user !== null && snapshot.user.uid !== uid) return true
    return (
      snapshot.session !== undefined &&
      snapshot.session.workspace.id !== workspace
    )
  }

  async function ensureBillingSession(
    mintOptions: SessionRequestOptions,
  ): Promise<BillingResult<AccountCredential>> {
    const minted = await session.ensureFresh(undefined, {
      ...mintOptions,
      preserveCredentialOnTransientFailure: true,
    })
    if (minted === undefined) {
      return { status: 'error', code: 'NOT_AUTHENTICATED' }
    }
    if (minted.status === 'error') return billingFailureForSession(minted)
    return { status: 'ok', value: minted.session }
  }

  function send(
    request: BillingRequest,
    token: string,
    signal: AbortSignal,
  ): Promise<BillingResult<BillingHttpResponse>> {
    return exchangeBillingRequest(request, {
      fetchImpl,
      url: resolveUrl(request.route),
      signal,
      headers: { Authorization: `Bearer ${token}` },
    })
  }

  async function retryUnauthorized(
    request: BillingRequest,
    response: BillingHttpResponse,
    mintOptions: SessionRequestOptions & { readonly signal: AbortSignal },
    expectedUid: string,
    expectedWorkspace: string,
  ): Promise<BillingResult<BillingHttpResponse>> {
    if (response.httpStatus !== 401) return { status: 'ok', value: response }

    const replayable =
      request.method === 'GET' || request.idempotencyKey !== undefined
    if (!replayable) {
      return {
        status: 'ok',
        value: { ...response, authenticationRetrySkipped: true },
      }
    }

    const reminted = await session.remint(undefined, mintOptions)
    if (reminted?.status !== 'ok') return { status: 'ok', value: response }
    if (
      reminted.session.uid !== expectedUid ||
      reminted.session.workspace.id !== expectedWorkspace
    ) {
      return { status: 'error', code: 'SUPERSEDED' }
    }
    return send(request, reminted.session.token, mintOptions.signal)
  }

  return async function transport(
    request: BillingRequest,
  ): Promise<BillingResult<BillingHttpResponse>> {
    const timeoutMs = request.timeoutMs ?? defaultTimeoutMs
    const budget = startRequestBudget(request.signal, timeoutMs)
    const target = workspaceId?.()
    const mintOptions = {
      signal: budget.signal,
      timeoutMs,
      ...(target === undefined ? {} : { workspaceId: target }),
    }

    try {
      const minted = await ensureBillingSession(mintOptions)
      if (minted.status === 'error') return minted

      const { uid } = minted.value
      const workspace = minted.value.workspace.id
      const firstAttempt = await send(
        request,
        minted.value.token,
        budget.signal,
      )
      if (firstAttempt.status === 'error') return firstAttempt

      const finalAttempt = await retryUnauthorized(
        request,
        firstAttempt.value,
        mintOptions,
        uid,
        workspace,
      )
      if (finalAttempt.status === 'error') return finalAttempt

      if (superseded(uid, workspace)) {
        return { status: 'error', code: 'SUPERSEDED' }
      }

      return finalAttempt
    } catch {
      return { status: 'error', code: 'REQUEST_FAILED' }
    } finally {
      budget.close()
    }
  }
}
