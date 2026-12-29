// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import type { MockedFunction } from 'vitest'

import { makeClient } from '#/core/__fixtures__/sessionClientFixture'
import {
  manualIdentity,
  mintBody,
  testUser,
} from '#/core/__fixtures__/sessionFakes'
import type {
  SessionClient,
  SessionRequestOptions,
  SessionSnapshot,
} from '#/core/session'
import type { AccountCredential, SessionResult } from '#/core/sessionContracts'

import type { BillingHttpResponse, BillingResult } from './billingContracts'
import type { BillingScope, BillingScopeSource } from './billingScope'
import { createCredentialedBillingTransport } from './credentialedTransport'
import { codeForHttpStatus } from './httpStatus'
import { createSessionBillingTransport } from './transport'

const BASE = 'https://cloud.test/api'

function unwrapAnswer(
  result: BillingResult<BillingHttpResponse>,
): BillingHttpResponse {
  if (result.status !== 'ok') {
    throw new Error(`expected an HTTP answer, got ${result.code}`)
  }
  return result.value
}

const PERSONAL_CREDENTIAL = {
  token: 'workspace-jwt',
  expiresAt: Date.now() + 60 * 60 * 1000,
  uid: 'uid-1',
  workspace: { id: 'ws-1', name: 'Personal', type: 'personal' },
  role: 'owner',
  permissions: ['workspace:read'],
} satisfies AccountCredential

function credential(
  overrides: Partial<AccountCredential> = {},
): AccountCredential {
  return { ...PERSONAL_CREDENTIAL, ...overrides }
}

const SIGNED_OUT: SessionSnapshot = {
  phase: 'signed-out',
  user: null,
  session: undefined,
}

function authenticated(session: AccountCredential): SessionSnapshot {
  return {
    phase: 'authenticated',
    user: { uid: session.uid, getIdToken: async () => 'id-token' },
    session,
  }
}

/**
 * The three members the transport is allowed to reach for. Reaching past
 * them is a bug, and this fake keeps it one: the single widening assertion
 * below leaves every other member undefined at runtime rather than
 * quietly answering it.
 */
type SessionFake = Pick<SessionClient, 'ensureFresh' | 'remint' | 'getSnapshot'>

function delayedSessionResult(
  result: SessionResult | undefined,
  delayMs: number,
  requestOptions?: SessionRequestOptions,
): Promise<SessionResult | undefined> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timeout)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    const timeout = setTimeout(() => {
      requestOptions?.signal?.removeEventListener('abort', abort)
      resolve(result)
    }, delayMs)
    if (requestOptions?.signal?.aborted === true) abort()
    else
      requestOptions?.signal?.addEventListener('abort', abort, { once: true })
  })
}

function fakeSession(options: {
  ensureFresh?: SessionResult | undefined
  ensureFreshDelayMs?: number
  remint?: SessionResult | undefined
  remintDelayMs?: number
  snapshot?: SessionSnapshot
}) {
  const ensureFresh = vi.fn(async (_requestedUser, requestOptions) => {
    if (options.ensureFreshDelayMs !== undefined) {
      return delayedSessionResult(
        options.ensureFresh,
        options.ensureFreshDelayMs,
        requestOptions,
      )
    }
    return options.ensureFresh
  })
  const remint = vi.fn(async (_requestedUser, requestOptions) => {
    if (options.remintDelayMs !== undefined) {
      return delayedSessionResult(
        options.remint,
        options.remintDelayMs,
        requestOptions,
      )
    }
    return options.remint
  })
  const getSnapshot = vi.fn(
    () =>
      options.snapshot ??
      (options.ensureFresh?.status === 'ok'
        ? authenticated(options.ensureFresh.session)
        : SIGNED_OUT),
  )
  const fake: SessionFake = { ensureFresh, remint, getSnapshot }
  return { session: fake as SessionClient, ensureFresh, remint, getSnapshot }
}

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

/**
 * Headers arrive, the body never does. The stream fails on the signal the
 * transport passed to `fetch`, the way a real response body fails when its
 * request is aborted, so the body read is only bounded if the transport
 * still holds the timeout and the caller's cancellation over that phase.
 */
function stallingFetch(): MockedFunction<typeof fetch> {
  return vi.fn<typeof fetch>(
    async (_input, init) =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull: () =>
            new Promise<void>((_resolve, reject) => {
              init?.signal?.addEventListener(
                'abort',
                () => reject(new DOMException('Aborted', 'AbortError')),
                { once: true },
              )
            }),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  )
}

function makeTransport(
  options: {
    ensureFresh?: SessionResult | undefined
    ensureFreshDelayMs?: number
    remint?: SessionResult | undefined
    remintDelayMs?: number
    snapshot?: SessionSnapshot
    responses?: Response[]
    fetchImpl?: MockedFunction<typeof fetch>
    workspaceId?: () => string | undefined
  } = {},
) {
  const session = fakeSession({
    // `ensureFresh: undefined` is the signed-out case, not an omitted option.
    ensureFresh:
      'ensureFresh' in options
        ? options.ensureFresh
        : { status: 'ok', session: credential() },
    ...(options.ensureFreshDelayMs === undefined
      ? {}
      : { ensureFreshDelayMs: options.ensureFreshDelayMs }),
    ...(options.remint === undefined ? {} : { remint: options.remint }),
    ...(options.remintDelayMs === undefined
      ? {}
      : { remintDelayMs: options.remintDelayMs }),
    ...(options.snapshot === undefined ? {} : { snapshot: options.snapshot }),
  })
  const queue = [...(options.responses ?? [jsonResponse(200, { ok: true })])]
  const fetchImpl =
    options.fetchImpl ??
    vi.fn<typeof fetch>(async () => queue.shift() ?? jsonResponse(200, {}))
  const transport = createSessionBillingTransport({
    session: session.session,
    resolveUrl: (route) => `${BASE}${route}`,
    fetchImpl,
    ...(options.workspaceId === undefined
      ? {}
      : { workspaceId: options.workspaceId }),
  })
  return { transport, fetchImpl, ...session }
}

/** The headers of one recorded call, read through the platform object. */
function sentHeaders(
  fetchImpl: MockedFunction<typeof fetch>,
  call = 0,
): Headers {
  return new Headers(fetchImpl.mock.calls[call]?.[1]?.headers)
}

describe('createSessionBillingTransport', () => {
  it('signs the request with the minted session and resolves the route', async () => {
    const { transport, fetchImpl } = makeTransport()

    const result = await transport({ method: 'GET', route: '/billing/status' })

    expect(result).toMatchObject({ status: 'ok' })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(`${BASE}/billing/status`)
    expect(sentHeaders(fetchImpl).get('Authorization')).toBe(
      'Bearer workspace-jwt',
    )
    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBeUndefined()
  })

  it('mints for the host-selected workspace', async () => {
    const { transport, ensureFresh } = makeTransport({
      workspaceId: () => 'ws-7',
    })

    await transport({ method: 'GET', route: '/billing/status' })

    expect(ensureFresh).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ workspaceId: 'ws-7' }),
    )
  })

  it('keeps a still-valid session when a read cannot refresh it', async () => {
    const identity = manualIdentity()
    const { client } = makeClient(
      {
        fetchImpl: vi
          .fn<typeof fetch>()
          .mockResolvedValueOnce(
            jsonResponse(
              200,
              mintBody({
                expires_at: new Date(Date.now() + 60_000).toISOString(),
              }),
            ),
          )
          .mockImplementation(async () => jsonResponse(503, {})),
      },
      identity.port,
    )
    identity.fire(testUser())
    await vi.waitFor(() => expect(client.getToken()).toBe('workspace-jwt'))
    const billingFetch = vi.fn<typeof fetch>()
    const transport = createSessionBillingTransport({
      session: client,
      resolveUrl: (route) => `${BASE}${route}`,
      fetchImpl: billingFetch,
    })

    const result = await transport({ method: 'GET', route: '/billing/status' })

    expect(result).toMatchObject({ status: 'error', httpStatus: 503 })
    expect(billingFetch).not.toHaveBeenCalled()
    expect(client.getToken()).toBe('workspace-jwt')
  })

  it('reports NOT_AUTHENTICATED without sending a request', async () => {
    const { transport, fetchImpl } = makeTransport({ ensureFresh: undefined })

    const result = await transport({ method: 'GET', route: '/billing/status' })

    expect(result).toEqual({ status: 'error', code: 'NOT_AUTHENTICATED' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.for([
    ['ACCESS_DENIED', 'ACCESS_DENIED'],
    ['SSO_REQUIRED', 'ACCESS_DENIED'],
    ['WORKSPACE_NOT_FOUND', 'NOT_FOUND'],
    ['NOT_AUTHENTICATED', 'NOT_AUTHENTICATED'],
    ['INVALID_FIREBASE_TOKEN', 'NOT_AUTHENTICATED'],
    ['TOKEN_EXCHANGE_FAILED', 'REQUEST_FAILED'],
  ] as const)(
    'maps session failure %s to %s and keeps the status',
    async ([sessionCode, billingCode]) => {
      const { transport } = makeTransport({
        ensureFresh: { status: 'error', code: sessionCode, httpStatus: 403 },
      })

      const result = await transport({
        method: 'GET',
        route: '/billing/status',
      })

      expect(result).toEqual({
        status: 'error',
        code: billingCode,
        httpStatus: 403,
      })
    },
  )

  it('shares one timeout budget across minting, re-minting, and retry', async () => {
    const fetchImpl = stallingFetch()
    fetchImpl.mockResolvedValueOnce(jsonResponse(401, {}))
    const { transport } = makeTransport({
      ensureFreshDelayMs: 300,
      remint: { status: 'ok', session: credential({ token: 'fresh-jwt' }) },
      remintDelayMs: 300,
      fetchImpl,
      snapshot: authenticated(credential()),
    })

    const pending = transport({
      method: 'GET',
      route: '/billing/status',
      timeoutMs: 1_000,
    })
    await vi.advanceTimersByTimeAsync(1_000)

    await expect(pending).resolves.toEqual({
      status: 'error',
      code: 'REQUEST_FAILED',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('returns a coded failure when the request budget aborts session minting', async () => {
    const { transport, fetchImpl } = makeTransport({
      ensureFreshDelayMs: 2_000,
    })

    const pending = transport({
      method: 'GET',
      route: '/billing/status',
      timeoutMs: 1_000,
    })
    await vi.advanceTimersByTimeAsync(1_000)

    await expect(pending).resolves.toEqual({
      status: 'error',
      code: 'REQUEST_FAILED',
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('returns a coded failure when the request budget aborts session re-minting', async () => {
    const { transport, fetchImpl } = makeTransport({
      remint: { status: 'ok', session: credential({ token: 'fresh-jwt' }) },
      remintDelayMs: 2_000,
      responses: [jsonResponse(401, {})],
    })

    const pending = transport({
      method: 'GET',
      route: '/billing/status',
      timeoutMs: 1_000,
    })
    await vi.advanceTimersByTimeAsync(1_000)

    await expect(pending).resolves.toEqual({
      status: 'error',
      code: 'REQUEST_FAILED',
    })
    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it('re-mints once and retries once when a read is answered 401', async () => {
    const { transport, fetchImpl, remint } = makeTransport({
      remint: { status: 'ok', session: credential({ token: 'fresh-jwt' }) },
      responses: [jsonResponse(401, {}), jsonResponse(200, { balance: 1 })],
    })

    const result = await transport({ method: 'GET', route: '/billing/balance' })

    expect(remint).toHaveBeenCalledTimes(1)
    expect(sentHeaders(fetchImpl, 1).get('Authorization')).toBe(
      'Bearer fresh-jwt',
    )
    expect(result).toMatchObject({
      status: 'ok',
      value: { httpStatus: 200, body: { balance: 1 } },
    })
  })

  it.for([
    credential({ uid: 'uid-2', token: 'other-user-jwt' }),
    credential({
      token: 'other-workspace-jwt',
      workspace: { id: 'ws-2', name: 'Team', type: 'team' },
    }),
  ])(
    'does not retry under a re-minted session outside the original scope',
    async (remintedSession) => {
      const { transport, fetchImpl } = makeTransport({
        remint: { status: 'ok', session: remintedSession },
        responses: [jsonResponse(401, {})],
      })

      const result = await transport({
        method: 'GET',
        route: '/billing/status',
      })

      expect(result).toEqual({ status: 'error', code: 'SUPERSEDED' })
      expect(fetchImpl).toHaveBeenCalledOnce()
    },
  )

  it.for(['POST', 'PUT'] as const)(
    'never replays a %s the backend cannot deduplicate',
    async (method) => {
      const { transport, fetchImpl, remint } = makeTransport({
        remint: { status: 'ok', session: credential({ token: 'fresh-jwt' }) },
        responses: [jsonResponse(401, {})],
      })

      const result = await transport({ method, route: '/billing/topup' })

      expect(remint).not.toHaveBeenCalled()
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(result).toMatchObject({
        status: 'ok',
        value: { httpStatus: 401, authenticationRetrySkipped: true },
      })
    },
  )

  it('replays a PUT that carries an idempotency key', async () => {
    const { transport, fetchImpl } = makeTransport({
      remint: { status: 'ok', session: credential({ token: 'fresh-jwt' }) },
      responses: [jsonResponse(401, {}), jsonResponse(200, { enabled: true })],
    })

    const result = await transport({
      method: 'PUT',
      route: '/billing/auto-reload',
      body: { enabled: true },
      idempotencyKey: 'key-1',
    })

    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(fetchImpl.mock.calls[1]?.[1]?.method).toBe('PUT')
    expect(fetchImpl.mock.calls[1]?.[1]?.body).toBe('{"enabled":true}')
    expect(result).toMatchObject({ status: 'ok', value: { httpStatus: 200 } })
  })

  it('replays a write that carries an idempotency key', async () => {
    const { transport, fetchImpl } = makeTransport({
      remint: { status: 'ok', session: credential({ token: 'fresh-jwt' }) },
      responses: [jsonResponse(401, {}), jsonResponse(200, { topup_id: 't1' })],
    })

    const result = await transport({
      method: 'POST',
      route: '/billing/topup',
      body: { amount_cents: 500 },
      idempotencyKey: 'key-1',
    })

    expect(sentHeaders(fetchImpl, 1).get('Idempotency-Key')).toBe('key-1')
    expect(result).toMatchObject({ status: 'ok', value: { httpStatus: 200 } })
  })

  it('surfaces a persistent 401 instead of retrying again', async () => {
    const { transport, fetchImpl, remint } = makeTransport({
      remint: { status: 'ok', session: credential({ token: 'fresh-jwt' }) },
      responses: [jsonResponse(401, {}), jsonResponse(401, {})],
    })

    const result = await transport({ method: 'GET', route: '/billing/status' })

    expect(remint).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(result).toMatchObject({ status: 'ok', value: { httpStatus: 401 } })
  })

  it('reports a network failure while replaying after re-minting', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(401, {}))
      .mockRejectedValueOnce(new TypeError('network down'))
    const { transport, remint } = makeTransport({
      remint: { status: 'ok', session: credential({ token: 'fresh-jwt' }) },
      fetchImpl,
    })

    const result = await transport({ method: 'GET', route: '/billing/status' })

    expect(result).toEqual({ status: 'error', code: 'REQUEST_FAILED' })
    expect(remint).toHaveBeenCalledOnce()
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('refuses to attribute a response to a workspace the host has left', async () => {
    const { transport } = makeTransport({
      snapshot: authenticated(
        credential({
          workspace: { id: 'ws-2', name: 'Team', type: 'team' },
        }),
      ),
    })

    const result = await transport({ method: 'GET', route: '/billing/status' })

    expect(result).toEqual({ status: 'error', code: 'SUPERSEDED' })
  })

  it('refuses to attribute a response to a session that signed out', async () => {
    const { transport } = makeTransport({ snapshot: SIGNED_OUT })

    const result = await transport({ method: 'GET', route: '/billing/status' })

    expect(result).toEqual({ status: 'error', code: 'SUPERSEDED' })
  })

  it('treats a request that produced no response as the transient failure', async () => {
    const { transport } = makeTransport({
      fetchImpl: vi.fn<typeof fetch>(async () => {
        throw new TypeError('network down')
      }),
    })

    const result = await transport({ method: 'GET', route: '/billing/status' })

    expect(result).toEqual({ status: 'error', code: 'REQUEST_FAILED' })
  })

  it('exposes response headers so the capability revision can be read', async () => {
    const { transport } = makeTransport({
      responses: [jsonResponse(200, {}, { 'X-Capability-Revision': '42' })],
    })

    const result = await transport({ method: 'GET', route: '/billing/status' })

    expect(
      result.status === 'ok' && result.value.header('X-Capability-Revision'),
    ).toBe('42')
  })

  it('reads an empty or non-JSON body as no body at all', async () => {
    const { transport } = makeTransport({
      responses: [
        new Response('', { status: 204 }),
        new Response('<html>gateway error</html>', {
          status: 502,
          headers: { 'Content-Type': 'text/html' },
        }),
      ],
    })

    const empty = await transport({ method: 'GET', route: '/billing/status' })
    const html = await transport({ method: 'GET', route: '/billing/status' })

    expect(empty).toMatchObject({
      status: 'ok',
      value: { httpStatus: 204, body: undefined },
    })
    expect(html).toMatchObject({
      status: 'ok',
      value: { httpStatus: 502, body: undefined },
    })
  })

  it('re-mints from a 401 whose response body cannot be read', async () => {
    const unreadable = new Response(
      new ReadableStream({
        pull() {
          throw new TypeError('stream failed')
        },
      }),
      { status: 401, headers: { 'Retry-After': '5' } },
    )
    const { transport, remint } = makeTransport({ responses: [unreadable] })

    const result = await transport({ method: 'GET', route: '/billing/status' })

    expect(result).toMatchObject({
      status: 'ok',
      value: { httpStatus: 401, body: undefined },
    })
    expect(remint).toHaveBeenCalledOnce()
    expect(result.status === 'ok' && result.value.header('Retry-After')).toBe(
      '5',
    )
  })

  it('cancels a request whose caller signal was already aborted', async () => {
    const { transport } = makeTransport({
      fetchImpl: vi.fn<typeof fetch>(async (_input, init) => {
        if (init?.signal?.aborted === true) {
          throw new DOMException('Aborted', 'AbortError')
        }
        return jsonResponse(200, {})
      }),
    })

    const result = await transport({
      method: 'GET',
      route: '/billing/status',
      signal: AbortSignal.abort(),
    })

    expect(result).toEqual({ status: 'error', code: 'REQUEST_FAILED' })
  })

  it('times out a body that never arrives', async () => {
    const { transport } = makeTransport({ fetchImpl: stallingFetch() })

    const pending = transport({
      method: 'GET',
      route: '/billing/status',
      timeoutMs: 1_000,
    })
    await vi.advanceTimersByTimeAsync(1_000)

    await expect(pending).resolves.toEqual({
      status: 'error',
      code: 'REQUEST_FAILED',
    })
  })

  it('cancels a body that never arrives when the caller aborts', async () => {
    const { transport } = makeTransport({ fetchImpl: stallingFetch() })
    const caller = new AbortController()

    const pending = transport({
      method: 'GET',
      route: '/billing/status',
      signal: caller.signal,
    })
    await vi.advanceTimersByTimeAsync(0)
    caller.abort()

    await expect(pending).resolves.toEqual({
      status: 'error',
      code: 'REQUEST_FAILED',
    })
  })
})

describe('createCredentialedBillingTransport', () => {
  const SCOPE: BillingScope = {
    userId: 'uid-1',
    workspaceId: 'ws-1',
    role: 'owner',
  }

  function fakeScopeSource(initial: BillingScope | undefined) {
    let scope = initial
    const source: BillingScopeSource = {
      getScope: () => scope,
      subscribe: () => () => {},
    }
    return {
      source,
      moveTo(next: BillingScope | undefined) {
        scope = next
      },
    }
  }

  function makeTransport(
    options: {
      initialScope?: BillingScope | undefined
      credentials?: RequestCredentials
      responses?: Response[]
      fetchImpl?: MockedFunction<typeof fetch>
    } = {},
  ) {
    const scope = fakeScopeSource(
      'initialScope' in options ? options.initialScope : SCOPE,
    )
    const queue = [...(options.responses ?? [jsonResponse(200, { ok: true })])]
    const fetchImpl =
      options.fetchImpl ??
      vi.fn<typeof fetch>(async () => queue.shift() ?? jsonResponse(200, {}))
    const transport = createCredentialedBillingTransport({
      resolveUrl: (route) => `${BASE}${route}`,
      scopeSource: scope.source,
      fetchImpl,
      ...(options.credentials === undefined
        ? {}
        : { credentials: options.credentials }),
    })
    return { transport, fetchImpl, moveTo: scope.moveTo }
  }

  it.for([
    [undefined, 'include'],
    ['same-origin', 'same-origin'],
    ['omit', 'omit'],
  ] as const)(
    'sends the host credentials %s as %s and never an Authorization header',
    async ([credentials, expected]) => {
      const { transport, fetchImpl } = makeTransport(
        credentials === undefined ? {} : { credentials },
      )

      await transport({ method: 'GET', route: '/billing/status' })

      expect(fetchImpl.mock.calls[0]?.[0]).toBe(`${BASE}/billing/status`)
      expect(fetchImpl.mock.calls[0]?.[1]?.credentials).toBe(expected)
      expect(sentHeaders(fetchImpl).get('Authorization')).toBeNull()
    },
  )

  it.for(['POST', 'PUT'] as const)(
    'forwards a %s body and the key the backend deduplicates it by',
    async (method) => {
      const { transport, fetchImpl } = makeTransport()

      await transport({
        method,
        route: '/billing/topup',
        body: { amount_cents: 500 },
        idempotencyKey: 'key-1',
      })

      expect(fetchImpl.mock.calls[0]?.[1]?.method).toBe(method)
      expect(fetchImpl.mock.calls[0]?.[1]?.body).toBe('{"amount_cents":500}')
      expect(sentHeaders(fetchImpl).get('Idempotency-Key')).toBe('key-1')
    },
  )

  it('reports NOT_AUTHENTICATED without sending a request when no scope is established', async () => {
    const { transport, fetchImpl } = makeTransport({ initialScope: undefined })

    const result = await transport({ method: 'GET', route: '/billing/status' })

    expect(result).toEqual({ status: 'error', code: 'NOT_AUTHENTICATED' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.for([
    { moved: 'to another workspace', next: { ...SCOPE, workspaceId: 'ws-2' } },
    { moved: 'to no scope', next: undefined },
  ])(
    'refuses to attribute a response to a scope the host has left, $moved',
    async ({ next }: { next: BillingScope | undefined }) => {
      const scope = fakeScopeSource(SCOPE)
      const transport = createCredentialedBillingTransport({
        resolveUrl: (route) => `${BASE}${route}`,
        scopeSource: scope.source,
        fetchImpl: vi.fn<typeof fetch>(async () => {
          scope.moveTo(next)
          return jsonResponse(200, { ok: true })
        }),
      })

      const result = await transport({
        method: 'GET',
        route: '/billing/status',
      })

      expect(result).toEqual({ status: 'error', code: 'SUPERSEDED' })
    },
  )

  it('marks a 401 as an ended session, having nothing to re-mint', async () => {
    const { transport, fetchImpl } = makeTransport({
      responses: [jsonResponse(401, { message: 'expired' })],
    })

    const result = await transport({ method: 'GET', route: '/billing/status' })

    expect(result).toEqual({
      status: 'ok',
      value: {
        httpStatus: 401,
        body: { message: 'expired' },
        authenticationNotRenewable: true,
        header: expect.any(Function),
      },
    })
    expect(codeForHttpStatus(unwrapAnswer(result))).toBe('NOT_AUTHENTICATED')
    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it('leaves a 403 as the refusal it is', async () => {
    const { transport } = makeTransport({
      responses: [jsonResponse(403, { message: 'no' })],
    })

    const result = await transport({ method: 'GET', route: '/billing/status' })

    const answer = unwrapAnswer(result)
    expect(answer.authenticationNotRenewable).toBeUndefined()
    expect(codeForHttpStatus(answer)).toBe('ACCESS_DENIED')
  })

  it('times out a body that never arrives', async () => {
    const { transport } = makeTransport({ fetchImpl: stallingFetch() })

    const pending = transport({
      method: 'GET',
      route: '/billing/status',
      timeoutMs: 1_000,
    })
    await vi.advanceTimersByTimeAsync(1_000)

    await expect(pending).resolves.toEqual({
      status: 'error',
      code: 'REQUEST_FAILED',
    })
  })

  it('cancels a body that never arrives when the caller aborts', async () => {
    const { transport } = makeTransport({ fetchImpl: stallingFetch() })
    const caller = new AbortController()

    const pending = transport({
      method: 'GET',
      route: '/billing/status',
      signal: caller.signal,
    })
    await vi.advanceTimersByTimeAsync(0)
    caller.abort()

    await expect(pending).resolves.toEqual({
      status: 'error',
      code: 'REQUEST_FAILED',
    })
  })
})

/**
 * The browser refuses `fetch` any receiver but its own global: calling it as
 * a method on an options object throws `Illegal invocation`, and every
 * billing request fails before it leaves the page. happy-dom does not
 * enforce that, so this fake does.
 */
function globalOnlyFetch(): typeof fetch {
  return function (
    this: unknown,
    _input: RequestInfo | URL,
    _init?: RequestInit,
  ) {
    if (this !== undefined && this !== globalThis) {
      throw new TypeError(
        "Failed to execute 'fetch' on 'Window': Illegal invocation",
      )
    }
    return Promise.resolve(jsonResponse(200, { ok: true }))
  }
}

describe('every billing transport', () => {
  it.for([
    {
      name: 'createSessionBillingTransport',
      create: (fetchImpl: typeof fetch) =>
        createSessionBillingTransport({
          session: fakeSession({
            ensureFresh: { status: 'ok', session: credential() },
          }).session,
          resolveUrl: (route) => `${BASE}${route}`,
          fetchImpl,
        }),
    },
    {
      name: 'createCredentialedBillingTransport',
      create: (fetchImpl: typeof fetch) =>
        createCredentialedBillingTransport({
          resolveUrl: (route) => `${BASE}${route}`,
          scopeSource: {
            getScope: () => ({
              userId: 'uid-1',
              workspaceId: 'ws-1',
              role: 'owner',
            }),
            subscribe: () => () => {},
          },
          fetchImpl,
        }),
    },
  ])(
    '$name calls fetch as a browser allows it to be called',
    async ({ create }) => {
      const result = await create(globalOnlyFetch())({
        method: 'GET',
        route: '/billing/status',
      })

      expect(unwrapAnswer(result).httpStatus).toBe(200)
    },
  )
})
