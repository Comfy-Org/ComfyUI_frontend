/**
 * Workspace tokens for services that cannot read the session cookie. The
 * session mints one at `POST /auth/token` on first use, and each token is
 * reused per (session user, workspace) until it nears expiry. Failures come
 * back as web-session codes; nothing here retries or signs out.
 */
import {
  zErrorResponse,
  zExchangeTokenResponse,
} from '@comfyorg/ingest-types/zod'

import { COMFY_CLIENT } from './requestAuth'
import { timedSignal } from './requestTimeout'
import type { Deadline } from './serverClock'
import {
  clocksDivergedSince,
  clockSkewMs,
  deadlineAfter,
  remainingMs,
} from './serverClock'
import { SSO_REQUIRED_SERVER_CODE } from './ssoRequired'
import type {
  AccountCredential,
  WebSession,
  WebSessionErrorCode,
  WebSessionFailure,
} from './sessionContracts'

export interface SessionTokenMintOptions {
  /** Ingest API root, e.g. `https://cloud.comfy.org/api`. */
  readonly apiBaseUrl: string
  readonly fetchImpl: typeof fetch
  /** The live web session, or undefined when signed out. */
  readonly getSession: () => WebSession | undefined
  readonly now?: () => number
  /** Re-mint once a cached token has this long left. Default 60s. */
  readonly refreshBufferMs?: number
  /** Caps each mint, body included; a timeout is `SESSION_UNAVAILABLE`. Default: none. */
  readonly timeoutMs?: number
}

export interface SessionTokenFailure extends WebSessionFailure {
  /** From a 429's `Retry-After`; no request is sent until it passes. */
  readonly retryAfterMs?: number
}

export type SessionTokenResult =
  | { readonly status: 'ok'; readonly credential: AccountCredential }
  | SessionTokenFailure

export class SessionTokenError extends Error {
  constructor(readonly failure: SessionTokenFailure) {
    super(`Workspace token mint failed: ${failure.code}`)
    this.name = 'SessionTokenError'
  }
}

export interface SessionTokenMint {
  /** Never throws: every outcome is a result. */
  readonly mint: (workspaceId?: string) => Promise<SessionTokenResult>
  /** Like `mint`, but never serves the cached token; for the one 401 retry. */
  readonly remint: (workspaceId?: string) => Promise<SessionTokenResult>
  /** For `createRequestAuthorizer`; rejects with a `SessionTokenError`. */
  readonly getWorkspaceToken: (workspaceId?: string) => Promise<string>
}

export const DEFAULT_REFRESH_BUFFER_MS = 60_000
const MAX_RETRY_AFTER_MS = 10 * 60 * 1000

interface StatusRule {
  readonly byServerCode: Partial<Record<string, WebSessionErrorCode>>
  readonly fallback: WebSessionErrorCode
}

const STATUS_RULES: Partial<Record<number, StatusRule>> = {
  401: {
    byServerCode: {
      session_expired: 'SESSION_EXPIRED',
      session_revoked: 'SESSION_REVOKED',
      TOKEN_REVOKED: 'SESSION_REVOKED',
    },
    fallback: 'NO_SESSION',
  },
  403: {
    byServerCode: {
      csrf_invalid: 'CSRF_STALE',
      workspace_access_denied: 'WORKSPACE_ACCESS_DENIED',
      [SSO_REQUIRED_SERVER_CODE]: 'SSO_REQUIRED',
    },
    fallback: 'SESSION_REQUEST_REFUSED',
  },
  /** The workspace is unknown, deleted, or not the user's: one remedy. */
  404: {
    byServerCode: { NOT_FOUND: 'WORKSPACE_ACCESS_DENIED' },
    fallback: 'SESSION_REQUEST_REFUSED',
  },
}

const zServerCode = zErrorResponse.pick({ code: true })

function failure(
  code: WebSessionErrorCode,
  httpStatus?: number,
  serverCode?: string,
): SessionTokenFailure {
  return {
    status: 'error',
    code,
    retryable: code === 'SESSION_UNAVAILABLE',
    ...(httpStatus === undefined ? {} : { httpStatus }),
    ...(serverCode === undefined ? {} : { serverCode }),
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return undefined
  }
}

/** Retry-After is delay-seconds or an HTTP-date; either is capped. */
function retryAfterMs(value: string | null, nowMs: number): number | undefined {
  if (value === null) return undefined
  const seconds = Number(value)
  const delayMs = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(value) - nowMs
  return delayMs > 0 ? Math.min(delayMs, MAX_RETRY_AFTER_MS) : undefined
}

function rateLimited(response: Response, nowMs: number): SessionTokenFailure {
  const limited = failure('SESSION_UNAVAILABLE', response.status)
  const waitMs = retryAfterMs(response.headers.get('Retry-After'), nowMs)
  return waitMs === undefined ? limited : { ...limited, retryAfterMs: waitMs }
}

function codeFor(status: number, serverCode: string | undefined) {
  const rule = STATUS_RULES[status]
  if (rule === undefined) return 'SESSION_REQUEST_REFUSED'
  return rule.byServerCode[serverCode ?? ''] ?? rule.fallback
}

function classifyFailure(
  response: Response,
  body: unknown,
  nowMs: number,
): SessionTokenFailure {
  const { status } = response
  if (status === 429) return rateLimited(response, nowMs)
  if (status >= 500) return failure('SESSION_UNAVAILABLE', status)
  const parsed = zServerCode.safeParse(body)
  const serverCode = parsed.success ? parsed.data.code : undefined
  return failure(codeFor(status, serverCode), status, serverCode)
}

export function createSessionTokenMint({
  apiBaseUrl,
  fetchImpl,
  getSession,
  now = Date.now,
  refreshBufferMs = DEFAULT_REFRESH_BUFFER_MS,
  timeoutMs,
}: SessionTokenMintOptions): SessionTokenMint {
  const tokenUrl = `${apiBaseUrl.replace(/\/+$/, '')}/auth/token`
  /** Keyed by workspace; every entry belongs to `cacheOwner`. */
  const cache = new Map<
    string | undefined,
    { readonly credential: AccountCredential; readonly expiry: Deadline }
  >()
  const expiries = new WeakMap<AccountCredential, Deadline>()
  const inFlight = new Map<string | undefined, Promise<SessionTokenResult>>()
  let cacheOwner: string | undefined
  /** Bumped on every owner change, so an older owner's answer never lands. */
  let ownerGeneration = 0
  let rateLimit: { until: Deadline; failure: SessionTokenFailure } | undefined

  function adoptOwner(userId: string | undefined): void {
    if (cacheOwner === userId) return
    cacheOwner = userId
    ownerGeneration += 1
    cache.clear()
    inFlight.clear()
    rateLimit = undefined
  }

  async function request(
    session: WebSession,
    workspaceId: string | undefined,
  ): Promise<SessionTokenResult> {
    const { signal, release } = timedSignal(undefined, timeoutMs)
    try {
      const response = await fetchImpl(tokenUrl, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Comfy-Client': COMFY_CLIENT,
          'X-CSRF-Token': session.csrfToken,
          ...(workspaceId === undefined
            ? {}
            : { 'X-Comfy-Workspace-ID': workspaceId }),
        },
        body: JSON.stringify(
          workspaceId === undefined ? {} : { workspace_id: workspaceId },
        ),
        signal,
      })
      const headersAt = now()
      const headersAtMonotonic = performance.now()
      const skewMs = clockSkewMs(response, headersAt)
      const body = await readJson(response)
      if (signal?.aborted) return failure('SESSION_UNAVAILABLE')
      return response.ok
        ? credentialFrom(session, response.status, body, (serverExpiry) =>
            deadlineAfter(
              serverExpiry + skewMs - headersAt,
              headersAt,
              headersAtMonotonic,
            ),
          )
        : classifyFailure(response, body, now() - skewMs)
    } catch {
      return failure('SESSION_UNAVAILABLE')
    } finally {
      release()
    }
  }

  function credentialFrom(
    session: WebSession,
    status: number,
    body: unknown,
    expiryOf: (serverExpiry: number) => Deadline,
  ): SessionTokenResult {
    const parsed = zExchangeTokenResponse.safeParse(body)
    const expiry = expiryOf(
      parsed.success ? Date.parse(parsed.data.expires_at) : Number.NaN,
    )
    if (
      !parsed.success ||
      parsed.data.token === '' ||
      !(remainingMs(expiry, now()) > 0)
    ) {
      return failure('SESSION_UNAVAILABLE', status)
    }
    const credential: AccountCredential = {
      token: parsed.data.token,
      expiresAt: expiry.wall,
      uid: session.user.id,
      workspace: parsed.data.workspace,
      role: parsed.data.role,
      permissions: parsed.data.permissions,
    }
    expiries.set(credential, expiry)
    return { status: 'ok', credential }
  }

  function commit(
    workspaceId: string | undefined,
    generation: number,
    result: SessionTokenResult,
  ): void {
    if (generation !== ownerGeneration) return
    if (result.status === 'ok') {
      const expiry = expiries.get(result.credential)
      if (expiry)
        cache.set(workspaceId, { credential: result.credential, expiry })
      return
    }
    if (result.httpStatus === 401) cache.clear()
    if (result.retryAfterMs !== undefined) {
      rateLimit = {
        until: deadlineAfter(result.retryAfterMs, now()),
        failure: result,
      }
    }
  }

  async function mint(workspaceId?: string): Promise<SessionTokenResult> {
    const session = getSession()
    adoptOwner(session?.user.id)
    if (session === undefined) return failure('NO_SESSION')
    const userId = session.user.id

    const cached = cache.get(workspaceId)
    if (
      cached &&
      !clocksDivergedSince(cached.expiry, now()) &&
      remainingMs(cached.expiry, now()) > refreshBufferMs
    ) {
      return { status: 'ok', credential: cached.credential }
    }
    if (rateLimit && remainingMs(rateLimit.until, now()) > 0) {
      return rateLimit.failure
    }

    const joined = inFlight.get(workspaceId)
    if (joined) return joined
    const generation = ownerGeneration
    const running = request(session, workspaceId).then((result) => {
      if (inFlight.get(workspaceId) === running) inFlight.delete(workspaceId)
      const current = getSession()
      if (current === undefined) return failure('NO_SESSION')
      if (current.user.id !== userId) return failure('IDENTITY_CHANGED')
      commit(workspaceId, generation, result)
      return result
    })
    inFlight.set(workspaceId, running)
    return running
  }

  function remint(workspaceId?: string): Promise<SessionTokenResult> {
    if (!inFlight.has(workspaceId)) cache.delete(workspaceId)
    return mint(workspaceId)
  }

  return {
    mint,
    remint,
    async getWorkspaceToken(workspaceId) {
      const result = await mint(workspaceId)
      if (result.status === 'ok') return result.credential.token
      throw new SessionTokenError(result)
    },
  }
}
