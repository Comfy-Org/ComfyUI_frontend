import { assert, describe, expect, it, vi } from 'vitest'

import { makeClient } from './__fixtures__/sessionClientFixture'
import {
  EXCHANGE_URL,
  jsonResponse,
  manualIdentity,
  memoryStorage,
  mintBody,
  okFetch,
  testUser,
} from './__fixtures__/sessionFakes'
import type {
  AccountCredential,
  AccountUser,
  CredentialStorage,
  SessionErrorCode,
} from './session'
import {
  SESSION_ERROR_CODES,
  createSessionClient,
  isCredentialFresh,
  isPermanentSessionError,
} from './session'

function seedCache(
  storage: CredentialStorage,
  overrides: Partial<AccountCredential> = {},
  target?: string,
): AccountCredential {
  const credential: AccountCredential = {
    token: 'cached-jwt',
    permissions: ['workspace:read'],
    expiresAt: Date.now() + 60 * 60 * 1000,
    uid: 'uid-1',
    workspace: { id: 'ws-1', name: 'Personal', type: 'personal' },
    role: 'owner',
    ...overrides,
  }
  storage.write(JSON.stringify({ ...credential, target }))
  return credential
}

function hangingFetch() {
  return vi.fn<typeof fetch>(
    (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        if (init?.signal?.aborted) {
          reject(new DOMException('Aborted', 'AbortError'))
          return
        }
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        )
      }),
  )
}

describe('ensureFresh', () => {
  it('mints, caches, and returns the session on the happy path', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, mintBody()),
    )
    const { client, storage } = makeClient({ fetchImpl })

    const result = await client.ensureFresh(testUser(), {})

    expect(result?.status).toBe('ok')
    if (result?.status !== 'ok') return
    expect(result.session.token).toBe('workspace-jwt')
    expect(result.session.workspace.type).toBe('personal')
    expect(result.session.uid).toBe('uid-1')
    expect(storage.raw(), 'a successful mint must cache').not.toBeNull()

    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe(EXCHANGE_URL)
    const headers = new Headers(init?.headers)
    expect(headers.get('Authorization')).toBe('Bearer id-token-1')
    expect(init?.body).toBe('{}')
    expect(init?.method).toBe('POST')
  })

  it('returns a fresh cached session without any network call', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const { client, storage } = makeClient({ fetchImpl })
    const cached = seedCache(storage)

    const result = await client.ensureFresh(testUser(), {})

    expect(result).toEqual({ status: 'ok', session: cached })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.for([
    ['expiring within the margin', 4 * 60 * 1000],
    ['already expired', -1000],
  ] as const)('re-mints a session %s', async ([, remaining]) => {
    const fetchImpl = okFetch()
    const { client, storage } = makeClient({ fetchImpl })
    seedCache(storage, { expiresAt: Date.now() + remaining })

    const result = await client.ensureFresh(testUser(), {})

    expect(fetchImpl).toHaveBeenCalledOnce()
    expect(result?.status === 'ok' && result.session.token).toBe(
      'workspace-jwt',
    )
  })

  it('never serves a cached session minted for a different user', async () => {
    const fetchImpl = okFetch()
    const { client, storage } = makeClient({ fetchImpl })
    seedCache(storage, { uid: 'someone-else' })

    const result = await client.ensureFresh(testUser(), {})

    expect(
      fetchImpl,
      'a cross-user token reuse is the INV-6 breach',
    ).toHaveBeenCalledOnce()
    expect(result?.status === 'ok' && result.session.uid).toBe('uid-1')
  })

  it('treats corrupt cache JSON as no cache', async () => {
    const fetchImpl = okFetch()
    const { client, storage } = makeClient({ fetchImpl })
    storage.write('{not json')

    await client.ensureFresh(testUser(), {})

    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it.for([
    ['a 401', 401, 'INVALID_FIREBASE_TOKEN', 401, {}],
    ['a 403', 403, 'ACCESS_DENIED', 403, {}],
    [
      'a 403 another refusal',
      403,
      'ACCESS_DENIED',
      403,
      { code: 'FORBIDDEN', message: 'x' },
    ],
    [
      'a 403 sso_required',
      403,
      'SSO_REQUIRED',
      403,
      { code: 'sso_required', message: 'x' },
    ],
    [
      'a 401 sso_required',
      401,
      'INVALID_FIREBASE_TOKEN',
      401,
      { code: 'sso_required', message: 'x' },
    ],
    ['a 404', 404, 'WORKSPACE_NOT_FOUND', 404, {}],
    ['a 5xx', 503, 'TOKEN_EXCHANGE_FAILED', 503, {}],
  ] as const)(
    'maps %s to the production error code and caches nothing',
    async ([, status, code, httpStatus, body]) => {
      const { client, storage } = makeClient({
        fetchImpl: vi.fn<typeof fetch>(async () => jsonResponse(status, body)),
      })

      const result = await client.ensureFresh(testUser(), {})

      expect(result).toEqual({ status: 'error', code, httpStatus })
      expect(storage.raw()).toBeNull()
    },
  )

  it('marks a refusal for an account scheduled for deletion', async () => {
    const { client } = makeClient({
      fetchImpl: vi.fn<typeof fetch>(async () =>
        jsonResponse(403, {
          code: 'FORBIDDEN',
          message: 'Account has been scheduled for deletion',
        }),
      ),
    })

    const result = await client.ensureFresh(testUser(), {})

    expect(result).toStrictEqual({
      status: 'error',
      code: 'ACCESS_DENIED',
      accountScheduledForDeletion: true,
      httpStatus: 403,
    })
  })

  it('carries the organization an sso_required refusal names', async () => {
    const { client } = makeClient({
      fetchImpl: vi.fn<typeof fetch>(async () =>
        jsonResponse(403, {
          code: 'sso_required',
          message: 'x',
          organization_id: 'org_acme',
        }),
      ),
    })

    const result = await client.ensureFresh(testUser(), {})

    expect(result).toStrictEqual({
      status: 'error',
      code: 'SSO_REQUIRED',
      organizationId: 'org_acme',
      httpStatus: 403,
    })
  })

  it.for([
    [
      'a network throw',
      async () => {
        throw new TypeError('failed to fetch')
      },
      undefined,
      undefined,
    ],
    [
      'a non-JSON body',
      async () => new Response('<html>', { status: 200 }),
      200,
      { reason: 'body_unreadable' },
    ],
    [
      'an unparseable expires_at',
      async () => jsonResponse(200, mintBody({ expires_at: 'soon' })),
      200,
      { reason: 'schema_mismatch', detail: 'expires_at' },
    ],
    [
      'a missing token',
      async () => jsonResponse(200, mintBody({ token: undefined })),
      200,
      { reason: 'schema_mismatch', detail: 'token' },
    ],
    [
      'an empty token',
      async () => jsonResponse(200, mintBody({ token: '' })),
      200,
      { reason: 'empty_token' },
    ],
    [
      'a token already expired on the local clock',
      async () =>
        jsonResponse(
          200,
          mintBody({
            expires_at: new Date(Date.now() - 3_600_000).toISOString(),
          }),
        ),
      200,
      { reason: 'expired_on_arrival' },
    ],
  ] as const)(
    'collapses %s into TOKEN_EXCHANGE_FAILED and caches nothing',
    async ([, respond, httpStatus, diagnosis]) => {
      const { client, storage } = makeClient({
        fetchImpl: vi.fn<typeof fetch>(respond),
      })

      const result = await client.ensureFresh(testUser(), {})

      expect(result?.status).toBe('error')
      if (result?.status !== 'error') return
      expect(result.code).toBe('TOKEN_EXCHANGE_FAILED')
      expect(result.httpStatus).toBe(httpStatus)
      expect(
        result.reason,
        'the 2xx failure reason is what tells a skewed clock from a contract drift',
      ).toBe(diagnosis?.reason)
      if (diagnosis && 'detail' in diagnosis) {
        expect(result.detail).toBe(diagnosis.detail)
      }
      expect(storage.raw()).toBeNull()
    },
  )

  it('reports how far past expiry a token arrived on the local clock', async () => {
    const now = Date.parse('2026-11-05T12:00:00.000Z')
    const { client } = makeClient({
      fetchImpl: vi.fn<typeof fetch>(async () =>
        jsonResponse(200, mintBody({ expires_at: '2026-11-05T10:30:00.000Z' })),
      ),
      now: () => now,
    })

    const result = await client.ensureFresh(testUser(), {})

    expect(result).toMatchObject({
      status: 'error',
      code: 'TOKEN_EXCHANGE_FAILED',
      httpStatus: 200,
      reason: 'expired_on_arrival',
      detail: 'expires_in_ms=-5400000',
    })
  })

  describe('a device clock that disagrees with the server', () => {
    const serverNow = Date.parse('2026-11-05T12:00:00.000Z')
    const serverExpiry = '2026-11-05T13:00:00.000Z'
    function mintedAt(date: number, expiresAt = serverExpiry) {
      return vi.fn<typeof fetch>(async () => {
        const response = jsonResponse(200, mintBody({ expires_at: expiresAt }))
        response.headers.set('Date', new Date(date).toUTCString())
        return response
      })
    }

    it('accepts a fresh token on a clock set hours ahead and keeps its lifetime', async () => {
      const localNow = serverNow + 5.5 * 3_600_000
      const { client } = makeClient({
        fetchImpl: mintedAt(serverNow),
        now: () => localNow,
      })

      const result = await client.ensureFresh(testUser(), {})

      expect(
        result,
        'the hour the server granted is an hour on the local clock',
      ).toMatchObject({
        status: 'ok',
        session: { expiresAt: localNow + 3_600_000 },
      })
    })

    it('ignores a gap within transit and Date-header resolution', async () => {
      const localNow = serverNow + 2_000
      const { client } = makeClient({
        fetchImpl: mintedAt(serverNow),
        now: () => localNow,
      })

      const result = await client.ensureFresh(testUser(), {})

      expect(result).toMatchObject({
        status: 'ok',
        session: { expiresAt: Date.parse(serverExpiry) },
      })
    })

    it('still rejects a token the server minted already expired, with the skew', async () => {
      const localNow = serverNow + 3_600_000
      const { client } = makeClient({
        fetchImpl: mintedAt(serverNow, '2026-11-05T11:00:00.000Z'),
        now: () => localNow,
      })

      const result = await client.ensureFresh(testUser(), {})

      expect(result).toMatchObject({
        status: 'error',
        code: 'TOKEN_EXCHANGE_FAILED',
        reason: 'expired_on_arrival',
        detail: 'expires_in_ms=-3600000,clock_skew_ms=3600000',
      })
    })

    it('ignores a Date header further off than a day', async () => {
      const localNow = serverNow
      const { client } = makeClient({
        fetchImpl: mintedAt(Date.parse('2000-01-01T00:00:00.000Z')),
        now: () => localNow,
      })

      const result = await client.ensureFresh(testUser(), {})

      expect(
        result,
        'a junk or replayed Date must not push the expiry years ahead',
      ).toMatchObject({
        status: 'ok',
        session: { expiresAt: Date.parse(serverExpiry) },
      })
    })

    it('rejects a token that expires while its body is still arriving', async () => {
      let localNow = serverNow + 3_600_000
      let bodyReadStarted!: () => void
      const bodyRead = new Promise<void>(
        (resolve) => (bodyReadStarted = resolve),
      )
      let finishBody!: () => void
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            bodyReadStarted()
            return new Promise<void>((resolve) => {
              finishBody = () => {
                controller.enqueue(
                  new TextEncoder().encode(
                    JSON.stringify(
                      mintBody({ expires_at: '2026-11-05T12:00:05.000Z' }),
                    ),
                  ),
                )
                controller.close()
                resolve()
              }
            })
          },
        },
        { highWaterMark: 0 },
      )
      const fetchImpl = vi.fn<typeof fetch>(
        async () =>
          new Response(body, {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              Date: new Date(serverNow).toUTCString(),
            },
          }),
      )
      const { client, storage } = makeClient({
        fetchImpl,
        now: () => localNow,
      })

      const pending = client.ensureFresh(testUser(), {})
      await bodyRead
      localNow += 10_000
      finishBody()
      const result = await pending

      expect(
        result,
        'expiry is judged on the clock after the body is read, with the skew sampled at headers',
      ).toMatchObject({
        status: 'error',
        code: 'TOKEN_EXCHANGE_FAILED',
        reason: 'expired_on_arrival',
        detail: 'expires_in_ms=-5000,clock_skew_ms=3600000',
      })
      expect(storage.raw()).toBeNull()
    })
  })

  it('shares one in-flight mint between concurrent callers', async () => {
    let release!: (response: Response) => void
    const fetchImpl = vi.fn<typeof fetch>(
      () => new Promise<Response>((resolve) => (release = resolve)),
    )
    const { client } = makeClient({ fetchImpl })
    const user = testUser()

    const first = client.ensureFresh(user, {})
    const second = client.ensureFresh(user, {})
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalled())
    release(jsonResponse(200, mintBody()))
    const [a, b] = await Promise.all([first, second])

    expect(fetchImpl).toHaveBeenCalledOnce()
    expect(a).toEqual(b)
  })

  it('aborts a hung request at the configured timeout', async () => {
    const { client } = makeClient({ fetchImpl: hangingFetch() })

    const result = await client.ensureFresh(testUser(), { timeoutMs: 1 })

    expect(result).toEqual({ status: 'error', code: 'TOKEN_EXCHANGE_FAILED' })
  })

  it('aborts a response whose headers arrive but whose body stalls forever', async () => {
    const stalledBody = new ReadableStream<Uint8Array>({
      start: () => undefined,
    })
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(stalledBody, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    )
    const { client, storage } = makeClient({ fetchImpl })

    const result = await client.ensureFresh(testUser(), { timeoutMs: 25 })

    expect(
      result,
      'clearing the timeout once headers arrive leaves the body read unbounded and the mint pending forever',
    ).toEqual({
      status: 'error',
      code: 'TOKEN_EXCHANGE_FAILED',
      httpStatus: 200,
      reason: 'body_aborted',
    })
    expect(storage.raw()).toBeNull()
  })

  it('also times out while Firebase is still resolving its ID token', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const { client } = makeClient({ fetchImpl })
    const slowUser: AccountUser = {
      uid: 'uid-1',
      getIdToken: () => new Promise<string>(() => {}),
    }

    const result = await client.ensureFresh(slowUser, { timeoutMs: 1 })

    expect(result).toEqual({ status: 'error', code: 'TOKEN_EXCHANGE_FAILED' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('forwards caller cancellation to the request', async () => {
    const controller = new AbortController()
    const { client } = makeClient({ fetchImpl: hangingFetch() })

    const pending = client.ensureFresh(testUser(), {
      signal: controller.signal,
    })
    controller.abort()

    await expect(pending).resolves.toEqual({
      status: 'error',
      code: 'TOKEN_EXCHANGE_FAILED',
    })
  })

  describe('when the browser drops the request before any response', () => {
    const dropped = () => Promise.reject(new TypeError('Failed to fetch'))

    it('retries once and returns the session', async () => {
      const fetchImpl = okFetch().mockImplementationOnce(dropped)
      const { client } = makeClient({ fetchImpl })

      const pending = client.ensureFresh(testUser(), {})
      await vi.advanceTimersByTimeAsync(1000)

      await expect(pending).resolves.toMatchObject({
        status: 'ok',
        session: { token: 'workspace-jwt' },
      })
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    })

    it('fails after a second drop', async () => {
      const fetchImpl = vi.fn<typeof fetch>(dropped)
      const { client } = makeClient({ fetchImpl })

      const pending = client.ensureFresh(testUser(), {})
      await vi.advanceTimersByTimeAsync(15_000)

      await expect(pending).resolves.toEqual({
        status: 'error',
        code: 'TOKEN_EXCHANGE_FAILED',
      })
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    })

    it('keeps the retry inside the original timeout', async () => {
      const fetchImpl = hangingFetch().mockImplementationOnce(dropped)
      const { client } = makeClient({ fetchImpl })
      const settled = vi.fn()

      void client.ensureFresh(testUser(), { timeoutMs: 5000 }).then(settled)
      await vi.advanceTimersByTimeAsync(5000)

      expect(settled).toHaveBeenCalledExactlyOnceWith({
        status: 'error',
        code: 'TOKEN_EXCHANGE_FAILED',
      })
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    })

    it('does not retry once the caller aborts', async () => {
      const controller = new AbortController()
      const fetchImpl = okFetch().mockImplementationOnce(dropped)
      const { client } = makeClient({ fetchImpl })

      const pending = client.ensureFresh(testUser(), {
        signal: controller.signal,
      })
      await vi.advanceTimersByTimeAsync(500)
      controller.abort()
      await vi.advanceTimersByTimeAsync(15_000)

      await expect(pending).resolves.toEqual({
        status: 'error',
        code: 'TOKEN_EXCHANGE_FAILED',
      })
      expect(fetchImpl).toHaveBeenCalledOnce()
    })

    it.for<
      [
        string,
        (
          client: ReturnType<typeof makeClient>['client'],
          identity: ReturnType<typeof manualIdentity>,
        ) => void,
      ]
    >([
      ['the user signs out', (_client, identity) => identity.fire(null)],
      [
        'another user signs in',
        (_client, identity) => identity.fire(testUser('uid-2')),
      ],
      ['the host invalidates the session', (client) => client.invalidate()],
    ])('does not retry once %s', async ([, supersede]) => {
      const fetchImpl = okFetch().mockImplementationOnce(dropped)
      const identity = manualIdentity()
      const { client } = makeClient(
        { fetchImpl, autoMint: false },
        identity.port,
      )
      identity.fire(testUser())

      const pending = client.ensureFresh()
      await vi.advanceTimersByTimeAsync(500)
      supersede(client, identity)
      await vi.advanceTimersByTimeAsync(15_000)

      await expect(pending).resolves.toBeUndefined()
      expect(fetchImpl).toHaveBeenCalledOnce()
    })

    it('sends only the newer request after a workspace switch', async () => {
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockImplementationOnce(dropped)
        .mockImplementation(async (_url, init) => {
          const { workspace_id } = JSON.parse(String(init?.body))
          return jsonResponse(
            200,
            mintBody({
              workspace: { id: workspace_id, name: 'Team', type: 'team' },
            }),
          )
        })
      const { client } = makeClient({ fetchImpl })

      const older = client.remint(testUser(), { workspaceId: 'ws-a' })
      await vi.advanceTimersByTimeAsync(500)
      await client.remint(testUser(), { workspaceId: 'ws-b' })
      await vi.advanceTimersByTimeAsync(15_000)

      await expect(older).resolves.toBeUndefined()
      expect(
        fetchImpl.mock.calls.map(([, init]) => JSON.parse(String(init?.body))),
      ).toEqual([{ workspace_id: 'ws-a' }, { workspace_id: 'ws-b' }])
    })

    it('still retries a popup sign-in whose identity arrives during the wait', async () => {
      const fetchImpl = okFetch().mockImplementationOnce(dropped)
      const identity = manualIdentity()
      const { client } = makeClient(
        { fetchImpl, autoMint: false },
        identity.port,
      )

      const pending = client.ensureFresh(testUser())
      await vi.advanceTimersByTimeAsync(500)
      identity.fire(testUser())
      await vi.advanceTimersByTimeAsync(500)

      await expect(pending).resolves.toMatchObject({ status: 'ok' })
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    })
  })

  it.for([401, 403, 500, 503])(
    'does not retry an HTTP %i answer',
    async (status) => {
      const fetchImpl = okFetch().mockImplementationOnce(async () =>
        jsonResponse(status, {}),
      )
      const { client } = makeClient({ fetchImpl })

      const pending = client.ensureFresh(testUser(), {})
      await vi.advanceTimersByTimeAsync(15_000)

      await expect(pending).resolves.toMatchObject({
        status: 'error',
        httpStatus: status,
      })
      expect(fetchImpl).toHaveBeenCalledOnce()
    },
  )

  it('does not retry a request that outran the timeout', async () => {
    const fetchImpl = hangingFetch()
    const { client } = makeClient({ fetchImpl })

    const pending = client.ensureFresh(testUser(), { timeoutMs: 5000 })
    await vi.advanceTimersByTimeAsync(15_000)

    await expect(pending).resolves.toEqual({
      status: 'error',
      code: 'TOKEN_EXCHANGE_FAILED',
    })
    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it('never shares an in-flight mint across different users', async () => {
    let releaseFirst!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (releaseFirst = resolve)),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(200, mintBody({ token: 'user-2-jwt' })),
      )
    const { client } = makeClient({ fetchImpl })

    const first = client.ensureFresh(testUser(), {})
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())
    const second = client.ensureFresh(testUser('uid-2', 'id-token-2'), {})
    releaseFirst(jsonResponse(200, mintBody()))
    const [, b] = await Promise.all([first, second])

    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(
      b?.status === 'ok' && b.session.uid,
      'a second user must get their own mint, never the first user’s token',
    ).toBe('uid-2')
  })

  it('threads workspace_id into the mint body when a workspace is requested', async () => {
    const fetchImpl = okFetch()
    const { client } = makeClient({ fetchImpl })

    await client.ensureFresh(testUser(), { workspaceId: 'ws-9' })

    const [, init] = fetchImpl.mock.calls[0]
    expect(
      init?.body,
      'the workspace mint body must match requestToken: workspace_id or empty',
    ).toBe(JSON.stringify({ workspace_id: 'ws-9' }))
  })

  it('never serves a cached personal credential for an explicit workspace request', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(
        200,
        mintBody({ workspace: { id: 'ws-9', name: 'Team', type: 'team' } }),
      ),
    )
    const { client, storage } = makeClient({ fetchImpl })
    seedCache(storage)

    const result = await client.ensureFresh(testUser(), {
      workspaceId: 'ws-9',
    })

    expect(
      fetchImpl,
      'a personal credential authorizes the wrong workspace',
    ).toHaveBeenCalledOnce()
    expect(result?.status === 'ok' && result.session.workspace.id).toBe('ws-9')
  })

  it('serves a fresh cached credential for its own workspace without a network call', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const { client, storage } = makeClient({ fetchImpl })
    seedCache(
      storage,
      { workspace: { id: 'ws-9', name: 'Team', type: 'team' } },
      'ws-9',
    )

    const result = await client.ensureFresh(testUser(), {
      workspaceId: 'ws-9',
    })

    expect(fetchImpl).not.toHaveBeenCalled()
    expect(result?.status === 'ok' && result.session.workspace.id).toBe('ws-9')
  })

  it('rejects an explicit empty workspaceId instead of minting personal', async () => {
    const fetchImpl = okFetch()
    const { client } = makeClient({ fetchImpl })

    const result = await client.ensureFresh(testUser(), { workspaceId: '' })

    expect(result).toMatchObject({
      status: 'error',
      code: 'WORKSPACE_NOT_FOUND',
    })
    expect(
      fetchImpl,
      'an empty target must never reach the exchange as a personal mint',
    ).not.toHaveBeenCalled()
  })

  it('never lets a target-less read adopt a team-scoped credential, stored or in memory', async () => {
    // Mirror the exchange: an explicit target echoes that workspace, a
    // target-less mint resolves personal.
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        workspace_id?: string
      }
      return body.workspace_id === 'ws-9'
        ? jsonResponse(
            200,
            mintBody({
              token: 'team-jwt',
              workspace: { id: 'ws-9', name: 'Team', type: 'team' },
            }),
          )
        : jsonResponse(200, mintBody({ token: 'personal-jwt' }))
    })
    const { client, storage } = makeClient({ fetchImpl })
    seedCache(
      storage,
      { workspace: { id: 'ws-9', name: 'Team', type: 'team' } },
      'ws-9',
    )

    const stored = await client.ensureFresh(testUser())
    expect(
      fetchImpl,
      'a stored team credential must not answer a personal read; the next scheduled refresh would re-mint it as personal',
    ).toHaveBeenCalledOnce()
    expect(stored?.status === 'ok' && stored.session.token).toBe('personal-jwt')

    storage.clear()
    const team = await client.remint(testUser(), { workspaceId: 'ws-9' })
    expect(team?.status).toBe('ok')
    await client.ensureFresh(testUser())
    expect(
      fetchImpl,
      'the in-memory tier follows the same rule',
    ).toHaveBeenCalledTimes(3)
  })

  it('fails closed when the exchange returns a different workspace than requested', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(
        200,
        mintBody({
          workspace: { id: 'ws-other', name: 'Other', type: 'team' },
        }),
      ),
    )
    const { client, storage } = makeClient({ fetchImpl })

    const result = await client.remint(testUser(), { workspaceId: 'ws-9' })

    expect(result).toMatchObject({ status: 'error', code: 'ACCESS_DENIED' })
    expect(client.getToken()).toBeUndefined()
    expect(
      storage.raw(),
      'a wrong-scope success must not become durable',
    ).toBeNull()
  })

  it('never shares an in-flight mint across different workspace targets', async () => {
    let releaseFirst!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (releaseFirst = resolve)),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          200,
          mintBody({ workspace: { id: 'ws-9', name: 'Team', type: 'team' } }),
        ),
      )
    const { client } = makeClient({ fetchImpl })
    const user = testUser()

    const personal = client.ensureFresh(user, {})
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())
    const team = client.ensureFresh(user, { workspaceId: 'ws-9' })
    releaseFirst(jsonResponse(200, mintBody()))
    const [, teamResult] = await Promise.all([personal, team])

    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(
      teamResult?.status === 'ok' && teamResult.session.workspace.id,
      'a workspace mint joining a personal mint would hand back the wrong scope',
    ).toBe('ws-9')
  })

  it('never lets a slower personal mint commit over a completed workspace switch', async () => {
    let releasePersonal!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (releasePersonal = resolve)),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          200,
          mintBody({
            token: 'team-jwt',
            workspace: { id: 'ws-9', name: 'Team', type: 'team' },
          }),
        ),
      )
    const identity = manualIdentity()
    const { client, storage } = makeClient(
      { fetchImpl, autoMint: false },
      identity.port,
    )
    const user = testUser()
    identity.fire(user)

    const personal = client.ensureFresh(user, {})
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())
    const team = await client.remint(user, { workspaceId: 'ws-9' })
    expect(team?.status === 'ok' && team.session.token).toBe('team-jwt')

    releasePersonal(jsonResponse(200, mintBody({ token: 'personal-jwt' })))
    const superseded = await personal

    expect(
      client.getToken(),
      'a slower personal mint resolving after a workspace switch must not silently revert it',
    ).toBe('team-jwt')
    expect(
      JSON.parse(storage.raw() ?? 'null'),
      'storage must hold the winning team credential; a reload served the stale personal one before',
    ).toMatchObject({ token: 'team-jwt', target: 'ws-9' })
    expect(
      superseded,
      'a superseded mint resolves undefined, like one outlived by an identity change',
    ).toBeUndefined()
  })

  it('a superseded same-target caller receives the newer committed session', async () => {
    let releaseSlow!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (releaseSlow = resolve)),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(200, mintBody({ token: 'newer-jwt' })),
      )
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl, autoMint: false }, identity.port)
    const user = testUser()
    identity.fire(user)

    const slow = client.ensureFresh(user, {})
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())
    const fast = await client.remint(user, {})
    expect(fast?.status === 'ok' && fast.session.token).toBe('newer-jwt')

    releaseSlow(jsonResponse(200, mintBody({ token: 'slow-jwt' })))
    const superseded = await slow

    expect(
      superseded?.status === 'ok' && superseded.session.token,
      'the caller asked for a session this target already has; losing the mint race is not a failure',
    ).toBe('newer-jwt')
    expect(client.getToken()).toBe('newer-jwt')
  })

  it('resolves an expired-cache read with the NEW token when the mint lands after the call', async () => {
    let release!: (response: Response) => void
    const fetchImpl = vi.fn<typeof fetch>(
      () => new Promise<Response>((resolve) => (release = resolve)),
    )
    const { client, storage } = makeClient({ fetchImpl })
    seedCache(storage, { expiresAt: Date.now() - 1000, token: 'expired-jwt' })

    const pending = client.ensureFresh(testUser(), {})
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalled())
    release(jsonResponse(200, mintBody()))
    const result = await pending

    expect(
      result?.status === 'ok' && result.session.token,
      'the run path must carry the minted token, never the expired one (AUTH-CREDENTIALS-cloud-credential-lifecycle-invariants)',
    ).toBe('workspace-jwt')
  })
})

describe('remint', () => {
  it('ignores a fresh cache and mints anew', async () => {
    const fetchImpl = okFetch()
    const { client, storage } = makeClient({ fetchImpl })
    seedCache(storage)

    const result = await client.remint(testUser(), {})

    expect(fetchImpl).toHaveBeenCalledOnce()
    expect(result?.status === 'ok' && result.session.token).toBe(
      'workspace-jwt',
    )
  })

  it('does not ride a non-forced mint already in flight for the same user', async () => {
    let releaseFirst!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (releaseFirst = resolve)),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(200, mintBody({ token: 'forced-jwt' })),
      )
    const { client } = makeClient({ fetchImpl })
    const user = testUser()

    const ensure = client.ensureFresh(user, {})
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())
    const forced = client.remint(user, {})
    releaseFirst(jsonResponse(200, mintBody({ token: 'stale-jwt' })))

    const forcedResult = await forced
    await ensure
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(forcedResult?.status === 'ok' && forcedResult.session.token).toBe(
      'forced-jwt',
    )
  })

  it('does not let an older mint clear a newer forced single-flight', async () => {
    let releaseFirst!: (response: Response) => void
    let releaseForced!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (releaseFirst = resolve)),
      )
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (releaseForced = resolve)),
      )
    const { client } = makeClient({ fetchImpl })
    const user = testUser()

    const first = client.ensureFresh(user, {})
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())
    const forced = client.remint(user, {})
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2))

    releaseFirst(jsonResponse(200, mintBody({ token: 'older-jwt' })))
    await first
    const joinedForced = client.remint(user, {})

    expect(fetchImpl).toHaveBeenCalledTimes(2)
    releaseForced(jsonResponse(200, mintBody({ token: 'forced-jwt' })))
    expect(await joinedForced).toEqual(await forced)
  })

  it('does not republish or persist an older mint that lost to a forced remint', async () => {
    let releaseOrdinary!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (releaseOrdinary = resolve)),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(200, mintBody({ token: 'forced-jwt' })),
      )
    const identity = manualIdentity()
    const { client, storage } = makeClient({ fetchImpl }, identity.port)

    identity.fire(testUser())
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())
    const forcedResult = await client.remint()
    expect(forcedResult?.status === 'ok' && forcedResult.session.token).toBe(
      'forced-jwt',
    )
    expect(client.getToken()).toBe('forced-jwt')

    releaseOrdinary(jsonResponse(200, mintBody({ token: 'stale-jwt' })))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(
      client.getToken(),
      'the older ordinary mint lost the race and must not republish its stale token',
    ).toBe('forced-jwt')
    expect(
      JSON.parse(storage.read() ?? '{}').token,
      'nor persist it over the winning remint',
    ).toBe('forced-jwt')
  })
})

describe('clearStoredCredential', () => {
  it('drops the stored copy and leaves the published session live', async () => {
    const identity = manualIdentity()
    const { client, storage } = makeClient(
      { fetchImpl: okFetch() },
      identity.port,
    )
    identity.fire(testUser())
    await vi.waitFor(() => expect(client.getToken()).toBe('workspace-jwt'))

    client.clearStoredCredential()

    expect(storage.raw()).toBeNull()
    expect(
      client.getToken(),
      'storage is the reload cache, not the session; ending the session is invalidate() or dispose()',
    ).toBe('workspace-jwt')
  })
})

describe('invalidate() and an in-flight mint', () => {
  it('makes a caller arriving after invalidation start its own mint instead of joining the discarded one', async () => {
    let releaseFirst!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (releaseFirst = resolve)),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(200, mintBody({ token: 'post-invalidate-jwt' })),
      )
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl }, identity.port)
    const user = testUser()
    identity.fire(user)
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())

    client.invalidate()
    const after = client.ensureFresh(user)
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2))
    releaseFirst(jsonResponse(200, mintBody({ token: 'stale-jwt' })))

    expect(
      (await after)?.status === 'ok' && client.getToken(),
      'the discarded scope must not be served to a caller that came after the invalidation',
    ).toBe('post-invalidate-jwt')
  })

  it('makes a same-uid re-auth mint afresh instead of adopting the in-flight mint', async () => {
    let releaseOld!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (releaseOld = resolve)),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(200, mintBody({ token: 'new-jwt' })),
      )
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl }, identity.port)

    identity.fire(testUser('uid-1'))
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())
    identity.fire(testUser('uid-1'))
    await vi.waitFor(() =>
      expect(
        fetchImpl,
        'a same-uid re-auth must mint for itself, never adopt the prior in-flight mint',
      ).toHaveBeenCalledTimes(2),
    )
    await vi.waitFor(() => expect(client.getToken()).toBe('new-jwt'))

    releaseOld(jsonResponse(200, mintBody({ token: 'old-jwt' })))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(
      client.getToken(),
      'the pre-re-auth mint is from the prior identity event and must never win',
    ).toBe('new-jwt')
  })
})

describe('storage outage', () => {
  it('serves the published credential when storage cannot be read, instead of re-minting on every read', async () => {
    const fetchImpl = okFetch()
    const identity = manualIdentity()
    const { client } = makeClient(
      {
        fetchImpl,
        storage: {
          read: () => {
            throw new Error('blocked')
          },
          write: () => {
            throw new Error('blocked')
          },
          clear: () => undefined,
        },
      },
      identity.port,
    )
    const user = testUser()
    identity.fire(user)
    await vi.waitFor(() => expect(client.getToken()).toBe('workspace-jwt'))

    await client.ensureFresh()
    await client.ensureFresh()

    expect(
      fetchImpl,
      'a storage outage must degrade persistence only, never request volume',
    ).toHaveBeenCalledOnce()
  })
})

describe('stored credential reads', () => {
  it('serves a fresh in-memory credential without touching storage', async () => {
    const storage = memoryStorage()
    const read = vi.spyOn(storage, 'read')
    const identity = manualIdentity()
    const { client } = makeClient(
      { fetchImpl: okFetch(), storage, autoMint: false },
      identity.port,
    )
    const user = testUser()
    identity.fire(user)
    await client.ensureFresh(user, {})
    read.mockClear()

    await client.ensureFresh(user, {})

    expect(
      read,
      'a fresh live credential must not cost a storage read, parse and schema check on every call',
    ).not.toHaveBeenCalled()
  })
})

describe('stale storage', () => {
  it('serves the fresh in-memory credential when the stored record is stale because its write failed', async () => {
    const storage = memoryStorage()
    seedCache(storage, { token: 'stale-jwt', expiresAt: Date.now() - 1 })
    const failingWrites: CredentialStorage = {
      read: storage.read,
      write: () => {
        throw new Error('quota')
      },
      clear: storage.clear,
    }
    const fetchImpl = okFetch('fresh-jwt')
    const identity = manualIdentity()
    const { client } = makeClient(
      { fetchImpl, storage: failingWrites },
      identity.port,
    )
    identity.fire(testUser('uid-1'))
    await vi.waitFor(() => expect(client.getToken()).toBe('fresh-jwt'))

    await client.ensureFresh()
    await client.ensureFresh()

    expect(
      fetchImpl,
      'a readable-but-stale record must not shadow the live credential and re-mint on every read',
    ).toHaveBeenCalledOnce()
  })

  it('keeps the live credential when a fresh but older stored record would otherwise shadow it', async () => {
    const storage = memoryStorage()
    const fetchImpl = okFetch('new-jwt')
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl, storage }, identity.port)
    identity.fire(testUser('uid-1'))
    await vi.waitFor(() => expect(client.getToken()).toBe('new-jwt'))

    seedCache(storage, {
      token: 'old-jwt',
      expiresAt: Date.now() + 30 * 60 * 1000,
    })
    await client.ensureFresh()

    expect(
      client.getToken(),
      'a fresh-but-older stored write must not downgrade the live, newer credential',
    ).toBe('new-jwt')
    expect(JSON.parse(storage.read() ?? '{}').token).toBe('new-jwt')
  })

  it('serves the live credential over a longer-lived stored record', async () => {
    const storage = memoryStorage()
    // The live mint is short-lived; the stored record (a rejected token whose
    // write never cleared) outlives it. Expiry is not validity — live wins.
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(
        200,
        mintBody({
          token: 'live-jwt',
          expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        }),
      ),
    )
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl, storage }, identity.port)
    identity.fire(testUser('uid-1'))
    await vi.waitFor(() => expect(client.getToken()).toBe('live-jwt'))

    seedCache(storage, {
      token: 'stale-jwt',
      expiresAt: Date.now() + 90 * 60 * 1000,
    })
    await client.ensureFresh()

    expect(
      client.getToken(),
      'a longer-lived stored record must not override the authoritative live credential',
    ).toBe('live-jwt')
    expect(JSON.parse(storage.read() ?? '{}').token).toBe('live-jwt')
  })
})

describe('exchange response contract', () => {
  it('rejects an expires_at outside the generated RFC 3339 form as an exchange failure', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, mintBody({ expires_at: '2026-09-10T12:00:00+05:30' })),
    )
    const { client } = makeClient({ fetchImpl })

    expect(await client.ensureFresh(testUser())).toEqual({
      status: 'error',
      code: 'TOKEN_EXCHANGE_FAILED',
      httpStatus: 200,
      reason: 'schema_mismatch',
      detail: 'expires_at',
    })
  })
})

describe('exchange boundary rejections', () => {
  it('refuses a 200 whose token is empty', async () => {
    const { client } = makeClient({
      fetchImpl: vi.fn<typeof fetch>(async () =>
        jsonResponse(200, mintBody({ token: '' })),
      ),
    })

    const result = await client.ensureFresh(testUser())

    expect(result).toMatchObject({
      status: 'error',
      code: 'TOKEN_EXCHANGE_FAILED',
    })
    expect(client.getToken()).toBeUndefined()
  })

  it('refuses a 200 whose expiry is already in the past', async () => {
    const { client } = makeClient({
      fetchImpl: vi.fn<typeof fetch>(async () =>
        jsonResponse(
          200,
          mintBody({ expires_at: new Date(Date.now() - 60_000).toISOString() }),
        ),
      ),
    })

    const result = await client.ensureFresh(testUser())

    expect(
      result,
      'a token dead on arrival can never authorize anything',
    ).toMatchObject({ status: 'error', code: 'TOKEN_EXCHANGE_FAILED' })
    expect(client.getToken()).toBeUndefined()
  })
})

describe('identity epoch commits', () => {
  it('never commits a mint that crossed a sign-out, even for the same uid signing back in', async () => {
    let releaseOld!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (releaseOld = resolve)),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(200, mintBody({ token: 'new-jwt' })),
      )
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl }, identity.port)

    identity.fire(testUser('uid-1'))
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())
    identity.fire(null)
    identity.fire(testUser('uid-1'))
    await vi.waitFor(() =>
      expect(
        fetchImpl,
        'a sign-in after a sign-out must mint for itself, never join the pre-sign-out request',
      ).toHaveBeenCalledTimes(2),
    )
    await vi.waitFor(() => expect(client.getToken()).toBe('new-jwt'))

    releaseOld(jsonResponse(200, mintBody({ token: 'old-jwt' })))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(
      client.getToken(),
      'the old fetch was minted from the signed-out identity and must never become the new session',
    ).toBe('new-jwt')
  })
})

describe('identity delivery', () => {
  it('stays pending until the port delivers, signs out on null, and re-pends after dispose', () => {
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl: okFetch() }, identity.port)
    expect(
      client.getSnapshot().phase,
      'constructed is not delivered; Firebase has not answered yet',
    ).toBe('pending')

    identity.fire(null)
    expect(client.getSnapshot().phase).toBe('signed-out')

    client.dispose()
    expect(client.getSnapshot().phase).toBe('pending')
  })
})

describe('joined mint cancellation', () => {
  it('releases a joiner on its own signal without cancelling the shared mint', async () => {
    let release!: (response: Response) => void
    const fetchImpl = vi.fn<typeof fetch>(
      () => new Promise<Response>((resolve) => (release = resolve)),
    )
    const { client } = makeClient({ fetchImpl })
    const user = testUser()
    const first = client.ensureFresh(user)
    const controller = new AbortController()
    const joiner = client.ensureFresh(user, { signal: controller.signal })
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())

    controller.abort()

    expect(await joiner).toEqual({
      status: 'error',
      code: 'TOKEN_EXCHANGE_FAILED',
    })
    release(jsonResponse(200, mintBody()))
    expect((await first)?.status).toBe('ok')
  })
})

describe('isCredentialFresh', () => {
  it('is exactly the five-minute margin', () => {
    const session: AccountCredential = {
      token: 'cached-jwt',
      permissions: [],
      expiresAt: 1_000_000,
      uid: 'uid-1',
      workspace: { id: 'ws-1', name: 'Personal', type: 'personal' },
      role: 'owner',
    }
    expect(isCredentialFresh(session, 1_000_000 - 5 * 60 * 1000)).toBe(false)
    expect(isCredentialFresh(session, 1_000_000 - 5 * 60 * 1000 - 1)).toBe(true)
  })
})

describe('isPermanentSessionError', () => {
  it.for([
    ['NOT_AUTHENTICATED', true],
    ['INVALID_FIREBASE_TOKEN', true],
    ['ACCESS_DENIED', true],
    ['WORKSPACE_NOT_FOUND', true],
    ['TOKEN_EXCHANGE_FAILED', false],
  ] as const satisfies readonly (readonly [SessionErrorCode, boolean])[])(
    'classifies %s like the production store',
    ([code, permanent]) => {
      expect(isPermanentSessionError(code)).toBe(permanent)
    },
  )
})

describe('identity token failures', () => {
  it('maps a NOT_AUTHENTICATED-coded identity failure to the production code', async () => {
    const { client } = makeClient({ fetchImpl: vi.fn<typeof fetch>() })
    const user: AccountUser = {
      uid: 'uid-1',
      getIdToken: async () => {
        throw Object.assign(new Error('no identity'), {
          code: 'NOT_AUTHENTICATED',
        })
      },
    }

    const result = await client.ensureFresh(user, {})

    expect(result).toEqual({ status: 'error', code: 'NOT_AUTHENTICATED' })
  })

  it('keeps an uncoded identity failure in the transient bucket', async () => {
    const { client } = makeClient({ fetchImpl: vi.fn<typeof fetch>() })
    const user: AccountUser = {
      uid: 'uid-1',
      getIdToken: async () => {
        throw new Error('identity provider re-initializing')
      },
    }

    const result = await client.ensureFresh(user, {})

    expect(result).toEqual({ status: 'error', code: 'TOKEN_EXCHANGE_FAILED' })
  })
})

describe('construction without auto-mint', () => {
  it('sets the user and publishes, but leaves minting to the host', async () => {
    const fetchImpl = okFetch('host-driven-jwt')
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl, autoMint: false }, identity.port)
    const user = testUser()

    identity.fire(user)
    expect(
      user.getIdToken,
      'a host that mints explicitly must not get a second mint per identity event',
    ).not.toHaveBeenCalled()
    expect(client.getSnapshot().phase).toBe('minting')

    const result = await client.ensureFresh(user, {})

    expect(result?.status).toBe('ok')
    expect(client.getSnapshot().phase).toBe('authenticated')
    expect(client.getToken()).toBe('host-driven-jwt')
    expect(fetchImpl).toHaveBeenCalledOnce()
  })
})

describe('host-driven invalidation', () => {
  it('drops the credential and blocks in-flight commits while keeping the identity attached', async () => {
    let release!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => jsonResponse(200, mintBody()))
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (release = resolve)),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(200, mintBody({ token: 'post-invalidate-jwt' })),
      )
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl }, identity.port)
    const user = testUser()

    identity.fire(user)
    await vi.waitFor(() => expect(client.getToken()).toBe('workspace-jwt'))
    const inFlight = client.remint(user, {})
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2))
    client.invalidate()

    expect(
      client.getToken(),
      'a host failing closed must never serve the previous scope mid-switch',
    ).toBeUndefined()
    release(jsonResponse(200, mintBody({ token: 'stale-jwt' })))
    expect(await inFlight).toBeUndefined()
    expect(client.getToken()).toBeUndefined()

    const after = await client.remint(user, {})
    expect(
      after?.status === 'ok' && after.session.token,
      'the attachment survives invalidation, so a targeted re-mint commits normally',
    ).toBe('post-invalidate-jwt')
  })

  it('invalidate() clears the credential cache, not only memory', async () => {
    const identity = manualIdentity()
    const { client, storage } = makeClient(
      { fetchImpl: okFetch() },
      identity.port,
    )
    identity.fire(testUser())
    await vi.waitFor(() => expect(client.getToken()).toBe('workspace-jwt'))
    expect(storage.raw()).not.toBeNull()

    client.invalidate()

    expect(
      storage.raw(),
      'ensureCore reads storage before memory, so a revoked credential left cached is served straight back',
    ).toBeNull()
  })

  it('keeps the identity after invalidation, so a host scope change never strands the port', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => jsonResponse(200, mintBody()))
      .mockImplementationOnce(async () =>
        jsonResponse(200, mintBody({ token: 'post-invalidate-jwt' })),
      )
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl }, identity.port)
    const user = testUser()
    identity.fire(user)
    await vi.waitFor(() => expect(client.getToken()).toBe('workspace-jwt'))

    client.invalidate()

    const snapshot = client.getSnapshot()
    expect(snapshot.phase).toBe('minting')
    expect(
      snapshot.user?.uid,
      'a real port never re-delivers an unchanged user, so nulling it here would leave the client signed-out for good',
    ).toBe(user.uid)
    expect(client.getToken()).toBeUndefined()

    const after = await client.ensureFresh()
    expect(
      after?.status === 'ok' && after.session.token,
      'an implicit-user mint after invalidation must commit for the still attached user',
    ).toBe('post-invalidate-jwt')
    expect(client.getToken()).toBe('post-invalidate-jwt')
  })

  it('a mint outliving invalidation must not write the credential cache', async () => {
    let release!: (response: Response) => void
    const fetchImpl = vi.fn<typeof fetch>(
      () => new Promise<Response>((resolve) => (release = resolve)),
    )
    const identity = manualIdentity()
    const { client, storage } = makeClient({ fetchImpl }, identity.port)
    identity.fire(testUser())
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())

    client.invalidate()
    release(jsonResponse(200, mintBody({ token: 'stale-jwt' })))
    // Let the released mint settle its whole chain before asserting absence.
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(client.getToken()).toBeUndefined()
    expect(
      storage.raw(),
      'a storage-backed host would resurrect the invalidated credential on the next reload',
    ).toBeNull()
  })
})

describe('transient-failure credential preservation', () => {
  it('keeps a live credential when an opt-in remint fails transiently', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => jsonResponse(200, mintBody()))
      .mockImplementationOnce(async () => jsonResponse(503, {}))
      .mockImplementationOnce(async () => jsonResponse(401, {}))
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl }, identity.port)
    const user = testUser()

    identity.fire(user)
    await vi.waitFor(() => expect(client.getToken()).toBe('workspace-jwt'))

    const transient = await client.remint(user, {
      preserveCredentialOnTransientFailure: true,
    })
    expect(transient?.status).toBe('error')
    expect(
      client.getToken(),
      'a transient re-mint failure must not destroy a still-valid credential',
    ).toBe('workspace-jwt')

    const permanent = await client.remint(user, {
      preserveCredentialOnTransientFailure: true,
    })
    expect(permanent?.status).toBe('error')
    expect(
      client.getToken(),
      'preservation is transient-only; a permanent failure still commits',
    ).toBeUndefined()
  })
})

describe('re-mint observability', () => {
  it('publishes a fresh authenticated snapshot on every re-mint', async () => {
    let minted = 0
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, mintBody({ token: `jwt-${(minted += 1)}` })),
    )
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl }, identity.port)
    const seenTokens: string[] = []
    client.subscribe((snapshot) => {
      if (snapshot.phase === 'authenticated') {
        seenTokens.push(snapshot.session.token)
      }
    })

    identity.fire(testUser())
    await vi.waitFor(() => expect(client.getToken()).toBe('jwt-1'))
    await client.remint()

    expect(
      seenTokens,
      'a host hook rotating cookies on re-mint needs a guaranteed snapshot per new token',
    ).toEqual(['jwt-1', 'jwt-2'])
  })
})

describe('sign-in state ownership', () => {
  it('publishes an error phase when the initial mint fails', async () => {
    const identity = manualIdentity()
    const { client } = makeClient(
      {
        fetchImpl: vi.fn<typeof fetch>(async () => jsonResponse(503, {})),
      },
      identity.port,
    )

    identity.fire(testUser())

    await vi.waitFor(() => {
      expect(client.getSnapshot().phase).toBe('error')
    })
    const snapshot = client.getSnapshot()
    assert(snapshot.phase === 'error', 'unreachable')
    expect(snapshot.failure).toEqual({
      status: 'error',
      code: 'TOKEN_EXCHANGE_FAILED',
      httpStatus: 503,
    })
  })

  it('clears the cache and publishes signed-out on sign-out', async () => {
    const identity = manualIdentity()
    const { client, storage } = makeClient(
      { fetchImpl: okFetch() },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getSnapshot().phase).toBe('authenticated')
    })
    identity.fire(null)

    expect(client.getSnapshot().phase).toBe('signed-out')
    expect(storage.raw()).toBeNull()
  })

  it('discards a mint that lands after the signed-in user changed', async () => {
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl: okFetch() }, identity.port)

    const result = client.ensureFresh(testUser(), {})
    identity.fire(testUser('uid-2', 'id-token-2'))

    expect(await result).toBeUndefined()
  })

  it('getToken is sync, uid-guarded, and empty after dispose', async () => {
    const identity = manualIdentity()
    const { client } = makeClient(
      { fetchImpl: okFetch('jwt-sync') },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-sync')
    })
    client.dispose()

    expect(client.getToken()).toBeUndefined()
    expect(client.getSnapshot().phase).toBe('pending')
  })

  it('invalidates an explicit-user mint that resolves after external sign-out', async () => {
    let release!: (response: Response) => void
    const fetchImpl = vi.fn<typeof fetch>(
      () => new Promise<Response>((resolve) => (release = resolve)),
    )
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl }, identity.port)
    const user = testUser()

    identity.fire(user)
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalled())
    const explicit = client.ensureFresh(user, {})
    identity.fire(null)
    release(jsonResponse(200, mintBody()))

    expect(
      await explicit,
      'resolving ok after sign-out is the AUTH-CREDENTIALS-cloud-credential-lifecycle-invariants violation',
    ).toBeUndefined()
    expect(client.getSnapshot().phase).toBe('signed-out')
    expect(client.getToken()).toBeUndefined()
  })

  it('still publishes an explicit-user popup mint when the listener has not settled yet', async () => {
    const identity = manualIdentity()
    const { client } = makeClient(
      { fetchImpl: okFetch('popup-jwt') },
      identity.port,
    )

    const result = await client.ensureFresh(testUser(), {})

    expect(
      result?.status === 'ok' && result.session.token,
      'the popup path mints before the identity listener first fires',
    ).toBe('popup-jwt')
  })

  it('exposes a popup mint through the snapshot only once the identity port delivers the user', async () => {
    const fetchImpl = okFetch('popup-jwt')
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl }, identity.port)
    const user = testUser()

    const result = await client.ensureFresh(user, {})

    expect(result?.status).toBe('ok')
    expect(
      client.getSnapshot().phase,
      'the snapshot user belongs to the identity port, which has not fired yet',
    ).toBe('pending')
    expect(client.getToken()).toBeUndefined()

    identity.fire(user)

    await vi.waitFor(() => {
      expect(client.getSnapshot().phase).toBe('authenticated')
    })
    expect(client.getToken()).toBe('popup-jwt')
    expect(
      fetchImpl,
      'the listener settles from the cached popup credential, not a second mint',
    ).toHaveBeenCalledOnce()
  })
})

describe('storage writes after identity changes', () => {
  it('never writes a credential minted before an external sign-out', async () => {
    let release!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => jsonResponse(200, mintBody()))
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (release = resolve)),
      )
    const identity = manualIdentity()
    const { client, storage } = makeClient({ fetchImpl }, identity.port)
    const user = testUser()

    identity.fire(user)
    await vi.waitFor(() => expect(client.getToken()).toBe('workspace-jwt'))
    const late = client.remint(user, {})
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2))
    identity.fire(null)
    expect(storage.raw()).toBeNull()
    release(jsonResponse(200, mintBody({ token: 'stale-after-signout' })))

    expect(await late).toBeUndefined()
    expect(
      storage.raw(),
      'the in-memory guard is not enough; a late mint must not resurrect a signed-out session in storage',
    ).toBeNull()
  })

  it('never writes a credential minted before a dispose', async () => {
    let release!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => jsonResponse(200, mintBody()))
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (release = resolve)),
      )
    const identity = manualIdentity()
    const { client, storage } = makeClient({ fetchImpl }, identity.port)
    const user = testUser()

    identity.fire(user)
    await vi.waitFor(() => expect(client.getToken()).toBe('workspace-jwt'))
    const late = client.remint(user, {})
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2))
    client.dispose()
    client.clearStoredCredential()
    release(jsonResponse(200, mintBody({ token: 'stale-after-dispose' })))
    await late

    expect(
      storage.raw(),
      'a mint that outlives its attachment must not repopulate the cache the host cleared',
    ).toBeNull()
  })
})

describe('storage resilience', () => {
  it('degrades a throwing storage read to a cache miss', async () => {
    const fetchImpl = okFetch()
    const client = createSessionClient({
      exchangeUrl: EXCHANGE_URL,
      fetchImpl,
      storage: {
        read: () => {
          throw new Error('storage unavailable')
        },
        write: () => undefined,
        clear: () => undefined,
      },
    })

    const result = await client.ensureFresh(testUser(), {})

    expect(result?.status).toBe('ok')
    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it('never fails a successful mint on a throwing storage write', async () => {
    const client = createSessionClient({
      exchangeUrl: EXCHANGE_URL,
      fetchImpl: okFetch(),
      storage: {
        read: () => null,
        write: () => {
          throw new Error('quota exceeded')
        },
        clear: () => undefined,
      },
    })

    const result = await client.ensureFresh(testUser(), {})

    expect(
      result?.status,
      'a failed cache write must not fail an already-fetched mint',
    ).toBe('ok')
  })

  it('still publishes signed-out when the sign-out cache clear throws', async () => {
    const identity = manualIdentity()
    const client = createSessionClient(
      {
        exchangeUrl: EXCHANGE_URL,
        fetchImpl: okFetch(),
        storage: {
          read: () => null,
          write: () => undefined,
          clear: () => {
            throw new Error('storage unavailable')
          },
        },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getSnapshot().phase).toBe('authenticated')
    })
    identity.fire(null)

    expect(client.getSnapshot().phase).toBe('signed-out')
  })
})

describe('getToken freshness', () => {
  it('withholds an expired token from synchronous readers', async () => {
    let clock = Date.parse('2020-01-01T00:00:00.000Z')
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(
        200,
        mintBody({
          token: 'short-jwt',
          expires_at: new Date(clock + 90 * 60 * 1000).toISOString(),
        }),
      ),
    )
    const identity = manualIdentity()
    const { client } = makeClient(
      { fetchImpl, now: () => clock, autoMint: false },
      identity.port,
    )
    const user = testUser()
    identity.fire(user)

    await client.ensureFresh(user, {})
    expect(
      client.getToken(),
      'a still-valid token is served to synchronous consumers',
    ).toBe('short-jwt')

    clock += 90 * 60 * 1000 + 1

    expect(
      client.getToken(),
      'timer throttling must never let getToken expose a bearer past its expiry',
    ).toBeUndefined()
  })
})

describe('cached credential validation', () => {
  it('rejects a cached credential with an empty token instead of serving it', async () => {
    const fetchImpl = okFetch('minted-jwt')
    const { client, storage } = makeClient({ fetchImpl })
    seedCache(storage, { token: '' })

    const result = await client.ensureFresh(testUser(), {})

    expect(
      fetchImpl,
      'an empty stored token is not a credential and must not suppress the mint',
    ).toHaveBeenCalledOnce()
    expect(result?.status === 'ok' && result.session.token).toBe('minted-jwt')
  })
})

describe('settled sign-out blocks an explicit remint', () => {
  it('never commits an explicit-user mint once identity has settled signed out', async () => {
    const fetchImpl = okFetch('stale-jwt')
    const identity = manualIdentity()
    const { client, storage } = makeClient({ fetchImpl }, identity.port)

    identity.fire(null)
    const result = await client.remint(testUser('stale-uid'), {})

    expect(
      result,
      'a settled null identity is nobody signed in; an explicit mint must not commit past it',
    ).toBeUndefined()
    expect(client.getToken()).toBeUndefined()
    expect(
      storage.raw(),
      'a stale explicit remint must never persist a JWT after a settled sign-out',
    ).toBeNull()
  })
})

describe('session error code vocabulary', () => {
  it('narrows an arbitrary code to a known one and rejects the rest', () => {
    const known: SessionErrorCode = 'ACCESS_DENIED'
    expect(known in SESSION_ERROR_CODES).toBe(true)
    expect('SOMETHING_ELSE' in SESSION_ERROR_CODES).toBe(false)
  })
})

describe('subscribe', () => {
  it('drops a listener whose immediate replay throws, so a later commit never calls it', async () => {
    const identity = manualIdentity()
    const { client } = makeClient({ fetchImpl: okFetch() }, identity.port)
    const flaky = vi.fn(() => {
      if (flaky.mock.calls.length === 1) throw new Error('listener exploded')
    })
    expect(() => client.subscribe(flaky)).toThrow('listener exploded')

    identity.fire(testUser())
    await vi.waitFor(() => expect(client.getToken()).toBe('workspace-jwt'))

    expect(
      flaky,
      'a listener removed for throwing on replay is never called by a later commit',
    ).toHaveBeenCalledTimes(1)
  })
})
