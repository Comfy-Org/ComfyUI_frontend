import { assert, describe, expect, it, vi } from 'vitest'

import type { FakeWebSessionEndpoint, FakeWebSessionState } from '#/testing'
import { createFakeWebSessionEndpoint, fakeWebSessionUser } from '#/testing'
import { deferred } from './__fixtures__/sessionFakes'
import type {
  CrossTabRefreshPort,
  WebSession,
  WebSessionResult
} from './sessionContracts'
import type {
  RememberedLogin,
  ScheduleRetry,
  VisibilityPort,
  WebSessionBootstrapEvent,
  WebSessionIdentity,
  WebSessionIdentityOptions,
  WebSessionIdentityState,
  WebSessionIdentityTransition,
  WebSessionSharedMessage
} from './webSessionIdentity'
import {
  createWebSessionIdentity,
  transitionWebSessionIdentity
} from './webSessionIdentity'

const API = 'https://cloud.example/api'
const ORIGIN = 'https://www.comfy.example'
const HEARTBEAT_MS = 10 * 60 * 1000
const USER_1 = fakeWebSessionUser({ id: 'user-1' })
const USER_2 = fakeWebSessionUser({ id: 'user-2', email: 'user-2@example.com' })
const PROOF_TIMEOUT_MS = 15_000

type AccountChange = Parameters<
  NonNullable<WebSessionIdentityOptions['onAccountChanged']>
>[0]

function createFakeScheduler() {
  const pending: { run: () => void; delayMs: number }[] = []
  const schedule: ScheduleRetry = (run, delayMs) => {
    const timer = { run, delayMs }
    pending.push(timer)
    return () => {
      const index = pending.indexOf(timer)
      if (index !== -1) pending.splice(index, 1)
    }
  }
  return {
    schedule,
    delays: () => pending.map(({ delayMs }) => delayMs),
    fire: (delayMs: number) => {
      const timer = pending.find((candidate) => candidate.delayMs === delayMs)
      if (!timer) throw new Error(`no timer armed for ${delayMs}ms`)
      pending.splice(pending.indexOf(timer), 1)
      timer.run()
    }
  }
}

function createFakeVisibility(initial: boolean) {
  const listeners = new Set<(visible: boolean) => void>()
  let visible = initial
  const port: VisibilityPort = {
    isVisible: () => visible,
    onChange: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
  return {
    port,
    set: (next: boolean) => {
      visible = next
      listeners.forEach((listener) => listener(next))
    }
  }
}

/** One site's Web Locks + BroadcastChannel: the first requester leads. */
function createFakeSiteBus() {
  const waiters: { onAcquired: () => void }[] = []
  const subscribers: { tab: object; callback: (message: unknown) => void }[] =
    []
  return (): CrossTabRefreshPort<WebSessionSharedMessage> => {
    const tab = {}
    return {
      requestLeadership: (_key, onAcquired) => {
        const waiter = { onAcquired }
        waiters.push(waiter)
        if (waiters.length === 1) onAcquired()
        return () => {
          const index = waiters.indexOf(waiter)
          if (index === -1) return
          waiters.splice(index, 1)
          if (index === 0) waiters[0]?.onAcquired()
        }
      },
      publishCredential: (_key, message) => {
        subscribers
          .filter((subscriber) => subscriber.tab !== tab)
          .forEach(({ callback }) => callback(structuredClone(message)))
      },
      onCredential: (_key, callback) => {
        const subscriber = { tab, callback }
        subscribers.push(subscriber)
        return () => {
          subscribers.splice(subscribers.indexOf(subscriber), 1)
        }
      }
    }
  }
}

function fakeRememberedLogin(userId: string | null) {
  return {
    currentUserId: vi.fn<RememberedLogin['currentUserId']>(async () => userId),
    getProof: vi.fn<RememberedLogin['getProof']>(
      async () => 'remembered-proof'
    ),
    signOutLocally: vi.fn(async () => undefined)
  } satisfies RememberedLogin
}

function openTab({
  endpoint,
  site,
  visible = true,
  remembered = 'user-1',
  fetchImpl = endpoint.fetch
}: {
  endpoint: FakeWebSessionEndpoint
  site?: () => CrossTabRefreshPort<WebSessionSharedMessage>
  visible?: boolean
  remembered?: string | null
  fetchImpl?: typeof fetch
}) {
  const scheduler = createFakeScheduler()
  const visibility = createFakeVisibility(visible)
  const login = fakeRememberedLogin(remembered)
  const changes: AccountChange[] = []
  const reports: WebSessionBootstrapEvent[] = []
  const remoteSignOuts: { origin: string }[] = []
  const identity = createWebSessionIdentity({
    session: { apiBaseUrl: API, fetchImpl },
    principal: { kind: 'account', rememberedLogin: login },
    origin: ORIGIN,
    heartbeat: { visibility: visibility.port, crossTab: site?.() },
    schedule: scheduler.schedule,
    onBootstrap: (event) => reports.push(event),
    onAccountChanged: (change) => changes.push(change),
    onSignedOutRemotely: (event) => remoteSignOuts.push(event)
  })
  identity.boot()
  return {
    scheduler,
    visibility,
    login,
    changes,
    reports,
    remoteSignOuts,
    identity
  }
}

function liveEndpoint(
  state: FakeWebSessionState = { kind: 'live', user: USER_1 }
) {
  return createFakeWebSessionEndpoint({ state, signInUser: USER_2 })
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

async function reach(
  identity: WebSessionIdentity,
  reached: (state: WebSessionIdentityState) => boolean
): Promise<WebSessionIdentityState> {
  const { promise, resolve } = deferred<WebSessionIdentityState>()
  const unsubscribe = identity.subscribe((state) => {
    if (reached(state)) resolve(state)
  })
  const state = await promise
  unsubscribe()
  return state
}

const booted = (identity: WebSessionIdentity) =>
  reach(
    identity,
    ({ phase }) => phase === 'signed_in' || phase === 'signed_out'
  )

function summarize(state: WebSessionIdentityState): string {
  if (state.phase === 'signed_in') return `signed_in:${state.session.user.id}`
  if (state.phase === 'signed_out') return `signed_out:${state.outcome}`
  return state.phase
}

function methods(endpoint: FakeWebSessionEndpoint): string[] {
  return endpoint.requests.map(({ method }) => method)
}

describe('heartbeat', () => {
  it('reads every 10 minutes while visible, with GET only', async () => {
    const endpoint = liveEndpoint()
    const tab = openTab({ endpoint })
    await settle()
    expect(tab.scheduler.delays()).toEqual([HEARTBEAT_MS])

    tab.scheduler.fire(HEARTBEAT_MS)
    await settle()
    tab.scheduler.fire(HEARTBEAT_MS)
    await settle()

    expect(methods(endpoint)).toEqual(['GET', 'GET', 'GET'])
    expect(tab.scheduler.delays()).toEqual([HEARTBEAT_MS])
  })

  it('arms nothing on a hidden tab and reads at once when it becomes visible', async () => {
    const endpoint = liveEndpoint()
    const tab = openTab({ endpoint, visible: false })
    await settle()
    expect(tab.scheduler.delays()).toEqual([])

    tab.visibility.set(true)
    await settle()

    expect(methods(endpoint)).toEqual(['GET', 'GET'])
    expect(tab.scheduler.delays()).toEqual([HEARTBEAT_MS])

    tab.visibility.set(false)
    expect(tab.scheduler.delays()).toEqual([])
  })

  it('stops for good on dispose', async () => {
    const endpoint = liveEndpoint()
    const tab = openTab({ endpoint })
    await settle()

    tab.identity.dispose()
    tab.visibility.set(true)
    await settle()

    expect(tab.scheduler.delays()).toEqual([])
    expect(methods(endpoint)).toEqual(['GET'])
  })
})

describe('tabs of one site', () => {
  it('lets the leader poll and has followers confirm an account change', async () => {
    const endpoint = liveEndpoint()
    const site = createFakeSiteBus()
    const leader = openTab({ endpoint, site })
    const follower = openTab({ endpoint, site })
    await settle()
    expect(follower.scheduler.delays()).toEqual([])

    endpoint.state = { kind: 'live', user: USER_2 }
    leader.scheduler.fire(HEARTBEAT_MS)
    await settle()

    expect(methods(endpoint)).toEqual(['GET', 'GET', 'GET', 'GET'])
    expect(summarize(follower.identity.getState())).toBe('signed_in:user-2')
    expect(follower.changes).toEqual([
      expect.objectContaining({ reason: 'user_changed', epoch: 1 })
    ])
  })

  it.for([
    { kind: 'dead', code: 'no_session' },
    { kind: 'unavailable', status: 503 }
  ] as const)(
    'checks a $kind cookie before trusting another tab',
    async (cookie) => {
      const site = createFakeSiteBus()
      const old = openTab({ endpoint: liveEndpoint() })
      const initial = await booted(old.identity)
      assert(initial.phase === 'signed_in', 'expected a signed-in tab')
      const endpoint = liveEndpoint(cookie)
      const tab = openTab({ endpoint, site, remembered: null })
      await settle()
      const prior = tab.identity.getState().phase

      site().publishCredential('any', {
        from: 'sign_in',
        result: { status: 'ok', session: initial.session }
      })
      await settle()

      expect(prior).toBe(cookie.kind === 'dead' ? 'signed_out' : 'retry_wait')
      expect(tab.identity.getState().phase).toBe(prior)
      expect(methods(endpoint)).toEqual(['GET', 'GET'])
    }
  )

  it('a follower adopts the personal-workspace answer the leader read', async () => {
    const endpoint = liveEndpoint()
    const site = createFakeSiteBus()
    const leader = openTab({ endpoint, site })
    const follower = openTab({ endpoint, site })
    await settle()

    endpoint.state = {
      kind: 'live',
      user: { ...USER_1, hasPersonalWorkspace: false }
    }
    leader.scheduler.fire(HEARTBEAT_MS)
    await settle()

    expect(follower.identity.getState()).toMatchObject({
      phase: 'signed_in',
      session: { user: { hasPersonalWorkspace: false } }
    })
  })

  it('hands leadership to a visible sibling when the leader is hidden', async () => {
    const endpoint = liveEndpoint()
    const site = createFakeSiteBus()
    const first = openTab({ endpoint, site })
    const second = openTab({ endpoint, site })
    await settle()

    first.visibility.set(false)
    await settle()

    expect(first.scheduler.delays()).toEqual([])
    expect(second.scheduler.delays()).toEqual([HEARTBEAT_MS])
  })

  it('ignores a message that is not a session answer', async () => {
    const endpoint = liveEndpoint()
    const site = createFakeSiteBus()
    const tab = openTab({ endpoint, site })
    await settle()

    site().publishCredential('any', {
      from: 'heartbeat',
      result: { status: 'error', code: 'NO_SESSION', retryable: false }
    })
    await settle()

    expect(summarize(tab.identity.getState())).toBe('signed_in:user-1')
  })

  it('follows a sibling that signs in or out', async () => {
    const endpoint = liveEndpoint({ kind: 'dead', code: 'no_session' })
    const site = createFakeSiteBus()
    const acting = openTab({ endpoint, site, remembered: null })
    const sibling = openTab({ endpoint, site, remembered: null })
    await settle()

    await acting.identity.signedIn(async () => 'fresh-proof')
    await settle()
    expect(summarize(sibling.identity.getState())).toBe('signed_in:user-2')

    await acting.identity.signOut()
    await settle()
    expect(summarize(sibling.identity.getState())).toBe('signed_out:revoked')
    expect(sibling.login.signOutLocally).toHaveBeenCalledOnce()
    expect(sibling.remoteSignOuts).toEqual([])
  })

  it('a sign-out during an interactive sign-in wins, in this tab and its siblings', async () => {
    const endpoint = liveEndpoint({ kind: 'dead', code: 'no_session' })
    const site = createFakeSiteBus()
    let releasePost = () => {}
    const postHeld = new Promise<void>((resolve) => {
      releasePost = resolve
    })
    const acting = openTab({
      endpoint,
      site,
      remembered: null,
      fetchImpl: async (input, init) => {
        if (init?.method === 'POST') await postHeld
        return endpoint.fetch(input, init)
      }
    })
    const sibling = openTab({ endpoint, site, remembered: null })
    await settle()

    const signingIn = acting.identity.signedIn(async () => 'fresh-proof')
    await settle()
    await acting.identity.signOut()
    releasePost()
    const answer = await signingIn
    await settle()

    expect(answer).toMatchObject({ status: 'error', code: 'SESSION_REVOKED' })
    expect(summarize(acting.identity.getState())).toBe('signed_out:signed_out')
    expect(summarize(sibling.identity.getState())).toBe('signed_out:signed_out')
    expect(methods(endpoint).slice(-4)).toEqual([
      'DELETE',
      'POST',
      'GET',
      'DELETE'
    ])
  })

  it('a sibling tab signing out invalidates a pending sign-in in this tab', async () => {
    const endpoint = liveEndpoint({ kind: 'dead', code: 'no_session' })
    const site = createFakeSiteBus()
    let releasePost = () => {}
    const postHeld = new Promise<void>((resolve) => {
      releasePost = resolve
    })
    const acting = openTab({
      endpoint,
      site,
      remembered: null,
      fetchImpl: async (input, init) => {
        if (init?.method === 'POST') await postHeld
        return endpoint.fetch(input, init)
      }
    })
    const sibling = openTab({ endpoint, site, remembered: null })
    await settle()

    const signingIn = acting.identity.signedIn(async () => 'fresh-proof')
    await settle()
    await sibling.identity.signOut()
    releasePost()
    const answer = await signingIn
    await settle()

    expect(answer).toMatchObject({ status: 'error', code: 'SESSION_REVOKED' })
    expect(summarize(acting.identity.getState())).toBe('signed_out:signed_out')
    expect(summarize(sibling.identity.getState())).toBe('signed_out:signed_out')
    expect(endpoint.state.kind).toBe('dead')
  })

  it('a stale sign-in never deletes the session a later sign-in created', async () => {
    const endpoint = liveEndpoint({ kind: 'dead', code: 'no_session' })
    let releaseFirstPost = () => {}
    const firstPostHeld = new Promise<void>((resolve) => {
      releaseFirstPost = resolve
    })
    let posts = 0
    const tab = openTab({
      endpoint,
      remembered: null,
      fetchImpl: async (input, init) => {
        if (init?.method === 'POST' && ++posts === 1) await firstPostHeld
        return endpoint.fetch(input, init)
      }
    })
    await settle()

    const stale = tab.identity.signedIn(async () => 'first-proof')
    await settle()
    await tab.identity.signOut()
    await tab.identity.signedIn(async () => 'second-proof')
    const afterSecond = methods(endpoint).length
    releaseFirstPost()
    await stale
    await settle()

    expect(summarize(tab.identity.getState())).toBe('signed_in:user-2')
    expect(methods(endpoint).slice(afterSecond)).not.toContain('DELETE')
  })

  it('a stale sign-in still deletes its session when the later sign-in failed', async () => {
    const endpoint = liveEndpoint({ kind: 'dead', code: 'no_session' })
    let releaseFirstPost = () => {}
    const firstPostHeld = new Promise<void>((resolve) => {
      releaseFirstPost = resolve
    })
    let posts = 0
    const tab = openTab({
      endpoint,
      remembered: null,
      fetchImpl: async (input, init) => {
        const post = init?.method === 'POST' ? ++posts : 0
        if (post === 1) await firstPostHeld
        if (post === 2) return new Response('{}', { status: 503 })
        return endpoint.fetch(input, init)
      }
    })
    await settle()

    const stale = tab.identity.signedIn(async () => 'first-proof')
    await settle()
    await tab.identity.signOut()
    expect(
      await tab.identity.signedIn(async () => 'second-proof')
    ).toMatchObject({ status: 'error' })
    releaseFirstPost()

    expect(await stale).toMatchObject({
      status: 'error',
      code: 'SESSION_REVOKED'
    })
    await settle()
    expect(summarize(tab.identity.getState())).toBe('signed_out:signed_out')
    expect(endpoint.state.kind).toBe('dead')
  })

  it('reports a failed cleanup instead of a clean revocation', async () => {
    const endpoint = liveEndpoint({ kind: 'dead', code: 'no_session' })
    let releasePost = () => {}
    const postHeld = new Promise<void>((resolve) => {
      releasePost = resolve
    })
    let deletes = 0
    const tab = openTab({
      endpoint,
      remembered: null,
      fetchImpl: async (input, init) => {
        if (init?.method === 'POST') await postHeld
        if (init?.method === 'DELETE' && ++deletes === 2) {
          return new Response('{}', { status: 503 })
        }
        return endpoint.fetch(input, init)
      }
    })
    await settle()

    const signingIn = tab.identity.signedIn(async () => 'fresh-proof')
    await settle()
    await tab.identity.signOut()
    releasePost()

    expect(await signingIn).toMatchObject({
      status: 'error',
      code: 'SESSION_UNAVAILABLE'
    })
    expect(summarize(tab.identity.getState())).toBe('signed_out:signed_out')
  })

  it('a tab that signed out is not signed back in by a sibling heartbeat', async () => {
    const endpoint = liveEndpoint()
    const site = createFakeSiteBus()
    const tab = openTab({ endpoint, site })
    await settle()

    await tab.identity.signOut()
    const lateAnswer: WebSessionSharedMessage = {
      from: 'heartbeat',
      result: {
        status: 'ok',
        session: {
          user: USER_1,
          csrfToken: 'csrf-late',
          expiresAt: Date.now() + HEARTBEAT_MS,
          absoluteExpiresAt: Date.now() + 2 * HEARTBEAT_MS
        }
      }
    }
    site().publishCredential('any', lateAnswer)
    await settle()

    expect(summarize(tab.identity.getState())).toBe('signed_out:signed_out')
    expect(tab.changes).toEqual([
      { reason: 'signed_out', outcome: 'signed_out', epoch: 1 }
    ])
  })

  it('one revocation is reported once, by the tab that read it', async () => {
    const endpoint = liveEndpoint()
    const site = createFakeSiteBus()
    const leader = openTab({ endpoint, site })
    const follower = openTab({ endpoint, site })
    await settle()

    endpoint.state = { kind: 'dead', code: 'session_revoked' }
    leader.scheduler.fire(HEARTBEAT_MS)
    await settle()

    expect(summarize(follower.identity.getState())).toBe('signed_out:revoked')
    expect(follower.login.signOutLocally).toHaveBeenCalledOnce()
    expect(leader.remoteSignOuts).toEqual([{ origin: ORIGIN }])
    expect(follower.remoteSignOuts).toEqual([])
  })
})

describe('signing in and out', () => {
  it('creates a session only through an interactive sign-in, never on a beat', async () => {
    const endpoint = liveEndpoint({ kind: 'dead', code: 'no_session' })
    const tab = openTab({ endpoint, remembered: null })
    await settle()
    expect(summarize(tab.identity.getState())).toBe('signed_out:signed_out')

    const result = await tab.identity.signedIn(async () => 'fresh-proof')
    await settle()
    tab.scheduler.fire(HEARTBEAT_MS)
    await settle()
    tab.scheduler.fire(HEARTBEAT_MS)
    await settle()

    expect(result.status).toBe('ok')
    expect(summarize(tab.identity.getState())).toBe('signed_in:user-2')
    expect(methods(endpoint)).toEqual(['GET', 'POST', 'GET', 'GET', 'GET'])
    expect(tab.login.getProof).not.toHaveBeenCalled()
  })

  it('signs out at once and deletes the session, even a dead one', async () => {
    const endpoint = liveEndpoint()
    const tab = openTab({ endpoint })
    await settle()
    endpoint.state = { kind: 'dead', code: 'session_expired' }

    const deleting = tab.identity.signOut()
    expect(summarize(tab.identity.getState())).toBe('signed_out:signed_out')

    expect(await deleting).toEqual({ status: 'ok' })
    expect(methods(endpoint)).toEqual(['GET', 'DELETE'])
    expect(tab.login.signOutLocally).toHaveBeenCalledOnce()
    expect(tab.changes).toEqual([
      { reason: 'signed_out', outcome: 'signed_out', epoch: 1 }
    ])
    expect(tab.remoteSignOuts).toEqual([])
    expect(tab.scheduler.delays()).toEqual([])
  })

  it('a sign-out on one site signs an open tab on another out at its next beat', async () => {
    const endpoint = liveEndpoint()
    const website = openTab({ endpoint, site: createFakeSiteBus() })
    const cloud = openTab({ endpoint, site: createFakeSiteBus() })
    await settle()

    await website.identity.signOut()
    cloud.scheduler.fire(HEARTBEAT_MS)
    await settle()

    expect(summarize(cloud.identity.getState())).toBe('signed_out:revoked')
    expect(cloud.login.signOutLocally).toHaveBeenCalledOnce()
    expect(cloud.remoteSignOuts).toEqual([{ origin: ORIGIN }])
    expect(cloud.changes).toEqual([
      { reason: 'signed_out', outcome: 'revoked', epoch: 1 }
    ])
  })
})

describe('account change under an open tab', () => {
  it('keeps a new sign-in when a sibling delivers a delayed read of the old account', async () => {
    const endpoint = liveEndpoint()
    const site = createFakeSiteBus()
    const oldTab = openTab({ endpoint, site })
    const signingIn = openTab({ endpoint, site })
    const old = await booted(oldTab.identity)
    await booted(signingIn.identity)
    assert(old.phase === 'signed_in', 'expected the old account')

    signingIn.login.currentUserId.mockResolvedValue(USER_2.id)
    await signingIn.identity.signedIn(async () => 'new-account-proof')
    await settle()
    site().publishCredential('any', {
      from: 'heartbeat',
      result: { status: 'ok', session: old.session }
    })
    await settle()

    expect(summarize(signingIn.identity.getState())).toBe('signed_in:user-2')
    expect(signingIn.login.signOutLocally).not.toHaveBeenCalled()
  })

  it('does not adopt a stale sibling account that arrived during startup', async () => {
    const sibling = openTab({
      endpoint: liveEndpoint({ kind: 'live', user: USER_2 }),
      remembered: USER_2.id
    })
    const old = await booted(sibling.identity)
    assert(old.phase === 'signed_in', 'expected the sibling account')

    const endpoint = liveEndpoint()
    const site = createFakeSiteBus()
    const cookieRead = deferred<void>()
    const staleLookup = deferred<string>()
    const tab = openTab({
      endpoint,
      site,
      fetchImpl: async (input, init) => {
        await cookieRead.promise
        return endpoint.fetch(input, init)
      }
    })
    tab.login.currentUserId.mockImplementation(async (sessionUserId) =>
      sessionUserId === USER_2.id ? staleLookup.promise : USER_1.id
    )
    site().publishCredential('any', {
      from: 'heartbeat',
      result: { status: 'ok', session: old.session }
    })
    await settle()

    cookieRead.resolve()
    expect(summarize(await booted(tab.identity))).toBe('signed_in:user-1')
    staleLookup.resolve(USER_1.id)
    await settle()

    expect(summarize(tab.identity.getState())).toBe('signed_in:user-1')
    expect(tab.login.signOutLocally).not.toHaveBeenCalled()
  })

  it.for(['sign-in', 'refresh'] as const)(
    'ignores a sibling confirmation that predates a same-account %s',
    async (confirmation) => {
      const endpoint = createFakeWebSessionEndpoint({
        state: { kind: 'live', user: USER_1 },
        signInUser: USER_1
      })
      const site = createFakeSiteBus()
      const observed = deferred<void>()
      let holdRead = false
      const fetchImpl: typeof fetch = async (input, init) => {
        const response = await endpoint.fetch(input, init)
        if (!holdRead) return response
        holdRead = false
        await observed.promise
        return response
      }
      const tab = openTab({ endpoint, site, fetchImpl })
      const initial = await booted(tab.identity)
      assert(initial.phase === 'signed_in', 'expected a signed-in tab')

      endpoint.state = { kind: 'live', user: USER_2 }
      holdRead = true
      site().publishCredential('any', {
        from: 'heartbeat',
        result: { status: 'ok', session: { ...initial.session, user: USER_2 } }
      })
      await settle()

      if (confirmation === 'sign-in') {
        await tab.identity.signedIn(async () => 'fresh-proof')
      } else {
        endpoint.state = { kind: 'live', user: USER_1 }
        await tab.identity.refresh()
      }
      observed.resolve()
      await settle()

      expect(summarize(tab.identity.getState())).toBe('signed_in:user-1')
      expect(tab.login.signOutLocally).not.toHaveBeenCalled()
    }
  )

  it('discards an answer started under the old account', async () => {
    const endpoint = liveEndpoint()
    const site = createFakeSiteBus()
    let holdNext = false
    let release: () => void = () => undefined
    const held: typeof fetch = async (input, init) => {
      const response = await endpoint.fetch(input, init)
      if (!holdNext) return response
      holdNext = false
      return new Promise((resolve) => {
        release = () => resolve(response)
      })
    }
    const leader = openTab({ endpoint, site })
    const stale = openTab({ endpoint, site, visible: false, fetchImpl: held })
    await settle()
    const pendingAction = stale.identity.getEpoch()

    holdNext = true
    stale.visibility.set(true)
    await settle()
    endpoint.state = { kind: 'live', user: USER_2 }
    leader.scheduler.fire(HEARTBEAT_MS)
    await settle()
    release()
    await settle()

    expect(summarize(stale.identity.getState())).toBe('signed_in:user-2')
    expect(stale.changes).toHaveLength(1)
    expect(stale.identity.getEpoch()).not.toBe(pendingAction)
  })
})

describe('refresh', () => {
  const RENAMED = fakeWebSessionUser({ id: 'user-1', name: 'Old Name' })

  it('reads the session now and adopts the same user without an account change', async () => {
    const endpoint = liveEndpoint({ kind: 'live', user: RENAMED })
    const tab = openTab({ endpoint })
    await booted(tab.identity)
    endpoint.state = { kind: 'live', user: USER_1 }

    const refreshed = await tab.identity.refresh()

    expect(refreshed).toMatchObject({
      phase: 'signed_in',
      session: { user: { id: 'user-1', name: 'Test User' } }
    })
    expect(tab.identity.getState()).toBe(refreshed)
    expect(methods(endpoint)).toEqual(['GET', 'GET'])
    expect(tab.changes).toEqual([])
  })

  it('takes the account-change path when another user holds the session', async () => {
    const endpoint = liveEndpoint()
    const tab = openTab({ endpoint })
    await booted(tab.identity)
    endpoint.state = { kind: 'live', user: USER_2 }

    const refreshed = await tab.identity.refresh('user-1')

    expect(summarize(refreshed)).toBe('signed_in:user-2')
    expect(tab.changes).toEqual([
      expect.objectContaining({ reason: 'user_changed', epoch: 1 })
    ])
  })

  it('shares what it read with sibling tabs', async () => {
    const endpoint = liveEndpoint({ kind: 'live', user: RENAMED })
    const site = createFakeSiteBus()
    const sibling = openTab({ endpoint, site })
    const tab = openTab({ endpoint, site })
    await Promise.all([booted(sibling.identity), booted(tab.identity)])
    endpoint.state = { kind: 'live', user: USER_1 }

    await tab.identity.refresh()

    const adopted = await reach(
      sibling.identity,
      (state) =>
        state.phase === 'signed_in' && state.session.user.name === 'Test User'
    )
    expect(summarize(adopted)).toBe('signed_in:user-1')
  })

  it.for<{ name: string; state: FakeWebSessionState; settled: string }>([
    {
      name: 'a revoked session',
      state: { kind: 'dead', code: 'session_revoked' },
      settled: 'signed_out:revoked'
    },
    {
      name: 'a dead session whose restore fails',
      state: { kind: 'dead', code: 'no_session' },
      settled: 'signed_out:restore_failed'
    },
    {
      name: 'an outage',
      state: { kind: 'unavailable', status: 503 },
      settled: 'signed_in:user-1'
    }
  ])('resolves once $name has settled', async ({ state, settled }) => {
    const endpoint = liveEndpoint()
    const tab = openTab({ endpoint })
    await booted(tab.identity)
    endpoint.state = state

    const refreshed = await tab.identity.refresh()

    expect(summarize(refreshed)).toBe(settled)
  })

  it('shares one restore between refreshes that find the session lapsed', async () => {
    const endpoint = createFakeWebSessionEndpoint({
      state: { kind: 'live', user: USER_1 },
      signInUser: USER_1
    })
    const tab = openTab({ endpoint })
    await booted(tab.identity)
    const proof = deferred<string>()
    tab.login.getProof.mockReturnValue(proof.promise)
    endpoint.state = { kind: 'dead', code: 'no_session' }

    const refreshes = Promise.all([
      tab.identity.refresh(),
      tab.identity.refresh()
    ])
    await settle()
    proof.resolve('remembered-proof')
    const refreshed = await refreshes

    expect(refreshed.map(summarize)).toEqual([
      'signed_in:user-1',
      'signed_in:user-1'
    ])
    expect(tab.login.getProof).toHaveBeenCalledOnce()
    expect(methods(endpoint).filter((method) => method === 'POST')).toEqual([
      'POST'
    ])
  })

  it.for(['proof', 'cookie write'] as const)(
    'keeps an interactive sign-in ahead of an older restore waiting for %s',
    async (waitingFor) => {
      const endpoint = liveEndpoint()
      const restoreStarted = deferred<void>()
      const releaseRestore = deferred<void>()
      const fetchImpl: typeof fetch = async (input, init) => {
        const proof = new Headers(init?.headers).get('Authorization')
        if (proof !== 'Bearer remembered-proof')
          return endpoint.fetch(input, init)
        if (waitingFor === 'cookie write') {
          restoreStarted.resolve()
          await releaseRestore.promise
        }
        const response = await endpoint.fetch(input, init)
        endpoint.state = { kind: 'live', user: USER_1 }
        return response
      }
      const tab = openTab({ endpoint, fetchImpl })
      await booted(tab.identity)
      tab.login.getProof.mockImplementationOnce(async () => {
        if (waitingFor === 'proof') {
          restoreStarted.resolve()
          await releaseRestore.promise
        }
        return 'remembered-proof'
      })
      endpoint.state = { kind: 'dead', code: 'no_session' }
      const refresh = tab.identity.refresh()
      await restoreStarted.promise

      tab.login.currentUserId.mockResolvedValue(USER_2.id)
      const signIn = tab.identity.signedIn(async () => 'interactive-proof')
      if (waitingFor === 'proof') await signIn
      await settle()
      releaseRestore.resolve()
      await expect(signIn).resolves.toMatchObject({ status: 'ok' })
      await refresh

      expect(endpoint.state).toMatchObject({ kind: 'live', user: USER_2 })
      expect(tab.login.signOutLocally).not.toHaveBeenCalled()
      expect(summarize(tab.identity.getState())).toBe('signed_in:user-2')
    }
  )

  it('gives up on a stalled proof so refreshes waiting on the restore settle', async () => {
    const endpoint = liveEndpoint()
    const tab = openTab({ endpoint })
    await booted(tab.identity)
    const proof = deferred<string>()
    tab.login.getProof.mockReturnValue(proof.promise)
    endpoint.state = { kind: 'dead', code: 'no_session' }

    const refreshes = Promise.all([
      tab.identity.refresh(),
      tab.identity.refresh()
    ])
    await settle()
    tab.scheduler.fire(PROOF_TIMEOUT_MS)
    const refreshed = await refreshes
    proof.resolve('late-proof')
    await settle()

    expect(refreshed.map(summarize)).toEqual([
      'signed_in:user-1',
      'signed_in:user-1'
    ])
    expect(methods(endpoint)).not.toContain('POST')
  })

  it('signs out locally without retrying when a signed-in restore hits a terminal proof error', async () => {
    const endpoint = liveEndpoint()
    const tab = openTab({ endpoint })
    await booted(tab.identity)
    tab.login.getProof.mockRejectedValueOnce(
      Object.assign(new Error('token expired'), {
        code: 'auth/user-token-expired'
      })
    )
    endpoint.state = { kind: 'dead', code: 'no_session' }

    const state = await tab.identity.refresh()

    expect(summarize(state)).toBe('signed_out:revoked')
    expect(tab.login.signOutLocally).toHaveBeenCalledTimes(1)
    expect(tab.scheduler.delays()).toEqual([])
    expect(tab.changes).toEqual([
      { reason: 'signed_out', outcome: 'revoked', epoch: 1 }
    ])
  })

  it('tries the restore once more after a stalled proof while signed in', async () => {
    const endpoint = createFakeWebSessionEndpoint({
      state: { kind: 'live', user: USER_1 },
      signInUser: USER_1
    })
    const tab = openTab({ endpoint })
    await booted(tab.identity)
    tab.login.getProof.mockReturnValueOnce(deferred<string>().promise)
    endpoint.state = { kind: 'dead', code: 'no_session' }

    const refreshed = tab.identity.refresh()
    await settle()
    tab.scheduler.fire(PROOF_TIMEOUT_MS)
    await refreshed
    tab.scheduler.fire(1000)
    await settle()

    expect(tab.login.getProof).toHaveBeenCalledTimes(2)
    expect(methods(endpoint).filter((method) => method === 'POST')).toEqual([
      'POST'
    ])
    expect(summarize(tab.identity.getState())).toBe('signed_in:user-1')
  })

  it('tries a stalled restore only once more', async () => {
    const endpoint = liveEndpoint()
    const tab = openTab({ endpoint })
    await booted(tab.identity)
    tab.login.getProof.mockImplementation(() => deferred<string>().promise)
    endpoint.state = { kind: 'dead', code: 'no_session' }

    const refreshed = tab.identity.refresh()
    await settle()
    tab.scheduler.fire(PROOF_TIMEOUT_MS)
    await refreshed
    tab.scheduler.fire(1000)
    await settle()
    tab.scheduler.fire(PROOF_TIMEOUT_MS)
    await settle()

    expect(tab.login.getProof).toHaveBeenCalledTimes(2)
    expect(tab.scheduler.delays()).not.toContain(1000)
    expect(methods(endpoint)).not.toContain('POST')
  })

  it('cancels pending proof retries when a heartbeat adopts a live session', async () => {
    const endpoint = liveEndpoint()
    const tab = openTab({ endpoint })
    await booted(tab.identity)
    tab.login.getProof
      .mockReturnValueOnce(deferred<string>().promise)
      .mockRejectedValueOnce(new Error('provider unavailable'))
      .mockResolvedValue(null)
    endpoint.state = { kind: 'dead', code: 'no_session' }

    const refreshed = tab.identity.refresh()
    await vi.waitFor(() =>
      expect(tab.scheduler.delays()).toContain(PROOF_TIMEOUT_MS)
    )
    tab.scheduler.fire(PROOF_TIMEOUT_MS)
    await refreshed
    expect(tab.scheduler.delays()).toContain(1000)
    await tab.identity.refresh()
    expect(tab.scheduler.delays().filter((delay) => delay === 1000)).toEqual([
      1000
    ])

    endpoint.state = { kind: 'live', user: USER_1 }
    tab.scheduler.fire(HEARTBEAT_MS)
    await vi.waitFor(() => expect(tab.scheduler.delays()).not.toContain(1000))

    expect(tab.login.getProof).toHaveBeenCalledTimes(2)
    expect(methods(endpoint)).not.toContain('POST')
    expect(summarize(tab.identity.getState())).toBe('signed_in:user-1')
  })

  it('recovers on the next heartbeat after both proof attempts time out', async () => {
    const endpoint = createFakeWebSessionEndpoint({
      state: { kind: 'live', user: USER_1 },
      signInUser: USER_1
    })
    const tab = openTab({ endpoint })
    await booted(tab.identity)
    tab.login.getProof
      .mockReturnValueOnce(deferred<string>().promise)
      .mockReturnValueOnce(deferred<string>().promise)
    endpoint.state = { kind: 'dead', code: 'no_session' }

    const refreshed = tab.identity.refresh()
    await vi.waitFor(() =>
      expect(tab.scheduler.delays()).toContain(PROOF_TIMEOUT_MS)
    )
    tab.scheduler.fire(PROOF_TIMEOUT_MS)
    await refreshed
    tab.scheduler.fire(1000)
    await vi.waitFor(() =>
      expect(tab.scheduler.delays()).toContain(PROOF_TIMEOUT_MS)
    )
    tab.scheduler.fire(PROOF_TIMEOUT_MS)
    await vi.waitFor(() =>
      expect(tab.scheduler.delays()).toEqual([HEARTBEAT_MS])
    )

    expect(methods(endpoint)).not.toContain('POST')
    expect(tab.scheduler.delays()).not.toContain(1000)

    tab.scheduler.fire(HEARTBEAT_MS)
    await vi.waitFor(() => {
      expect(methods(endpoint).filter((method) => method === 'POST')).toEqual([
        'POST'
      ])
      expect(summarize(tab.identity.getState())).toBe('signed_in:user-1')
    })

    expect(tab.login.getProof).toHaveBeenCalledTimes(3)
  })

  it('does not wait on a restore left over from the previous account', async () => {
    const endpoint = liveEndpoint()
    const tab = openTab({ endpoint })
    await booted(tab.identity)
    const proofRequested = deferred<void>()
    tab.login.getProof.mockImplementationOnce(() => {
      proofRequested.resolve()
      return new Promise<string>(() => {})
    })
    endpoint.state = { kind: 'dead', code: 'no_session' }
    tab.scheduler.fire(HEARTBEAT_MS)
    await proofRequested.promise
    await tab.identity.signedIn(async () => 'interactive-proof')

    const refreshed = await tab.identity.refresh('user-2')

    expect(summarize(refreshed)).toBe('signed_in:user-2')
  })

  it('ignores a terminal proof rejection that lands after the account changes', async () => {
    const endpoint = liveEndpoint()
    const tab = openTab({ endpoint })
    await booted(tab.identity)
    let rejectStaleProof: (error: unknown) => void = () => {}
    const staleProof = new Promise<string>((_resolve, reject) => {
      rejectStaleProof = reject
    })
    tab.login.getProof.mockReturnValueOnce(staleProof)
    endpoint.state = { kind: 'dead', code: 'no_session' }
    tab.scheduler.fire(HEARTBEAT_MS)
    await vi.waitFor(() => expect(tab.login.getProof).toHaveBeenCalledOnce())
    await tab.identity.signedIn(async () => 'interactive-proof')
    expect(summarize(tab.identity.getState())).toBe('signed_in:user-2')

    rejectStaleProof(
      Object.assign(new Error('invalid refresh token'), {
        code: 'auth/invalid-refresh-token'
      })
    )
    await settle()

    expect(summarize(tab.identity.getState())).toBe('signed_in:user-2')
    expect(tab.login.signOutLocally).not.toHaveBeenCalled()
    expect(tab.changes).toEqual([
      {
        reason: 'user_changed',
        session: expect.objectContaining({
          user: expect.objectContaining({ id: 'user-2' })
        }),
        epoch: 1
      }
    ])
  })

  it('ignores a terminal proof rejection from boot restore after an interactive sign-in', async () => {
    const endpoint = createFakeWebSessionEndpoint({
      state: { kind: 'dead', code: 'no_session' },
      signInUser: USER_1
    })
    const tab = openTab({ endpoint })
    let rejectStaleProof: (error: unknown) => void = () => {}
    const staleProof = new Promise<string>((_resolve, reject) => {
      rejectStaleProof = reject
    })
    tab.login.getProof.mockReturnValueOnce(staleProof)
    await vi.waitFor(() => expect(tab.login.getProof).toHaveBeenCalledOnce())
    await tab.identity.signedIn(async () => 'interactive-proof')
    expect(summarize(tab.identity.getState())).toBe('signed_in:user-1')

    rejectStaleProof(
      Object.assign(new Error('invalid refresh token'), {
        code: 'auth/invalid-refresh-token'
      })
    )
    await settle()

    expect(summarize(tab.identity.getState())).toBe('signed_in:user-1')
    expect(tab.login.signOutLocally).not.toHaveBeenCalled()
    expect(tab.changes).toEqual([])
    expect(tab.reports).toEqual([])
  })

  it('ignores a terminal proof rejection after a same-account interactive sign-in during heartbeat restore', async () => {
    const endpoint = createFakeWebSessionEndpoint({
      state: { kind: 'live', user: USER_1 },
      signInUser: USER_1
    })
    const tab = openTab({ endpoint })
    await booted(tab.identity)
    let rejectStaleProof: (error: unknown) => void = () => {}
    const staleProof = new Promise<string>((_resolve, reject) => {
      rejectStaleProof = reject
    })
    tab.login.getProof.mockReturnValueOnce(staleProof)
    endpoint.state = { kind: 'dead', code: 'no_session' }
    tab.scheduler.fire(HEARTBEAT_MS)
    await vi.waitFor(() => expect(tab.login.getProof).toHaveBeenCalledOnce())
    await tab.identity.signedIn(async () => 'interactive-proof')
    expect(summarize(tab.identity.getState())).toBe('signed_in:user-1')

    rejectStaleProof(
      Object.assign(new Error('invalid refresh token'), {
        code: 'auth/invalid-refresh-token'
      })
    )
    await settle()

    expect(summarize(tab.identity.getState())).toBe('signed_in:user-1')
    expect(tab.login.signOutLocally).not.toHaveBeenCalled()
    expect(tab.changes).toEqual([])
    expect(tab.reports).toEqual([{ outcome: 'signed_in', origin: ORIGIN }])
  })

  it('ignores a terminal proof rejection after adopting a same-account sibling session', async () => {
    const endpoint = liveEndpoint()
    const site = createFakeSiteBus()
    const leader = openTab({ endpoint, site })
    const follower = openTab({ endpoint, site })
    await Promise.all([booted(leader.identity), booted(follower.identity)])
    let rejectStaleProof: (error: unknown) => void = () => {}
    const staleProof = new Promise<string>((_resolve, reject) => {
      rejectStaleProof = reject
    })
    follower.login.getProof.mockReturnValueOnce(staleProof)
    endpoint.state = { kind: 'dead', code: 'no_session' }
    void follower.identity.refresh()
    await vi.waitFor(() =>
      expect(follower.login.getProof).toHaveBeenCalledOnce()
    )
    endpoint.state = { kind: 'live', user: USER_1 }
    leader.scheduler.fire(HEARTBEAT_MS)
    await settle()
    expect(summarize(follower.identity.getState())).toBe('signed_in:user-1')

    rejectStaleProof(
      Object.assign(new Error('invalid refresh token'), {
        code: 'auth/invalid-refresh-token'
      })
    )
    await settle()

    expect(summarize(follower.identity.getState())).toBe('signed_in:user-1')
    expect(follower.login.signOutLocally).not.toHaveBeenCalled()
    expect(follower.changes).toEqual([])
    expect(follower.reports).toEqual([{ outcome: 'signed_in', origin: ORIGIN }])
  })

  it.for<{ name: string; initial: FakeWebSessionState; expected?: string }>([
    {
      name: 'the tab is signed out',
      initial: { kind: 'dead', code: 'session_revoked' }
    },
    {
      name: 'the tab holds another user than expected',
      initial: { kind: 'live', user: USER_1 },
      expected: 'user-2'
    }
  ])('reads nothing when $name', async ({ initial, expected }) => {
    const endpoint = liveEndpoint(initial)
    const tab = openTab({ endpoint })
    await booted(tab.identity)
    const before = tab.identity.getState()

    const refreshed = await tab.identity.refresh(expected)

    expect(refreshed).toBe(before)
    expect(methods(endpoint)).toEqual(['GET'])
  })
})

function session(userId: string, csrfToken = 'csrf-1'): WebSession {
  return {
    user: fakeWebSessionUser({ id: userId }),
    csrfToken,
    expiresAt: 1,
    absoluteExpiresAt: 2
  }
}

const SIGNED_IN: WebSessionIdentityState = {
  phase: 'signed_in',
  session: session('user-1')
}

function failure(
  code: Extract<WebSessionResult, { status: 'error' }>['code']
): WebSessionResult {
  return { status: 'error', code, retryable: code === 'SESSION_UNAVAILABLE' }
}

describe('a heartbeat answer while signed in', () => {
  it.for([
    {
      name: 'same user adopts the new CSRF token',
      result: { status: 'ok', session: session('user-1', 'csrf-2') },
      remembered: 'user-1',
      expected: {
        state: { phase: 'signed_in', session: session('user-1', 'csrf-2') },
        effects: []
      }
    },
    {
      name: 'another user replaces the account and signs the old login out',
      result: { status: 'ok', session: session('user-2') },
      remembered: 'user-1',
      expected: {
        state: { phase: 'signed_in', session: session('user-2') },
        effects: [
          { type: 'sign_out_locally' },
          {
            type: 'account_changed',
            change: { reason: 'user_changed', session: session('user-2') }
          }
        ]
      }
    },
    {
      name: 'SESSION_UNAVAILABLE keeps the account for the next beat',
      result: failure('SESSION_UNAVAILABLE'),
      remembered: 'user-1',
      expected: { state: SIGNED_IN, effects: [] }
    },
    {
      name: 'an ambiguous refusal keeps the account',
      result: failure('CSRF_STALE'),
      remembered: 'user-1',
      expected: { state: SIGNED_IN, effects: [] }
    },
    {
      name: 'revoked signs out remotely',
      result: failure('SESSION_REVOKED'),
      remembered: 'user-1',
      expected: {
        state: { phase: 'signed_out', outcome: 'revoked' },
        effects: [
          {
            type: 'account_changed',
            change: { reason: 'signed_out', outcome: 'revoked' }
          },
          { type: 'sign_out_locally' },
          { type: 'report_signed_out_remotely' }
        ]
      }
    },
    {
      name: 'no session with a remembered login restores in place',
      result: failure('NO_SESSION'),
      remembered: 'user-1',
      expected: {
        state: SIGNED_IN,
        effects: [{ type: 'restore', expectedUserId: 'user-1' }]
      }
    },
    {
      name: 'an expired session without a remembered login signs out',
      result: failure('SESSION_EXPIRED'),
      remembered: null,
      expected: {
        state: { phase: 'signed_out', outcome: 'signed_out' },
        effects: [
          {
            type: 'account_changed',
            change: { reason: 'signed_out', outcome: 'signed_out' }
          }
        ]
      }
    }
  ] satisfies {
    name: string
    result: WebSessionResult
    remembered: string | null
    expected: WebSessionIdentityTransition
  }[])('$name', ({ result, remembered, expected }) => {
    expect(
      transitionWebSessionIdentity(SIGNED_IN, {
        type: 'session_observed',
        from: 'this_tab',
        result,
        rememberedUserId: remembered
      })
    ).toEqual(expected)
  })

  it.for([
    { event: 'proof_errored', phase: 'signed_in' },
    { event: 'proof_missing', phase: 'signed_out' },
    { event: 'proof_revoked', phase: 'signed_out' }
  ] as const)(
    'a heartbeat restore whose proof is $event leaves the tab $phase',
    ({ event, phase }) => {
      expect(
        transitionWebSessionIdentity(SIGNED_IN, { type: event }).state.phase
      ).toBe(phase)
    }
  )

  it('a failed heartbeat restore signs out instead of restoring again', () => {
    expect(
      transitionWebSessionIdentity(SIGNED_IN, {
        type: 'restore_answered',
        result: failure('NO_SESSION'),
        rememberedUserId: 'user-1'
      }).state
    ).toEqual({ phase: 'signed_out', outcome: 'restore_failed' })
  })
})
