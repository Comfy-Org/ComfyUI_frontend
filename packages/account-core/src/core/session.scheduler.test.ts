import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  EXCHANGE_URL,
  NINETY_MINUTES_MS,
  jsonResponse,
  manualIdentity,
  memoryStorage,
  mintBody,
  mintResponse,
  testUser,
} from './__fixtures__/sessionFakes'
import { DEFAULT_BUFFER_MS } from './refreshScheduler'
import type {
  AccountCredential,
  AccountIdentity,
  CrossTabRefreshPort,
  ScheduledRefreshReport,
  SessionClientOptions,
  SessionSnapshot,
} from './session'
import { createSessionClient } from './session'

const SIXTY_DAYS_MS = 60 * 24 * 60 * 60 * 1000
const LONGEST_TIMER_DELAY_MS = 2_147_483_647

function makeClient(
  overrides: Partial<SessionClientOptions> = {},
  identity?: AccountIdentity,
) {
  return createSessionClient(
    {
      exchangeUrl: EXCHANGE_URL,
      storage: memoryStorage(),
      refreshScheduler: {},
      ...overrides,
    },
    identity,
  )
}

beforeEach(() => {
  vi.useFakeTimers()
})

describe('opt-in refresh scheduler', () => {
  it('arms a refresh at expiry minus the buffer and re-mints through the same snapshot', async () => {
    let minted = 0
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      mintResponse(`jwt-${(minted += 1)}`),
    )
    const identity = manualIdentity()
    const client = makeClient({ fetchImpl }, identity.port)

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })

    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10,
    )

    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(
      client.getToken(),
      'the scheduled re-mint must publish through the same snapshot the host already watches',
    ).toBe('jwt-2')
  })

  it('retries a transient scheduled failure with capped backoff', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => mintResponse('jwt-1'))
      .mockImplementationOnce(async () => new Response('{}', { status: 503 }))
      .mockImplementationOnce(async () => new Response('{}', { status: 503 }))
      .mockImplementationOnce(async () => mintResponse('jwt-2'))
    const identity = manualIdentity()
    const client = makeClient({ fetchImpl }, identity.port)

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })

    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10,
    )
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5000 + 10)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(10_000 + 10)
    expect(fetchImpl).toHaveBeenCalledTimes(4)
    expect(client.getToken()).toBe('jwt-2')
  })

  it('gives up after max retries, keeps the token to its expiry, then fails closed', async () => {
    const outcomes: string[] = []
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => mintResponse('jwt-1'))
      .mockImplementation(async () => new Response('{}', { status: 503 }))
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: {
          onScheduledOutcome: (report) => outcomes.push(report.outcome),
        },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })

    // The refresh point, then the three retries (5 s, 10 s, 20 s).
    await vi.advanceTimersByTimeAsync(NINETY_MINUTES_MS - DEFAULT_BUFFER_MS)
    await vi.advanceTimersByTimeAsync(35_000 + 10)
    expect(
      fetchImpl,
      'one scheduled attempt plus three capped retries, then the chain must stop',
    ).toHaveBeenCalledTimes(5)
    expect(
      client.getToken(),
      'a still-valid token keeps serving while there is time on it',
    ).toBe('jwt-1')

    await vi.advanceTimersByTimeAsync(DEFAULT_BUFFER_MS)

    expect(
      client.getToken(),
      'an expired token with a dead scheduler must never stay in circulation',
    ).toBeUndefined()
    expect(client.getSnapshot().phase).toBe('error')
    expect(outcomes.at(-1)).toBe('expired')
    expect(fetchImpl).toHaveBeenCalledTimes(5)
  })

  it('never arms a refresh tighter than one retry interval', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            token: 'short-jwt',
            permissions: [],
            // Already inside the buffer: a zero delay would loop the mint.
            expires_at: new Date(Date.now() + 60_000).toISOString(),
            user_id: 'uid-1',
            workspace: { id: 'ws-1', name: 'Personal', type: 'personal' },
            role: 'owner',
          }),
          { status: 200 },
        ),
    )
    const identity = manualIdentity()
    const client = makeClient({ fetchImpl }, identity.port)

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('short-jwt')
    })
    await vi.advanceTimersByTimeAsync(4_000)

    expect(fetchImpl, 'no re-mint before the floor').toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1_100)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('does not re-mint in a loop when the expiry is beyond the longest timer delay', async () => {
    const expires_at = new Date(Date.now() + SIXTY_DAYS_MS).toISOString()
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, mintBody({ token: 'long-jwt', expires_at })),
    )
    const identity = manualIdentity()
    const client = makeClient({ fetchImpl }, identity.port)

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('long-jwt')
    })
    await vi.advanceTimersByTimeAsync(1000)

    expect(fetchImpl).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(LONGEST_TIMER_DELAY_MS)

    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('keeps a long-lived token until its expiry after retries are exhausted', async () => {
    const outcomes: string[] = []
    const expiresAt = Date.now() + SIXTY_DAYS_MS
    const expires_at = new Date(expiresAt).toISOString()
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () =>
        jsonResponse(200, mintBody({ token: 'long-jwt', expires_at })),
      )
      .mockImplementation(async () => new Response('{}', { status: 503 }))
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: {
          onScheduledOutcome: (report) => outcomes.push(report.outcome),
        },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('long-jwt')
    })
    await vi.advanceTimersByTimeAsync(expiresAt - Date.now() - 1000)

    expect(outcomes.at(-1)).toBe('retries_exhausted')
    expect(client.getToken()).toBe('long-jwt')

    await vi.advanceTimersByTimeAsync(1000)

    expect(outcomes.at(-1)).toBe('expired')
    expect(client.getSnapshot().phase).toBe('error')
  })

  it('stops scheduling on sign-out', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => mintResponse('jwt-1'))
    const identity = manualIdentity()
    const client = makeClient({ fetchImpl }, identity.port)

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })
    identity.fire(null)

    await vi.advanceTimersByTimeAsync(NINETY_MINUTES_MS * 10)

    expect(
      fetchImpl,
      'a signed-out client re-minting on a timer would resurrect a dead session',
    ).toHaveBeenCalledOnce()
  })

  it('stops the chain on a permanent scheduled failure', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => mintResponse('jwt-1'))
      .mockImplementation(async () => new Response('{}', { status: 401 }))
    const identity = manualIdentity()
    const client = makeClient({ fetchImpl }, identity.port)

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })

    await vi.advanceTimersByTimeAsync(NINETY_MINUTES_MS * 10)

    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(
      client.getSnapshot().phase,
      'the host observes the permanent failure through the snapshot, not a retry storm',
    ).toBe('error')
  })

  it('stops the armed scheduler when a caller-initiated remint fails permanently', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => mintResponse('jwt-1'))
      .mockImplementationOnce(async () => new Response('{}', { status: 401 }))
      .mockImplementation(async () => mintResponse('jwt-resurrected'))
    const identity = manualIdentity()
    const client = makeClient({ fetchImpl }, identity.port)

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })

    const failed = await client.remint(testUser())
    expect(failed?.status).toBe('error')
    expect(client.getToken()).toBeUndefined()

    await vi.advanceTimersByTimeAsync(NINETY_MINUTES_MS * 10)

    expect(
      fetchImpl,
      'the old refresh timer must not resurrect a permanently-failed session',
    ).toHaveBeenCalledTimes(2)
    expect(client.getToken()).toBeUndefined()
  })

  it('fails closed when a scheduled refresh returns a workspace other than the target', async () => {
    const workspaceResponse = (token: string, wsId: string) =>
      new Response(
        JSON.stringify({
          token,
          permissions: ['workspace:read'],
          expires_at: new Date(Date.now() + NINETY_MINUTES_MS).toISOString(),
          user_id: 'uid-1',
          workspace: { id: wsId, name: 'Team', type: 'team' },
          role: 'member',
        }),
        { status: 200 },
      )
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () =>
        workspaceResponse('jwt-team', 'ws-team'),
      )
      .mockImplementation(async () =>
        workspaceResponse('jwt-wrong', 'ws-other'),
      )
    const identity = manualIdentity()
    const client = makeClient({ fetchImpl, autoMint: false }, identity.port)
    const user = testUser()

    identity.fire(user)
    await client.ensureFresh(user, { workspaceId: 'ws-team' })
    expect(client.getToken()).toBe('jwt-team')

    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10,
    )

    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(
      client.getToken(),
      'a scheduled 200 for the wrong workspace must not be committed under the target',
    ).toBeUndefined()
    expect(client.getSnapshot().phase).toBe('error')
  })

  it('reports each scheduled outcome to the host hook, and only scheduled ones', async () => {
    const reported: ScheduledRefreshReport[] = []
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => mintResponse('jwt-1'))
      .mockImplementationOnce(async () => new Response('{}', { status: 503 }))
      .mockImplementationOnce(async () => mintResponse('jwt-2'))
      .mockImplementation(async () => new Response('{}', { status: 503 }))
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: {
          onScheduledOutcome: (report) => reported.push(report),
        },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })
    expect(
      reported,
      'the login mint is not a scheduled refresh; cloud does not track it',
    ).toEqual([])

    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10,
    )
    expect(reported).toEqual([{ outcome: 'retry_scheduled' }])
    await vi.advanceTimersByTimeAsync(5000 + 10)
    expect(reported).toEqual([
      { outcome: 'retry_scheduled' },
      { outcome: 'succeeded' },
    ])

    await vi.advanceTimersByTimeAsync(NINETY_MINUTES_MS * 10)
    expect(reported).toEqual([
      { outcome: 'retry_scheduled' },
      { outcome: 'succeeded' },
      { outcome: 'retry_scheduled' },
      { outcome: 'retry_scheduled' },
      { outcome: 'retry_scheduled' },
      { outcome: 'retries_exhausted' },
      {
        outcome: 'expired',
        failure: { status: 'error', code: 'TOKEN_EXCHANGE_FAILED' },
      },
    ])
  })

  it('hands the committed failure to the host hook with a permanent outcome', async () => {
    const reported: ScheduledRefreshReport[] = []
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => mintResponse('jwt-1'))
      .mockImplementation(async () => new Response('{}', { status: 403 }))
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: {
          onScheduledOutcome: (report) => reported.push(report),
        },
      },
      identity.port,
    )
    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })

    await vi.advanceTimersByTimeAsync(NINETY_MINUTES_MS)

    expect(reported.at(-1)).toEqual({
      outcome: 'permanent_failure',
      failure: { status: 'error', code: 'ACCESS_DENIED', httpStatus: 403 },
    })
  })

  it('reports a scheduled success as one tagged object with no failure', async () => {
    const reported: ScheduledRefreshReport[] = []
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => mintResponse('jwt-1'))
      .mockImplementation(async () => mintResponse('jwt-2'))
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: {
          onScheduledOutcome: (report) => reported.push(report),
        },
      },
      identity.port,
    )
    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })

    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10,
    )

    expect(
      reported.at(-1),
      'the hook receives one tagged object, and a success carries no failure',
    ).toEqual({ outcome: 'succeeded' })
  })

  it('cannot represent an outcome paired with the wrong failure payload', () => {
    const permanentFailure: ScheduledRefreshReport = {
      outcome: 'permanent_failure',
      failure: { status: 'error', code: 'ACCESS_DENIED' },
    }
    // @ts-expect-error a permanent failure must carry its failure payload
    const missingFailure: ScheduledRefreshReport = {
      outcome: 'permanent_failure',
    }
    const successWithFailure: ScheduledRefreshReport = {
      outcome: 'succeeded',
      // @ts-expect-error a success cannot carry a failure payload
      failure: { status: 'error', code: 'ACCESS_DENIED' },
    }

    expect(
      [
        permanentFailure.failure.code,
        missingFailure.outcome,
        successWithFailure.outcome,
      ],
      'the two @ts-expect-error directives above are the real coverage; this only keeps the constructed values referenced',
    ).toEqual(['ACCESS_DENIED', 'permanent_failure', 'succeeded'])
  })

  it('rejects a success carrying a failure that reaches the contract through a variable', () => {
    const builtElsewhere = {
      outcome: 'succeeded' as const,
      failure: { status: 'error' as const, code: 'ACCESS_DENIED' as const },
    }
    // @ts-expect-error a success cannot carry a failure payload
    const laundered: ScheduledRefreshReport = builtElsewhere

    expect(
      laundered.outcome,
      'the @ts-expect-error above is the coverage, and only failure?: never earns it; excess-property checking accepts an invalid report once it is no longer a fresh object literal',
    ).toBe('succeeded')
  })

  it('reports a permanent scheduled failure to the host hook', async () => {
    const outcomes: string[] = []
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => mintResponse('jwt-1'))
      .mockImplementation(async () => new Response('{}', { status: 401 }))
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: {
          onScheduledOutcome: (report) => outcomes.push(report.outcome),
        },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })
    await vi.advanceTimersByTimeAsync(NINETY_MINUTES_MS * 10)

    expect(outcomes).toEqual(['permanent_failure'])
  })

  it('re-mints with the target that produced the credential', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            token: 'jwt-team',
            permissions: ['workspace:read'],
            expires_at: new Date(Date.now() + NINETY_MINUTES_MS).toISOString(),
            user_id: 'uid-1',
            workspace: { id: 'ws-team', name: 'Team', type: 'team' },
            role: 'member',
          }),
          { status: 200 },
        ),
    )
    const identity = manualIdentity()
    const client = makeClient({ fetchImpl, autoMint: false }, identity.port)
    const user = testUser()

    identity.fire(user)
    await client.ensureFresh(user, { workspaceId: 'ws-team' })
    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10,
    )

    const [, scheduledInit] = fetchImpl.mock.calls[1]
    expect(
      scheduledInit?.body,
      'refreshing a team session with the personal default would silently switch workspaces',
    ).toBe(JSON.stringify({ workspace_id: 'ws-team' }))
  })

  it('never lets a stale scheduled refresh revert a workspace switch', async () => {
    let releaseScheduled!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => mintResponse('jwt-personal'))
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (releaseScheduled = resolve)),
      )
      .mockImplementationOnce(
        async () =>
          new Response(
            JSON.stringify({
              token: 'jwt-team',
              permissions: ['workspace:read'],
              expires_at: new Date(
                Date.now() + NINETY_MINUTES_MS,
              ).toISOString(),
              user_id: 'uid-1',
              workspace: { id: 'ws-team', name: 'Team', type: 'team' },
              role: 'member',
            }),
            { status: 200 },
          ),
      )
    const identity = manualIdentity()
    const client = makeClient({ fetchImpl }, identity.port)
    const user = testUser()

    identity.fire(user)
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-personal')
    })

    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10,
    )
    const switched = await client.remint(user, { workspaceId: 'ws-team' })
    expect(switched?.status).toBe('ok')

    releaseScheduled(mintResponse('jwt-stale-personal'))
    await vi.advanceTimersByTimeAsync(0)

    expect(
      client.getToken(),
      'a scheduled personal refresh resolving after a workspace switch must not silently revert it',
    ).toBe('jwt-team')
    const snapshot = client.getSnapshot()
    expect(
      snapshot.phase === 'authenticated' && snapshot.session.workspace.id,
    ).toBe('ws-team')
  })

  it('arms nothing without the opt-in', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => mintResponse('jwt-1'))
    const identity = manualIdentity()
    const client = makeClient(
      { fetchImpl, refreshScheduler: undefined },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })

    await vi.advanceTimersByTimeAsync(NINETY_MINUTES_MS * 10)

    expect(
      fetchImpl,
      'valid-on-read hosts opted into no timers',
    ).toHaveBeenCalledOnce()
  })

  it('does not republish when a reactive caller joins a mint the scheduler already committed', async () => {
    let releaseScheduled!: (response: Response) => void
    let minted = 0
    const fetchImpl = vi.fn<typeof fetch>(() => {
      minted += 1
      return minted === 1
        ? Promise.resolve(mintResponse('jwt-1'))
        : new Promise<Response>((resolve) => (releaseScheduled = resolve))
    })
    const identity = manualIdentity()
    const client = makeClient({ fetchImpl }, identity.port)
    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })

    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10,
    )
    await vi.waitFor(() => {
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    })

    const joiner = client.ensureFresh(testUser(), {})

    let authenticatedJwt2 = 0
    const unsubscribe = client.subscribe((snapshot) => {
      if (
        snapshot.phase === 'authenticated' &&
        snapshot.session.token === 'jwt-2'
      ) {
        authenticatedJwt2 += 1
      }
    })

    releaseScheduled(mintResponse('jwt-2'))
    const joined = await joiner
    unsubscribe()

    expect(
      joined,
      'a joiner resolves to the committed session, not undefined, after the scheduler mints it',
    ).toMatchObject({ status: 'ok', session: { token: 'jwt-2' } })
    expect(
      authenticatedJwt2,
      'one mint has a single commit owner; a joiner returns the committed result without republishing it',
    ).toBe(1)
  })
})

function fakeCrossTabPort() {
  const leadershipRequests: Array<{
    key: string
    onAcquired: () => void
    abandoned: boolean
  }> = []
  let feed: ((message: unknown) => void) | undefined
  const stopFeed = vi.fn()
  const published: AccountCredential[] = []
  const keys: string[] = []
  const port: CrossTabRefreshPort = {
    requestLeadership: (key, onAcquired) => {
      const request = { key, onAcquired, abandoned: false }
      leadershipRequests.push(request)
      keys.push(key)
      return () => {
        request.abandoned = true
      }
    },
    publishCredential: (_key, credential) => {
      published.push(credential)
    },
    onCredential: (_key, callback) => {
      feed = callback
      return stopFeed
    },
  }
  return {
    port,
    // Grants the latest request by default; pass an index to grant a
    // specific (possibly abandoned) one, as the real lock manager may.
    grantLeadership: (index?: number) =>
      leadershipRequests[index ?? leadershipRequests.length - 1]?.onAcquired(),
    receive: (message: unknown) => feed?.(message),
    leadershipRequests,
    published,
    keys,
    stopFeed,
  }
}

function publishedCredential(
  overrides: Partial<AccountCredential> = {},
): AccountCredential {
  return {
    token: 'jwt-from-leader',
    expiresAt: Date.now() + NINETY_MINUTES_MS,
    uid: 'uid-1',
    workspace: { id: 'ws-1', name: 'Personal', type: 'personal' },
    role: 'owner',
    permissions: ['workspace:read'],
    ...overrides,
  }
}

describe('cross-tab refresh coordination', () => {
  it('the leader refreshes on schedule and publishes the result', async () => {
    let minted = 0
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      mintResponse(`jwt-${(minted += 1)}`),
    )
    const tab = fakeCrossTabPort()
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: { crossTab: { port: tab.port } },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })
    tab.grantLeadership()

    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10,
    )

    expect(client.getToken()).toBe('jwt-2')
    expect(
      tab.published.map((credential) => credential.token),
      'every coordinated commit is published, so siblings adopt instead of minting their own',
    ).toEqual(['jwt-1', 'jwt-2'])
    expect(
      tab.keys[0],
      'the key must carry the SERVER-RESOLVED workspace: target-based keys collide across workspaces minted via the personal {} body',
    ).toBe('comfy-account-refresh:uid-1:ws-1')
  })

  it('a follower adopts the published credential instead of minting', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => mintResponse('jwt-own'))
    const tab = fakeCrossTabPort()
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: { crossTab: { port: tab.port } },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-own')
    })

    tab.receive(publishedCredential())
    expect(
      client.getToken(),
      'a fresher published credential replaces the token this tab minted',
    ).toBe('jwt-from-leader')

    await vi.advanceTimersByTimeAsync(NINETY_MINUTES_MS / 2)
    expect(
      fetchImpl,
      'an adopted credential re-arms the follower; no own mint before its refresh point',
    ).toHaveBeenCalledOnce()
  })

  it('a follower falls back to its own mint when the leader goes quiet', async () => {
    let minted = 0
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      mintResponse(`jwt-${(minted += 1)}`),
    )
    const tab = fakeCrossTabPort()
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: {
          crossTab: { port: tab.port, followerJitterMs: 10_000 },
        },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })

    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10_000 + 10,
    )

    expect(
      client.getToken(),
      'a quiet leader must never strand the follower on an expiring token',
    ).toBe('jwt-2')
    expect(
      tab.published.map((credential) => credential.token),
      'the fallback mint is published so the rest of a leaderless cohort adopts instead of stampeding',
    ).toEqual(['jwt-1', 'jwt-2'])
  })

  it('a follower does not re-mint in a loop when jitter would exceed the longest timer delay', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    const expires_at = new Date(Date.now() + SIXTY_DAYS_MS).toISOString()
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, mintBody({ token: 'long-jwt', expires_at })),
    )
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: { crossTab: { port: fakeCrossTabPort().port } },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('long-jwt')
    })
    await vi.advanceTimersByTimeAsync(1000)

    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it('a promoted follower retakes the schedule without jitter', async () => {
    let minted = 0
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      mintResponse(`jwt-${(minted += 1)}`),
    )
    vi.spyOn(Math, 'random').mockReturnValue(0.999)
    const tab = fakeCrossTabPort()
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: {
          crossTab: { port: tab.port, followerJitterMs: 60_000 },
        },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })

    tab.grantLeadership()
    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10,
    )

    expect(
      client.getToken(),
      'promotion must rearm at the refresh point, not the jittered fallback of the dead leader',
    ).toBe('jwt-2')
    expect(tab.published.map((credential) => credential.token)).toEqual([
      'jwt-1',
      'jwt-2',
    ])
  })

  it('a synchronously granted lease arms exactly one refresh chain', async () => {
    const outcomes: string[] = []
    let minted = 0
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      mintResponse(`jwt-${(minted += 1)}`),
    )
    // An uncontended real Web Lock is effectively a synchronous grant: the
    // onAcquired re-arm fires from inside armScheduledRefresh itself.
    const port: CrossTabRefreshPort = {
      requestLeadership: (_key, onAcquired) => {
        onAcquired()
        return vi.fn()
      },
      publishCredential: vi.fn(),
      onCredential: () => vi.fn(),
    }
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: {
          crossTab: { port },
          onScheduledOutcome: (report) => outcomes.push(report.outcome),
        },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })
    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10,
    )

    expect(client.getToken()).toBe('jwt-2')
    expect(
      outcomes,
      'a reentrant double-arm leaks a second timer and reports the one refresh twice',
    ).toEqual(['succeeded'])
  })

  it('ignores a leadership grant for an abandoned same-key request', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => mintResponse('jwt-1'))
    const tab = fakeCrossTabPort()
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: { crossTab: { port: tab.port } },
      },
      identity.port,
    )
    const user = testUser()

    identity.fire(user)
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })
    identity.fire(null)
    identity.fire(user)
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })
    expect(tab.leadershipRequests).toHaveLength(2)
    expect(tab.leadershipRequests[0].abandoned).toBe(true)

    tab.grantLeadership(0)
    tab.receive(
      publishedCredential({
        token: 'jwt-from-real-leader',
        expiresAt: Date.now() + NINETY_MINUTES_MS * 2,
      }),
    )

    expect(
      client.getToken(),
      'an abandoned request winning the grant race must not promote this tab into an adoption-deaf false leader',
    ).toBe('jwt-from-real-leader')
  })

  it('re-arms the refresh on promotion even after retries exhausted the timer', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => mintResponse('jwt-1'))
      .mockImplementationOnce(async () => new Response('{}', { status: 503 }))
      .mockImplementationOnce(async () => new Response('{}', { status: 503 }))
      .mockImplementationOnce(async () => new Response('{}', { status: 503 }))
      .mockImplementationOnce(async () => new Response('{}', { status: 503 }))
      .mockImplementation(async () => mintResponse('jwt-2'))
    const tab = fakeCrossTabPort()
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: { crossTab: { port: tab.port, followerJitterMs: 0 } },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })
    // The refresh point plus the three retries: the chain is dead, the
    // token still has minutes on it.
    await vi.advanceTimersByTimeAsync(NINETY_MINUTES_MS - DEFAULT_BUFFER_MS)
    await vi.advanceTimersByTimeAsync(35_000 + 10)
    expect(fetchImpl).toHaveBeenCalledTimes(5)
    expect(client.getToken()).toBe('jwt-1')

    tab.grantLeadership()
    // Re-armed at the floor, since the refresh point is already behind.
    await vi.advanceTimersByTimeAsync(5_000 + 10)

    expect(
      client.getToken(),
      'a promoted leader with a dead retry chain must retake the schedule, not sit refreshless and adoption-deaf',
    ).toBe('jwt-2')
    await vi.advanceTimersByTimeAsync(DEFAULT_BUFFER_MS)
    expect(
      client.getToken(),
      'the fresh credential cancels the pending clear-at-expiry of the old one',
    ).toBe('jwt-2')
  })

  it("an exhausted leader releases the lease, re-queues as a follower, and adopts a sibling's credential", async () => {
    const adopted: AccountCredential[] = []
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => mintResponse('jwt-1'))
      .mockImplementation(async () => new Response('{}', { status: 503 }))
    const tab = fakeCrossTabPort()
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: {
          crossTab: {
            port: tab.port,
            onCredentialAdopted: (credential) => adopted.push(credential),
          },
        },
      },
      identity.port,
    )
    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })
    tab.grantLeadership()
    await vi.advanceTimersByTimeAsync(NINETY_MINUTES_MS - DEFAULT_BUFFER_MS)
    await vi.advanceTimersByTimeAsync(35_000 + 10)
    expect(fetchImpl).toHaveBeenCalledTimes(5)

    expect(
      tab.leadershipRequests[0].abandoned,
      'a leader with a dead chain must not sit on the lease',
    ).toBe(true)
    expect(
      tab.leadershipRequests.length,
      'and must queue again so it can be promoted back if nobody else leads',
    ).toBe(2)

    tab.receive(publishedCredential({ token: 'jwt-from-sibling' }))
    expect(
      client.getToken(),
      'the sibling that took the lease refreshes for everyone, this tab included',
    ).toBe('jwt-from-sibling')
    expect(adopted.map((credential) => credential.token)).toEqual([
      'jwt-from-sibling',
    ])
  })

  it('fails closed at expiry even when the lock manager regrants the same tab after every exhausted chain', async () => {
    const outcomes: string[] = []
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => mintResponse('jwt-1'))
      .mockImplementation(async () => new Response('{}', { status: 503 }))
    // A single tab: every leadership request is granted at once, so an
    // exhausted chain that yields the lease gets it straight back.
    const port: CrossTabRefreshPort = {
      requestLeadership: (_key, onAcquired) => {
        onAcquired()
        return () => undefined
      },
      publishCredential: () => undefined,
      onCredential: () => () => undefined,
    }
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: {
          crossTab: { port },
          onScheduledOutcome: (report) => outcomes.push(report.outcome),
        },
      },
      identity.port,
    )
    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })

    await vi.advanceTimersByTimeAsync(NINETY_MINUTES_MS + 60_000)

    expect(
      client.getToken(),
      'a regrant re-arms the refresh; it must never cancel the hard expiry',
    ).toBeUndefined()
    expect(outcomes).toContain('expired')
    const callsAtExpiry = fetchImpl.mock.calls.length
    await vi.advanceTimersByTimeAsync(NINETY_MINUTES_MS)
    expect(
      fetchImpl.mock.calls.length,
      'no chain keeps hammering the exchange after the credential is gone',
    ).toBe(callsAtExpiry)
  })

  it('tells the host when a credential was adopted, since the tab did not rotate it itself', async () => {
    const adopted: string[] = []
    const fetchImpl = vi.fn<typeof fetch>(async () => mintResponse('jwt-own'))
    const tab = fakeCrossTabPort()
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: {
          crossTab: {
            port: tab.port,
            onCredentialAdopted: (credential) => adopted.push(credential.token),
          },
        },
      },
      identity.port,
    )
    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-own')
    })

    tab.receive(publishedCredential())

    expect(adopted).toEqual(['jwt-from-leader'])
  })

  it('never adopts a credential minted for a different workspace', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            token: 'jwt-team',
            permissions: ['workspace:read'],
            expires_at: new Date(Date.now() + NINETY_MINUTES_MS).toISOString(),
            user_id: 'uid-1',
            workspace: { id: 'ws-team', name: 'Team', type: 'team' },
            role: 'member',
          }),
          { status: 200 },
        ),
    )
    const tab = fakeCrossTabPort()
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: { crossTab: { port: tab.port } },
        autoMint: false,
      },
      identity.port,
    )
    const user = testUser()
    identity.fire(user)
    await client.ensureFresh(user, { workspaceId: 'ws-team' })
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-team')
    })

    tab.receive(
      publishedCredential({
        token: 'jwt-cross-workspace',
        expiresAt: Date.now() + NINETY_MINUTES_MS * 2,
      }),
    )

    expect(
      client.getToken(),
      'a published credential scoped to another workspace must never switch this tab',
    ).toBe('jwt-team')
    const snapshot = client.getSnapshot()
    expect(
      snapshot.phase === 'authenticated' && snapshot.session.workspace.id,
    ).toBe('ws-team')
  })

  it('the leader publishes a reactive re-mint, not only scheduled ones', async () => {
    let minted = 0
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      mintResponse(`jwt-${(minted += 1)}`),
    )
    const tab = fakeCrossTabPort()
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: { crossTab: { port: tab.port } },
      },
      identity.port,
    )
    const user = testUser()

    identity.fire(user)
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })
    tab.grantLeadership()

    await client.remint(user, {})

    expect(
      tab.published.map((credential) => credential.token),
      'a 401-driven re-mint rotates the token; siblings left unpublished keep serving the rotated-out one',
    ).toEqual(['jwt-1', 'jwt-2'])
  })

  it('never adopts a credential for another user or a malformed message', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => mintResponse('jwt-own'))
    const tab = fakeCrossTabPort()
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: { crossTab: { port: tab.port } },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-own')
    })

    tab.receive(publishedCredential({ uid: 'someone-else' }))
    tab.receive({ token: 'garbage' })
    tab.receive('not even an object')

    expect(
      client.getToken(),
      'the broadcast crosses a serialization boundary; only a valid same-user credential commits',
    ).toBe('jwt-own')
  })

  it('an adopted credential supersedes the in-flight own mint', async () => {
    let releaseOwn!: (response: Response) => void
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => mintResponse('jwt-1'))
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (releaseOwn = resolve)),
      )
    const tab = fakeCrossTabPort()
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: {
          crossTab: { port: tab.port, followerJitterMs: 10_000 },
        },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-1')
    })

    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10_000 + 10,
    )
    tab.receive(publishedCredential())
    releaseOwn(mintResponse('jwt-own-late'))
    await vi.advanceTimersByTimeAsync(0)

    expect(
      client.getToken(),
      'a late own mint resolving after an adoption must not overwrite it',
    ).toBe('jwt-from-leader')
  })

  it('never adopts a broadcast credential with a non-finite expiry', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => mintResponse('jwt-own'))
    const tab = fakeCrossTabPort()
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: { crossTab: { port: tab.port } },
      },
      identity.port,
    )

    identity.fire(testUser())
    await vi.waitFor(() => {
      expect(client.getToken()).toBe('jwt-own')
    })

    tab.receive(
      publishedCredential({
        token: 'jwt-immortal',
        expiresAt: Number.POSITIVE_INFINITY,
      }),
    )

    expect(
      client.getToken(),
      'a non-finite expiry can never lapse; a broadcast carrying one must never replace a good credential',
    ).toBe('jwt-own')
  })

  it('a committed mint survives a throwing credential publish and still reaches subscribers', async () => {
    let minted = 0
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      mintResponse(`jwt-${(minted += 1)}`),
    )
    const port: CrossTabRefreshPort = {
      requestLeadership: (_key, onAcquired) => {
        onAcquired()
        return vi.fn()
      },
      publishCredential: () => {
        throw new Error('postMessage failed')
      },
      onCredential: () => vi.fn(),
    }
    const snapshots: SessionSnapshot[] = []
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: { crossTab: { port } },
        autoMint: false,
      },
      identity.port,
    )
    client.subscribe((snapshot) => snapshots.push(snapshot))

    identity.fire(testUser())

    await expect(
      client.ensureFresh(),
      'a failing sibling publish must not reject a mint whose credential already committed',
    ).resolves.toMatchObject({ status: 'ok' })
    expect(
      snapshots.at(-1),
      'the committed credential must still reach subscribers after the publish throws',
    ).toMatchObject({ phase: 'authenticated', session: { token: 'jwt-1' } })

    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10,
    )
    expect(
      client.getToken(),
      'the scheduler keeps rotating despite the throwing publish port',
    ).toBe('jwt-2')
  })

  it('a committed mint survives a throwing coordination setup and degrades to per-tab scheduling', async () => {
    let minted = 0
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      mintResponse(`jwt-${(minted += 1)}`),
    )
    const stopCredentialFeed = vi.fn()
    const port: CrossTabRefreshPort = {
      requestLeadership: () => {
        throw new Error('locks.request threw')
      },
      publishCredential: vi.fn(),
      onCredential: () => stopCredentialFeed,
    }
    const snapshots: SessionSnapshot[] = []
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: { crossTab: { port } },
        autoMint: false,
      },
      identity.port,
    )
    client.subscribe((snapshot) => snapshots.push(snapshot))

    identity.fire(testUser())

    await expect(
      client.ensureFresh(),
      'a throwing leadership request must not reject a mint whose credential already committed',
    ).resolves.toMatchObject({ status: 'ok' })
    expect(
      stopCredentialFeed,
      'setup-failure teardown must remove the listener it installed before the throw',
    ).toHaveBeenCalled()
    expect(
      snapshots.at(-1),
      'the committed credential must still reach subscribers after coordination setup throws',
    ).toMatchObject({ phase: 'authenticated', session: { token: 'jwt-1' } })

    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10,
    )
    expect(
      client.getToken(),
      'a failed coordination setup degrades this tab to per-tab scheduling and keeps rotating',
    ).toBe('jwt-2')
  })

  it('a throwing cleanup callback during setup-failure teardown still degrades to per-tab scheduling', async () => {
    let minted = 0
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      mintResponse(`jwt-${(minted += 1)}`),
    )
    const stopCredentialFeed = vi.fn(() => {
      throw new Error('removeEventListener threw')
    })
    const port: CrossTabRefreshPort = {
      requestLeadership: () => {
        throw new Error('locks.request threw')
      },
      publishCredential: vi.fn(),
      onCredential: () => stopCredentialFeed,
    }
    const identity = manualIdentity()
    const client = makeClient(
      {
        fetchImpl,
        refreshScheduler: { crossTab: { port } },
        autoMint: false,
      },
      identity.port,
    )

    identity.fire(testUser())

    await expect(
      client.ensureFresh(),
      'a throwing cleanup callback must not abort the standalone fallback',
    ).resolves.toMatchObject({ status: 'ok' })
    expect(
      stopCredentialFeed,
      'setup-failure teardown still runs the listener disposer even when it throws',
    ).toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(
      NINETY_MINUTES_MS - DEFAULT_BUFFER_MS + 10,
    )
    expect(
      client.getToken(),
      'an isolated disposer throw still leaves this tab leading its own schedule',
    ).toBe('jwt-2')
  })
})
