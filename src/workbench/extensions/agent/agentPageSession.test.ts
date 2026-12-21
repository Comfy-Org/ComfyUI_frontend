import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, getCurrentScope, nextTick, ref } from 'vue'
import type { Ref } from 'vue'

import type { SocketIdentity } from './agentPageSession'
import {
  destroyAgentPageSession,
  needsReauthentication,
  toSocketIdentity,
  useAgentPageSession,
} from './agentPageSession'
import { createFakeAgentSocket } from './crdt/__fixtures__/agentSocket'
import { createAgentEventSource } from './services/agent/agentEventSource'
import { resolveAgentIdentity } from './services/agent/agentIdentity'
import type {
  AgentIdentityState,
  ResolvedAgentIdentity,
} from './services/agent/agentIdentity'
import { captureOutgoingCredentialForHandoff } from './services/agent/agentOwnerHandoff'

const isCloudMock = vi.hoisted(() => vi.fn(() => false))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return isCloudMock()
  },
}))
vi.mock(import('@/scripts/api'))
vi.mock(import('./services/agent/agentAuth'))
vi.mock(import('./services/agent/agentEventSource'), { spy: true })
vi.mock(import('./services/agent/agentIdentity'), { spy: true })
vi.mock(import('./services/agent/agentOwnerHandoff'), { spy: true })

let agentSocket: ReturnType<typeof createFakeAgentSocket>
let resolvedIdentity: ResolvedAgentIdentity
let identityState: Ref<AgentIdentityState>

const identity = ref<SocketIdentity>([null, null, null])
const readIdentity = () => identity.value

beforeEach(() => {
  identity.value = [null, null, null]
  agentSocket = createFakeAgentSocket()
  vi.mocked(createAgentEventSource).mockReturnValue(agentSocket.socket)
  identityState = ref<AgentIdentityState>({
    status: 'resolved',
    userId: 'account-a',
  })
  resolvedIdentity = {
    state: identityState,
    reset: vi.fn(),
    stop: vi.fn(),
  }
  vi.mocked(resolveAgentIdentity).mockReturnValue(resolvedIdentity)
  destroyAgentPageSession()
})

afterEach(() => {
  destroyAgentPageSession()
})

describe('useAgentPageSession', () => {
  it('returns the same transport to every caller in a page', () => {
    const first = useAgentPageSession(readIdentity)
    const second = useAgentPageSession(readIdentity)

    expect(second.events).toBe(first.events)
    expect(second.docTransport).toBe(first.docTransport)
  })

  it('survives a panel remount without minting a second event source', () => {
    const beforeUnmount = useAgentPageSession(readIdentity)

    const afterRemount = useAgentPageSession(readIdentity)

    expect(afterRemount.events).toBe(beforeUnmount.events)
    expect(createAgentEventSource).toHaveBeenCalledTimes(1)
  })

  it('keeps one doc-frame tap on the shared socket across a remount', () => {
    const tap = vi.spyOn(agentSocket.socket, 'subscribe')
    const { docTransport } = useAgentPageSession(readIdentity)

    docTransport.addEventListener('doc_update', () => {})
    useAgentPageSession(readIdentity).docTransport.addEventListener(
      'doc_update',
      () => {},
    )

    expect(tap).toHaveBeenCalledTimes(1)
  })

  it('builds the transport outside the resolving component scope', () => {
    let builtIn: ReturnType<typeof getCurrentScope>
    vi.mocked(createAgentEventSource).mockImplementation(() => {
      builtIn = getCurrentScope()
      return agentSocket.socket
    })

    const panelScope = effectScope()
    panelScope.run(() => useAgentPageSession(readIdentity))

    expect(builtIn).toBeDefined()
    expect(builtIn).not.toBe(panelScope)

    panelScope.stop()

    expect(builtIn!.active).toBe(true)
  })

  it('stops the transport scope only on an explicit page teardown', () => {
    let builtIn: ReturnType<typeof getCurrentScope>
    vi.mocked(createAgentEventSource).mockImplementation(() => {
      builtIn = getCurrentScope()
      return agentSocket.socket
    })
    useAgentPageSession(readIdentity)

    destroyAgentPageSession()

    expect(builtIn!.active).toBe(false)
  })

  it('mints a fresh transport after an explicit page teardown', () => {
    const first = useAgentPageSession(readIdentity)

    destroyAgentPageSession()
    const second = useAgentPageSession(readIdentity)

    expect(createAgentEventSource).toHaveBeenCalledTimes(2)
    expect(second.docTransport).not.toBe(first.docTransport)
  })

  it('retains identity resolution across a panel scope ending', () => {
    const panelScope = effectScope()
    panelScope.run(() =>
      useAgentPageSession(readIdentity).retainIdentity({
        getIdentity: vi.fn(),
        isRetryable: vi.fn(),
        onFailure: vi.fn(),
      }),
    )

    panelScope.stop()
    useAgentPageSession(readIdentity).retainIdentity({
      getIdentity: vi.fn(),
      isRetryable: vi.fn(),
      onFailure: vi.fn(),
    })

    expect(resolvedIdentity.stop).not.toHaveBeenCalled()
    expect(resolveAgentIdentity).toHaveBeenCalledTimes(1)
  })

  it('keeps the current agent user reactive after the panel scope ends', () => {
    const panelScope = effectScope()
    const page = useAgentPageSession(readIdentity)
    panelScope.run(() =>
      page.retainIdentity({
        getIdentity: vi.fn(),
        isRetryable: vi.fn(),
        onFailure: vi.fn(),
      }),
    )
    expect(page.userId.value).toBe('account-a')

    panelScope.stop()
    identityState.value = { status: 'pending' }
    expect(page.userId.value).toBeNull()

    identityState.value = { status: 'resolved', userId: 'account-b' }
    expect(page.userId.value).toBe('account-b')
  })

  it('resets the retained agent identity when the socket identity changes', async () => {
    useAgentPageSession(readIdentity).retainIdentity({
      getIdentity: vi.fn(),
      isRetryable: vi.fn(),
      onFailure: vi.fn(),
    })

    identity.value = ['account-b', null, null]
    expect(captureOutgoingCredentialForHandoff).toHaveBeenCalledOnce()
    expect(
      vi.mocked(captureOutgoingCredentialForHandoff).mock
        .invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(resolvedIdentity.reset).mock.invocationCallOrder[0],
    )
    await nextTick()

    expect(resolvedIdentity.reset).toHaveBeenCalledOnce()
  })

  it('resets synchronously but reconnects once when sign-out also clears the workspace', async () => {
    identity.value = ['account-a', 'ws-a', null]
    useAgentPageSession(readIdentity).retainIdentity({
      getIdentity: vi.fn(),
      isRetryable: vi.fn(),
      onFailure: vi.fn(),
    })

    identity.value = [null, 'ws-a', null]
    expect(resolvedIdentity.reset).toHaveBeenCalledOnce()
    expect(agentSocket.reconnect).not.toHaveBeenCalled()

    identity.value = [null, null, null]
    expect(resolvedIdentity.reset).toHaveBeenCalledOnce()
    await nextTick()

    expect(agentSocket.reconnect).toHaveBeenCalledOnce()
  })

  it.for([
    { isCloud: true, lookups: 0 },
    { isCloud: false, lookups: 2 },
  ])(
    'counts user lookups after sign-out: $lookups (cloud: $isCloud)',
    async ({ isCloud, lookups }) => {
      isCloudMock.mockReturnValue(isCloud)
      identity.value = ['account-a', 'ws-a', null]
      vi.mocked(resolveAgentIdentity).mockReset()
      const getIdentity = vi.fn(async () => ({ userId: 'agent-user' }))
      useAgentPageSession(readIdentity).retainIdentity({
        getIdentity,
        isRetryable: vi.fn(),
        onFailure: vi.fn(),
      })
      getIdentity.mockClear()
      identity.value = [null, 'ws-a', null]
      await nextTick()
      identity.value = [null, null, null]
      await nextTick()
      expect(getIdentity).toHaveBeenCalledTimes(lookups)
      getIdentity.mockClear()
      identity.value = ['account-b', null, null]
      await nextTick()
      expect(getIdentity).toHaveBeenCalledOnce()
    },
  )

  async function cloudSession(initialized = () => true) {
    isCloudMock.mockReturnValue(true)
    vi.mocked(resolveAgentIdentity).mockReset()
    const session = useAgentPageSession(readIdentity, initialized)
    const getIdentity = vi.fn(async () => ({
      userId: identity.value[0] ?? 'boot',
    }))
    session.retainIdentity({
      getIdentity,
      isRetryable: vi.fn(),
      onFailure: vi.fn(),
    })
    return { session, getIdentity }
  }

  it('invalidates A immediately and resolves B after workspace churn', async () => {
    identity.value = ['a', 'one', null]
    const { session, getIdentity } = await cloudSession()
    expect(session.userId.value).toBe('a')
    identity.value = [null, 'one', null]
    expect(session.userId.value).toBeNull()
    identity.value = [null, 'two', null]
    identity.value = ['b', 'two', null]
    await nextTick()
    await nextTick()
    expect(session.userId.value).toBe('b')
    expect(getIdentity).toHaveBeenCalledTimes(2)
  })

  it('skips an initial sign-out and a transient account in the same tick', async () => {
    const { session, getIdentity } = await cloudSession()
    identity.value = [null, 'two', null]
    await nextTick()
    identity.value = ['a', 'two', null]
    identity.value = [null, 'two', null]
    await nextTick()
    expect(getIdentity).not.toHaveBeenCalled()
    expect(session.userId.value).toBeNull()
  })

  it('allows boot lookup until auth confirms sign-out', async () => {
    const initialized = ref(false)
    const { session, getIdentity } = await cloudSession(() => initialized.value)
    expect(session.userId.value).toBe('boot')
    initialized.value = true
    expect(session.userId.value).toBeNull()
    await nextTick()
    expect(getIdentity).toHaveBeenCalledOnce()
  })

  it('stops retained identity resolution on page teardown', () => {
    useAgentPageSession(readIdentity).retainIdentity({
      getIdentity: vi.fn(),
      isRetryable: vi.fn(),
      onFailure: vi.fn(),
    })

    destroyAgentPageSession()

    expect(resolvedIdentity.stop).toHaveBeenCalledOnce()
  })
})

describe('toSocketIdentity', () => {
  it('treats an API key user as the account when there is no Firebase account', () => {
    expect(toSocketIdentity(null, 'key-user', 'ws', 'host-ws')).toEqual([
      'key-user',
      'ws',
      'host-ws',
    ])
  })

  it('prefers the Firebase account over an API key user', () => {
    expect(toSocketIdentity('account', 'key-user', null, null)).toEqual([
      'account',
      null,
      null,
    ])
  })

  it('collapses undefined to null so "not loaded yet" is not a change', () => {
    expect(
      toSocketIdentity(undefined, undefined, undefined, undefined),
    ).toEqual([null, null, null])
  })
})

describe('needsReauthentication', () => {
  it('is false when nothing moved', () => {
    expect(needsReauthentication(['a', 'ws', null], ['a', 'ws', null])).toBe(
      false,
    )
  })

  it.for<{ change: string; from: SocketIdentity; to: SocketIdentity }>([
    { change: 'the account', from: ['a', 'ws', null], to: ['b', 'ws', null] },
    { change: 'a sign-out', from: ['a', 'ws', null], to: [null, 'ws', null] },
    {
      change: 'the workspace',
      from: ['a', 'ws-a', null],
      to: ['a', 'ws-b', null],
    },
    {
      change: 'the host workspace',
      from: ['a', null, 'host-a'],
      to: ['a', null, 'host-b'],
    },
  ])('is true when $change changes', ({ from, to }) => {
    expect(needsReauthentication(to, from)).toBe(true)
  })

  it('ignores a workspace blanking during a workspace refresh, for an unchanged signed-in account', () => {
    expect(needsReauthentication(['a', null, null], ['a', 'ws', null])).toBe(
      false,
    )
  })

  it('does not extend that exception to a signed-out account', () => {
    expect(needsReauthentication([null, null, null], ['a', 'ws', null])).toBe(
      true,
    )
  })

  it('does not extend that exception while Desktop pins a workspace', () => {
    expect(
      needsReauthentication(['a', null, 'host-a'], ['a', 'ws', 'host-a']),
    ).toBe(true)
  })
})
