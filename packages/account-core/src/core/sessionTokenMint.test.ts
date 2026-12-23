import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fakeWebSessionUser } from '#/testing'

import { COMFY_CLIENT, createRequestAuthorizer } from './requestAuth'
import type { WebSession, WebSessionErrorCode } from './sessionContracts'
import type { SessionTokenResult } from './sessionTokenMint'
import { SessionTokenError, createSessionTokenMint } from './sessionTokenMint'

const T0 = Date.parse('2026-09-25T00:00:00Z')
const MINUTE = 60_000

interface SentRequest {
  readonly url: string
  readonly method: string | undefined
  readonly credentials: RequestCredentials | undefined
  readonly headers: Readonly<Record<string, string>>
  readonly body: unknown
  readonly signal: AbortSignal | null | undefined
}

function sessionFor(userId: string, csrfToken = 'csrf-1'): WebSession {
  return {
    user: fakeWebSessionUser({ id: userId }),
    csrfToken,
    expiresAt: T0 + 60 * MINUTE,
    absoluteExpiresAt: T0 + 24 * 60 * MINUTE,
  }
}

function tokenBody(token: string, expiresAt: number) {
  return {
    token,
    expires_at: new Date(expiresAt).toISOString(),
    user_id: 'uid-1',
    workspace: { id: 'ws-personal', name: 'Personal', type: 'personal' },
    role: 'owner',
    permissions: [],
  }
}

function json(
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

type Respond = (
  sent: SentRequest,
  index: number,
) => Response | Promise<Response>

function setup({
  respond = (_, index) =>
    json(200, tokenBody(`jwt-${index}`, clock.now + 15 * MINUTE)),
  timeoutMs,
}: { respond?: Respond; timeoutMs?: number } = {}) {
  const sent: SentRequest[] = []
  const state: { session: WebSession | undefined } = {
    session: sessionFor('user-1'),
  }
  const mint = createSessionTokenMint({
    apiBaseUrl: 'https://cloud.example/api/',
    getSession: () => state.session,
    now: () => clock.now,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    fetchImpl: async (input, init = {}) => {
      const request: SentRequest = {
        url: String(input),
        method: init.method,
        credentials: init.credentials,
        headers: Object.fromEntries(new Headers(init.headers).entries()),
        body: JSON.parse(String(init.body)),
        signal: init.signal,
      }
      sent.push(request)
      return respond(request, sent.length)
    },
  })
  return { mint, sent, state }
}

const clock = { now: T0, wallShift: 0 }

function heldUntilAborted(sent: SentRequest, answered: Promise<Response>) {
  return new Promise<Response>((resolve, reject) => {
    sent.signal?.addEventListener('abort', () => {
      reject(new DOMException('aborted', 'AbortError'))
    })
    void answered.then(resolve)
  })
}

describe('createSessionTokenMint', () => {
  beforeEach(() => {
    clock.now = T0
    clock.wallShift = 0
    vi.spyOn(performance, 'now').mockImplementation(
      () => clock.now - clock.wallShift,
    )
  })

  it('sends nothing until a token is first asked for', async () => {
    const { mint, sent } = setup()
    expect(sent).toEqual([])

    await mint.mint()

    expect(sent).toHaveLength(1)
  })

  it.for<{ workspaceId?: string; header?: string; body: unknown }>([
    { body: {} },
    { workspaceId: 'ws-9', header: 'ws-9', body: { workspace_id: 'ws-9' } },
  ])(
    'mints from the cookie with the session headers (workspace $workspaceId)',
    async ({ workspaceId, header, body }) => {
      const { mint, sent } = setup()

      await mint.mint(workspaceId)

      const [request] = sent
      expect(request).toMatchObject({
        url: 'https://cloud.example/api/auth/token',
        method: 'POST',
        credentials: 'include',
        body,
      })
      expect(request.headers).toEqual({
        'content-type': 'application/json',
        'x-comfy-client': COMFY_CLIENT,
        'x-csrf-token': 'csrf-1',
        ...(header === undefined ? {} : { 'x-comfy-workspace-id': header }),
      })
    },
  )

  it('never sends a Firebase Authorization header', async () => {
    const { mint, sent } = setup()

    await mint.mint('ws-9')

    expect(sent[0].headers).not.toHaveProperty('authorization')
  })

  it('reuses a cached token until it is within the buffer of expiry', async () => {
    const { mint, sent } = setup()

    const first = await mint.getWorkspaceToken()
    clock.now = T0 + 13 * MINUTE
    const reused = await mint.getWorkspaceToken()
    clock.now = T0 + 14 * MINUTE
    const reminted = await mint.getWorkspaceToken()

    expect([first, reused, reminted]).toEqual(['jwt-1', 'jwt-1', 'jwt-2'])
    expect(sent).toHaveLength(2)
  })

  it.for<{ name: string; sessionExpiresAt: number }>([
    { name: 'ends before the token', sessionExpiresAt: T0 + 10 * MINUTE },
    { name: 'already passed its idle expiry', sessionExpiresAt: T0 - MINUTE },
  ])(
    'keeps the token until its own expiry when the local session copy $name',
    async ({ sessionExpiresAt }) => {
      const { mint, sent, state } = setup()
      state.session = { ...sessionFor('user-1'), expiresAt: sessionExpiresAt }

      const tokens = []
      for (const minute of [0, 1, 9, 13]) {
        clock.now = T0 + minute * MINUTE
        tokens.push(await mint.getWorkspaceToken())
      }

      expect(tokens).toEqual(['jwt-1', 'jwt-1', 'jwt-1', 'jwt-1'])
      expect(sent).toHaveLength(1)
    },
  )

  it('shares one request among concurrent callers for the same workspace', async () => {
    const { mint, sent } = setup()

    const tokens = await Promise.all([
      mint.getWorkspaceToken('ws-1'),
      mint.getWorkspaceToken('ws-1'),
      mint.getWorkspaceToken('ws-1'),
    ])

    expect(tokens).toEqual(['jwt-1', 'jwt-1', 'jwt-1'])
    expect(sent).toHaveLength(1)
  })

  it('keeps one token per workspace', async () => {
    const { mint, sent } = setup()

    const personal = await mint.getWorkspaceToken()
    const team = await mint.getWorkspaceToken('ws-1')
    const otherTeam = await mint.getWorkspaceToken('ws-2')
    const again = await Promise.all([
      mint.getWorkspaceToken(),
      mint.getWorkspaceToken('ws-1'),
      mint.getWorkspaceToken('ws-2'),
    ])

    expect([personal, team, otherTeam]).toEqual(['jwt-1', 'jwt-2', 'jwt-3'])
    expect(again).toEqual(['jwt-1', 'jwt-2', 'jwt-3'])
    expect(sent).toHaveLength(3)
  })

  it('drops the cache when the session user changes', async () => {
    const { mint, sent, state } = setup()

    await mint.getWorkspaceToken('ws-1')
    state.session = sessionFor('user-2', 'csrf-2')
    const forNewUser = await mint.getWorkspaceToken('ws-1')
    state.session = sessionFor('user-1')
    const backToFirst = await mint.getWorkspaceToken('ws-1')

    expect([forNewUser, backToFirst]).toEqual(['jwt-2', 'jwt-3'])
    expect(sent.map((request) => request.headers['x-csrf-token'])).toEqual([
      'csrf-1',
      'csrf-2',
      'csrf-1',
    ])
  })

  it('does not cache a token that lands after the user changed', async () => {
    let releaseFirst = () => {}
    const firstHeld = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const { mint, sent, state } = setup({
      respond: async (_, index) => {
        if (index === 1) await firstHeld
        return json(200, tokenBody(`jwt-${index}`, clock.now + 15 * MINUTE))
      },
    })

    const forFirstUser = mint.mint()
    state.session = sessionFor('user-2')
    const forSecondUser = await mint.getWorkspaceToken()
    releaseFirst()
    const firstAnswer = await forFirstUser
    const afterward = await mint.getWorkspaceToken()

    expect(firstAnswer).toMatchObject({ code: 'IDENTITY_CHANGED' })
    expect([forSecondUser, afterward]).toEqual(['jwt-2', 'jwt-2'])
    expect(sent).toHaveLength(2)
  })

  it('lets a request from before an A→B→A switch neither answer nor cache', async () => {
    let releaseFirst = () => {}
    const firstHeld = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const { mint, state } = setup({
      respond: async (_, index) => {
        if (index === 1) await firstHeld
        return json(200, tokenBody(`jwt-${index}`, clock.now + 15 * MINUTE))
      },
    })

    const stale = mint.mint()
    state.session = sessionFor('user-2')
    await mint.mint()
    state.session = sessionFor('user-1')
    const fresh = await mint.getWorkspaceToken()
    releaseFirst()
    await stale
    const afterward = await mint.getWorkspaceToken()

    expect([fresh, afterward]).toEqual(['jwt-3', 'jwt-3'])
  })

  it.for<{
    name: string
    after: WebSession | undefined
    expected: Partial<SessionTokenResult>
  }>([
    {
      name: 'the session ended',
      after: undefined,
      expected: { status: 'error', code: 'NO_SESSION' },
    },
    {
      name: 'another user took the session',
      after: sessionFor('user-2'),
      expected: { status: 'error', code: 'IDENTITY_CHANGED' },
    },
    {
      name: 'the same user re-read the session',
      after: sessionFor('user-1', 'csrf-2'),
      expected: { status: 'ok' },
    },
  ])('answers a mint that lands after $name', async ({ after, expected }) => {
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const { mint, state } = setup({
      respond: async () => {
        await held
        return json(200, tokenBody('jwt-1', clock.now + 15 * MINUTE))
      },
    })

    const pending = mint.mint()
    state.session = after
    release()

    expect(await pending).toMatchObject(expected)
  })

  it('answers NO_SESSION without a request when signed out', async () => {
    const { mint, sent, state } = setup()
    state.session = undefined

    expect(await mint.mint()).toMatchObject({ code: 'NO_SESSION' })
    expect(sent).toEqual([])
  })

  it.for<{
    status: number
    body: unknown
    code: WebSessionErrorCode
    retryable: boolean
  }>([
    {
      status: 401,
      body: { message: 'no session' },
      code: 'NO_SESSION',
      retryable: false,
    },
    {
      status: 401,
      body: { code: 'session_expired', message: 'x' },
      code: 'SESSION_EXPIRED',
      retryable: false,
    },
    {
      status: 401,
      body: { code: 'session_revoked', message: 'x' },
      code: 'SESSION_REVOKED',
      retryable: false,
    },
    {
      status: 401,
      body: { code: 'TOKEN_REVOKED', message: 'x' },
      code: 'SESSION_REVOKED',
      retryable: false,
    },
    {
      status: 403,
      body: { code: 'csrf_invalid', message: 'x' },
      code: 'CSRF_STALE',
      retryable: false,
    },
    {
      status: 403,
      body: { code: 'sso_required', message: 'x' },
      code: 'SSO_REQUIRED',
      retryable: false,
    },
    {
      status: 403,
      body: { code: 'origin_not_allowed', message: 'x' },
      code: 'SESSION_REQUEST_REFUSED',
      retryable: false,
    },
    {
      status: 403,
      body: { error: { message: 'x', type: 'auth_type_not_allowed' } },
      code: 'SESSION_REQUEST_REFUSED',
      retryable: false,
    },
    {
      status: 400,
      body: { code: 'workspace_id_invalid', message: 'x' },
      code: 'SESSION_REQUEST_REFUSED',
      retryable: false,
    },
    {
      status: 404,
      body: { code: 'NOT_FOUND', message: 'Workspace not found' },
      code: 'WORKSPACE_ACCESS_DENIED',
      retryable: false,
    },
    {
      status: 404,
      body: { message: 'Not Found' },
      code: 'SESSION_REQUEST_REFUSED',
      retryable: false,
    },
    { status: 500, body: {}, code: 'SESSION_UNAVAILABLE', retryable: true },
    { status: 503, body: {}, code: 'SESSION_UNAVAILABLE', retryable: true },
    {
      status: 200,
      body: { token: 'jwt' },
      code: 'SESSION_UNAVAILABLE',
      retryable: true,
    },
  ])(
    'maps $status $body to $code without throwing',
    async ({ status, body, code, retryable }) => {
      const { mint } = setup({ respond: () => json(status, body) })

      const result = await mint.mint()

      expect(result).toMatchObject({
        status: 'error',
        code,
        retryable,
        httpStatus: status,
      })
    },
  )

  it('maps a network failure to SESSION_UNAVAILABLE', async () => {
    const { mint } = setup({
      respond: () => {
        throw new TypeError('offline')
      },
    })

    expect(await mint.mint()).toEqual({
      status: 'error',
      code: 'SESSION_UNAVAILABLE',
      retryable: true,
    })
  })

  it('answers a mint that outruns timeoutMs as retryable SESSION_UNAVAILABLE', async () => {
    const { mint } = setup({
      timeoutMs: 5000,
      respond: (sent) => heldUntilAborted(sent, new Promise(() => {})),
    })

    const pending = mint.mint()
    await vi.advanceTimersByTimeAsync(5000)

    expect(await pending).toEqual({
      status: 'error',
      code: 'SESSION_UNAVAILABLE',
      retryable: true,
    })
  })

  it('answers a 401 whose body outruns timeoutMs as SESSION_UNAVAILABLE, not a dead session', async () => {
    const { mint } = setup({
      timeoutMs: 5000,
      respond: (sent) =>
        new Response(
          new ReadableStream({
            start(body) {
              sent.signal?.addEventListener('abort', () => {
                body.error(new DOMException('aborted', 'AbortError'))
              })
            },
          }),
          { status: 401 },
        ),
    })

    const pending = mint.mint()
    await vi.advanceTimersByTimeAsync(5000)

    expect(await pending).toMatchObject({ code: 'SESSION_UNAVAILABLE' })
  })

  it('waits for a slow mint when no timeoutMs is given', async () => {
    let answer = (_response: Response) => {}
    const answered = new Promise<Response>((resolve) => {
      answer = resolve
    })
    const { mint } = setup({
      respond: (sent) => heldUntilAborted(sent, answered),
    })

    const pending = mint.mint()
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    answer(json(200, tokenBody('jwt-slow', clock.now + 15 * MINUTE)))

    expect(await pending).toMatchObject({
      status: 'ok',
      credential: { token: 'jwt-slow' },
    })
  })

  it('refuses a token that is already expired', async () => {
    const { mint } = setup({
      respond: () => json(200, tokenBody('jwt', clock.now)),
    })

    expect(await mint.mint()).toMatchObject({ code: 'SESSION_UNAVAILABLE' })
  })

  describe('when the browser clock disagrees with the server Date header', () => {
    const HOUR = 60 * MINUTE

    function serverAnswer(serverNow: number, expiresAt: number, token = 'jwt') {
      return json(200, tokenBody(token, expiresAt), {
        Date: new Date(serverNow).toUTCString(),
      })
    }

    it('accepts and reuses a fresh token when the browser runs an hour fast', async () => {
      const { mint, sent } = setup({
        respond: (_, index) => {
          const serverNow = clock.now - HOUR
          return serverAnswer(
            serverNow,
            serverNow + 15 * MINUTE,
            `jwt-${index}`,
          )
        },
      })

      expect(await mint.mint()).toMatchObject({
        status: 'ok',
        credential: { token: 'jwt-1', expiresAt: clock.now + 15 * MINUTE },
      })
      clock.now += 5 * MINUTE
      expect(await mint.mint()).toMatchObject({
        status: 'ok',
        credential: { token: 'jwt-1' },
      })
      expect(sent).toHaveLength(1)
    })

    it('re-mints before expiry when the browser runs an hour slow', async () => {
      const { mint, sent } = setup({
        respond: (_, index) => {
          const serverNow = clock.now + HOUR
          return serverAnswer(
            serverNow,
            serverNow + 15 * MINUTE,
            `jwt-${index}`,
          )
        },
      })

      expect(await mint.mint()).toMatchObject({
        status: 'ok',
        credential: { token: 'jwt-1', expiresAt: clock.now + 15 * MINUTE },
      })
      clock.now += 14.5 * MINUTE

      expect(await mint.mint()).toMatchObject({
        status: 'ok',
        credential: { token: 'jwt-2' },
      })
      expect(sent).toHaveLength(2)
    })

    it('re-mints once the browser clock is corrected while a token is cached', async () => {
      const { mint, sent } = setup({
        respond: (_, index) => {
          const serverNow = clock.now - clock.wallShift - HOUR
          return serverAnswer(
            serverNow,
            serverNow + 15 * MINUTE,
            `jwt-${index}`,
          )
        },
      })

      await mint.mint()
      clock.now -= HOUR
      clock.wallShift -= HOUR
      clock.now += 16 * MINUTE

      expect(await mint.mint()).toMatchObject({
        status: 'ok',
        credential: { token: 'jwt-2' },
      })
      expect(sent).toHaveLength(2)
    })

    it('re-mints when the browser clock is corrected while the token body is loading', async () => {
      const { mint, sent } = setup({
        respond: (_, index) => {
          const serverNow = clock.now - clock.wallShift - HOUR
          const body = JSON.stringify(
            tokenBody(`jwt-${index}`, serverNow + 15 * MINUTE),
          )
          return new Response(
            new ReadableStream<Uint8Array>(
              {
                pull(controller) {
                  if (index === 1) {
                    clock.now -= HOUR
                    clock.wallShift -= HOUR
                  }
                  controller.enqueue(new TextEncoder().encode(body))
                  controller.close()
                },
              },
              { highWaterMark: 0 },
            ),
            {
              status: 200,
              headers: {
                'Content-Type': 'application/json',
                Date: new Date(serverNow).toUTCString(),
              },
            },
          )
        },
      })

      await mint.mint()
      clock.now += 16 * MINUTE

      expect(await mint.mint()).toMatchObject({
        status: 'ok',
        credential: { token: 'jwt-2' },
      })
      expect(sent).toHaveLength(2)
    })

    it('drops the uncertain token but lifts the backoff on time when the clock is corrected during a 429', async () => {
      const { mint, sent } = setup({
        respond: (request, index) => {
          const serverNow = clock.now - clock.wallShift - HOUR
          const date = { Date: new Date(serverNow).toUTCString() }
          return request.headers['x-comfy-workspace-id'] === 'ws-b' &&
            index === 2
            ? json(
                429,
                { code: 'rate_limited', message: 'x' },
                {
                  ...date,
                  'Retry-After': '30',
                },
              )
            : json(
                200,
                tokenBody(`jwt-${index}`, serverNow + 15 * MINUTE),
                date,
              )
        },
      })

      await mint.mint('ws-a')
      clock.now += MINUTE
      await mint.mint('ws-b')
      clock.now -= HOUR
      clock.wallShift -= HOUR

      expect(await mint.mint('ws-a')).toMatchObject({
        code: 'SESSION_UNAVAILABLE',
        httpStatus: 429,
      })
      clock.now += 31_000
      expect(await mint.mint('ws-b')).toMatchObject({
        status: 'ok',
        credential: { token: 'jwt-3' },
      })
      expect(await mint.mint('ws-a')).toMatchObject({
        status: 'ok',
        credential: { token: 'jwt-4' },
      })
      expect(sent).toHaveLength(4)
    })

    it('re-mints after a sleep that paused the monotonic clock', async () => {
      const { mint, sent } = setup()

      await mint.mint()
      clock.now += 30 * MINUTE
      clock.wallShift += 30 * MINUTE

      expect(await mint.mint()).toMatchObject({
        status: 'ok',
        credential: { token: 'jwt-2' },
      })
      expect(sent).toHaveLength(2)
    })

    it('re-mints after a sleep followed by a clock correction', async () => {
      const FAST = 5 * MINUTE
      const { mint, sent } = setup({
        respond: (_, index) => {
          const serverNow = clock.now - clock.wallShift - FAST
          return serverAnswer(
            serverNow,
            serverNow + 15 * MINUTE,
            `jwt-${index}`,
          )
        },
      })

      await mint.mint()
      clock.now += 16 * MINUTE
      clock.wallShift += 16 * MINUTE
      clock.now -= FAST
      clock.wallShift -= FAST

      expect(await mint.mint()).toMatchObject({
        status: 'ok',
        credential: { token: 'jwt-2' },
      })
      expect(sent).toHaveLength(2)
    })

    it('refuses a token the server already let expire even when the slow browser would call it fresh', async () => {
      const { mint } = setup({
        respond: () => {
          const serverNow = clock.now + HOUR
          return serverAnswer(serverNow, serverNow - MINUTE)
        },
      })

      expect(await mint.mint()).toMatchObject({ code: 'SESSION_UNAVAILABLE' })
    })
  })

  it('does not cache failures', async () => {
    const statuses = [503, 200]
    const { mint, sent } = setup({
      respond: (_, index) =>
        statuses[index - 1] === 200
          ? json(200, tokenBody('jwt-ok', clock.now + 15 * MINUTE))
          : json(503, {}),
    })

    const first = await mint.mint()
    const second = await mint.mint()

    expect([first.status, second.status]).toEqual(['error', 'ok'])
    expect(sent).toHaveLength(2)
  })

  it('drops cached tokens when the session is dead', async () => {
    const { mint, sent } = setup({
      respond: (_, index) =>
        index === 2
          ? json(401, { code: 'session_revoked', message: 'x' })
          : json(200, tokenBody(`jwt-${index}`, clock.now + 15 * MINUTE)),
    })

    await mint.mint()
    await mint.mint('ws-1')
    const personal = await mint.getWorkspaceToken()

    expect(personal).toBe('jwt-3')
    expect(sent).toHaveLength(3)
  })

  it('remint replaces a fresh cached token and keeps the other workspaces', async () => {
    const { mint, sent } = setup()

    await mint.mint()
    await mint.mint('ws-1')
    const reminted = await mint.remint()
    const afterwards = await Promise.all([
      mint.getWorkspaceToken(),
      mint.getWorkspaceToken('ws-1'),
    ])

    expect(reminted).toMatchObject({ credential: { token: 'jwt-3' } })
    expect(afterwards).toEqual(['jwt-3', 'jwt-2'])
    expect(sent).toHaveLength(3)
  })

  it('shares one request among concurrent remints', async () => {
    const { mint, sent } = setup()
    await mint.mint()

    const reminted = await Promise.all([mint.remint(), mint.remint()])

    expect(reminted).toMatchObject([
      { credential: { token: 'jwt-2' } },
      { credential: { token: 'jwt-2' } },
    ])
    expect(sent).toHaveLength(2)
  })

  it('honours Retry-After on 429 before asking again', async () => {
    const { mint, sent } = setup({
      respond: (_, index) =>
        index === 1
          ? json(
              429,
              { code: 'rate_limited', message: 'x' },
              { 'Retry-After': '30' },
            )
          : json(200, tokenBody('jwt-ok', clock.now + 15 * MINUTE)),
    })

    const limited = await mint.mint()
    clock.now = T0 + 29_000
    const stillLimited = await mint.mint('ws-1')
    clock.now = T0 + 30_000
    const recovered = await mint.mint()

    expect(limited).toMatchObject({
      code: 'SESSION_UNAVAILABLE',
      httpStatus: 429,
      retryAfterMs: 30_000,
    })
    expect(stillLimited).toBe(limited)
    expect(recovered.status).toBe('ok')
    expect(sent).toHaveLength(2)
  })

  it.for([
    {
      name: 'an HTTP-date',
      header: new Date(T0 + 45_000).toUTCString(),
      waitMs: 45_000,
    },
    { name: 'a delay past the cap', header: '86400', waitMs: 10 * MINUTE },
    {
      name: 'a date already past',
      header: new Date(T0 - 1000).toUTCString(),
      waitMs: undefined,
    },
  ])('reads Retry-After given as $name', async ({ header, waitMs }) => {
    const { mint } = setup({
      respond: () =>
        json(
          429,
          { code: 'rate_limited', message: 'x' },
          { 'Retry-After': header },
        ),
    })

    const limited = await mint.mint()

    expect(limited).toMatchObject({
      code: 'SESSION_UNAVAILABLE',
      httpStatus: 429,
    })
    expect(limited.status === 'error' && limited.retryAfterMs).toBe(
      waitMs ?? undefined,
    )
  })

  it.for([
    { name: 'an hour fast', browserAheadMs: 60 * MINUTE },
    { name: 'an hour slow', browserAheadMs: -60 * MINUTE },
  ])(
    'waits the HTTP-date Retry-After on the server clock when the browser runs $name',
    async ({ browserAheadMs }) => {
      const serverNow = T0 - browserAheadMs
      const { mint } = setup({
        respond: () =>
          json(
            429,
            { code: 'rate_limited', message: 'x' },
            {
              Date: new Date(serverNow).toUTCString(),
              'Retry-After': new Date(serverNow + 45_000).toUTCString(),
            },
          ),
      })

      const limited = await mint.mint()

      expect(limited.status === 'error' && limited.retryAfterMs).toBe(45_000)
    },
  )

  it('counts a slow 429 body against the HTTP-date Retry-After', async () => {
    const { mint } = setup({
      respond: () =>
        new Response(
          new ReadableStream<Uint8Array>(
            {
              pull(controller) {
                clock.now += 10_000
                controller.enqueue(
                  new TextEncoder().encode(
                    JSON.stringify({ code: 'rate_limited', message: 'x' }),
                  ),
                )
                controller.close()
              },
            },
            { highWaterMark: 0 },
          ),
          {
            status: 429,
            headers: {
              'Content-Type': 'application/json',
              Date: new Date(T0).toUTCString(),
              'Retry-After': new Date(T0 + 45_000).toUTCString(),
            },
          },
        ),
    })

    const limited = await mint.mint()

    expect(limited.status === 'error' && limited.retryAfterMs).toBe(35_000)
  })

  it('rejects getWorkspaceToken with the coded failure', async () => {
    const { mint } = setup({
      respond: () => json(403, { code: 'csrf_invalid', message: 'x' }),
    })

    const pending = mint.getWorkspaceToken()

    await expect(pending).rejects.toBeInstanceOf(SessionTokenError)
    await expect(pending).rejects.toMatchObject({
      failure: { code: 'CSRF_STALE', httpStatus: 403 },
    })
  })

  it('feeds the request authorizer a Bearer token for resource calls', async () => {
    const session = sessionFor('user-1')
    const { mint } = setup()
    const authorize = createRequestAuthorizer({
      getWorkspaceToken: mint.getWorkspaceToken,
    })

    const authorization = await authorize(
      { kind: 'session', session },
      { target: 'resource', method: 'GET', workspaceId: 'ws-1' },
    )

    expect(authorization).toEqual({
      headers: { Authorization: 'Bearer jwt-1' },
    })
  })

  it('returns the minted credential for the session user', async () => {
    const { mint } = setup()

    const result: SessionTokenResult = await mint.mint()

    expect(result).toMatchObject({
      status: 'ok',
      credential: {
        token: 'jwt-1',
        uid: 'user-1',
        expiresAt: T0 + 15 * MINUTE,
        role: 'owner',
      },
    })
  })
})
