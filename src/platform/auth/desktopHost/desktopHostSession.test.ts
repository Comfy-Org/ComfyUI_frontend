import { afterEach, describe, expect, it, vi } from 'vitest'

import type {
  DesktopHostAuthBridge,
  DesktopHostAuthState,
} from '@/platform/auth/desktopHost/desktopHostAuthBridge'
import {
  canDesktopHostSwitchWorkspace,
  desktopHostPartnerNodeToken,
  desktopHostTokenRecoveries,
  desktopHostUser,
  desktopHostWorkspaceToken,
  isDesktopHostSessionActive,
  reportDesktopHostWorkspaceTokenRefused,
  requestDesktopHostSignIn,
  requestDesktopHostSignOut,
  requestDesktopHostWorkspaceSwitch,
  startDesktopHostSession,
  stopDesktopHostSession,
} from '@/platform/auth/desktopHost/desktopHostSession'

const SIGNED_IN: DesktopHostAuthState = {
  status: 'signed_in',
  userId: 'user-1',
  email: 'a@example.com',
  workspaceId: 'ws-1',
}

function fakeBridge(initial: DesktopHostAuthState) {
  const listeners = new Set<(state: DesktopHostAuthState) => void>()
  const bridge = {
    getState: vi.fn(async () => initial),
    getWorkspaceToken: vi.fn(
      async (
        _workspaceId: string,
        _options?: { rejectedToken?: string },
      ): Promise<string | null> => 'host-token',
    ),
    requestSignIn: vi.fn(async (): Promise<DesktopHostAuthState> => SIGNED_IN),
    signOut: vi.fn(async (): Promise<DesktopHostAuthState> => ({
      status: 'signed_out',
    })),
    switchWorkspace: vi.fn(
      async (workspaceId: string): Promise<DesktopHostAuthState> => ({
        status: 'signed_in',
        userId: 'user-1',
        email: 'a@example.com',
        workspaceId,
      }),
    ),
    onChanged: vi.fn((callback: (state: DesktopHostAuthState) => void) => {
      listeners.add(callback)
      return () => listeners.delete(callback)
    }),
  } satisfies DesktopHostAuthBridge
  const push = (state: DesktopHostAuthState) =>
    listeners.forEach((listener) => listener(state))
  return { bridge, push, listeners }
}

afterEach(() => stopDesktopHostSession())

describe('desktopHostSession', () => {
  it('stays inactive when Desktop does not share its session', async () => {
    const { bridge, listeners } = fakeBridge({ status: 'disabled' })

    await startDesktopHostSession(bridge)

    expect(isDesktopHostSessionActive()).toBe(false)
    expect(desktopHostUser.value).toBeNull()
    expect(listeners.size).toBe(0)
  })

  it('stays inactive when the bridge fails', async () => {
    const { bridge } = fakeBridge(SIGNED_IN)
    bridge.getState.mockRejectedValue(new Error('ipc failed'))

    await startDesktopHostSession(bridge)

    expect(isDesktopHostSessionActive()).toBe(false)
  })

  it('takes the Desktop account and its access token when signed in', async () => {
    const { bridge } = fakeBridge(SIGNED_IN)

    await startDesktopHostSession(bridge)

    expect(isDesktopHostSessionActive()).toBe(true)
    expect(desktopHostUser.value).toEqual({
      id: 'user-1',
      email: 'a@example.com',
      workspaceId: 'ws-1',
    })
    await expect(desktopHostWorkspaceToken('ws-1')).resolves.toBe('host-token')
    expect(bridge.getWorkspaceToken).toHaveBeenCalledWith('ws-1')
  })

  it('asks Desktop to replace a token Cloud refused, once', async () => {
    const { bridge } = fakeBridge(SIGNED_IN)
    await startDesktopHostSession(bridge)

    reportDesktopHostWorkspaceTokenRefused('host-token')
    await desktopHostWorkspaceToken('ws-1')
    await desktopHostWorkspaceToken('ws-1')

    expect(bridge.getWorkspaceToken.mock.calls).toEqual([
      ['ws-1', { rejectedToken: 'host-token' }],
      ['ws-1'],
    ])
  })

  it('asks Desktop again when the renewal read fails', async () => {
    const { bridge } = fakeBridge(SIGNED_IN)
    bridge.getWorkspaceToken.mockRejectedValueOnce(new Error('bridge busy'))
    await startDesktopHostSession(bridge)

    reportDesktopHostWorkspaceTokenRefused('host-token')
    await expect(desktopHostWorkspaceToken('ws-1')).resolves.toBeUndefined()
    await desktopHostWorkspaceToken('ws-1')
    await desktopHostWorkspaceToken('ws-1')

    expect(bridge.getWorkspaceToken.mock.calls).toEqual([
      ['ws-1', { rejectedToken: 'host-token' }],
      ['ws-1', { rejectedToken: 'host-token' }],
      ['ws-1'],
    ])
  })

  it('keeps a newer refusal over a failed renewal read', async () => {
    const { bridge } = fakeBridge(SIGNED_IN)
    let failRead: (error: Error) => void = () => {}
    bridge.getWorkspaceToken.mockReturnValueOnce(
      new Promise<string | null>((_resolve, reject) => {
        failRead = reject
      }),
    )
    await startDesktopHostSession(bridge)

    reportDesktopHostWorkspaceTokenRefused('host-token')
    const failing = desktopHostWorkspaceToken('ws-1')
    reportDesktopHostWorkspaceTokenRefused('newer-token')
    failRead(new Error('bridge busy'))
    await failing
    await desktopHostWorkspaceToken('ws-1')

    expect(bridge.getWorkspaceToken.mock.calls).toEqual([
      ['ws-1', { rejectedToken: 'host-token' }],
      ['ws-1', { rejectedToken: 'newer-token' }],
    ])
  })

  it('forgets a refused token when the Desktop session ends', async () => {
    const { bridge } = fakeBridge(SIGNED_IN)
    await startDesktopHostSession(bridge)
    reportDesktopHostWorkspaceTokenRefused('host-token')

    stopDesktopHostSession()
    await startDesktopHostSession(bridge)
    await desktopHostWorkspaceToken('ws-1')

    expect(bridge.getWorkspaceToken).toHaveBeenCalledExactlyOnceWith('ws-1')
  })

  it('forgets a refused token when the Desktop identity changes', async () => {
    const { bridge, push } = fakeBridge(SIGNED_IN)
    await startDesktopHostSession(bridge)
    reportDesktopHostWorkspaceTokenRefused('host-token')

    push({ ...SIGNED_IN, workspaceId: 'ws-2' })
    await desktopHostWorkspaceToken('ws-2')

    expect(bridge.getWorkspaceToken).toHaveBeenCalledExactlyOnceWith('ws-2')
  })

  it('is active but signed out, with no token, when Desktop has no account', async () => {
    const { bridge } = fakeBridge({ status: 'signed_out' })

    await startDesktopHostSession(bridge)

    expect(isDesktopHostSessionActive()).toBe(true)
    expect(desktopHostUser.value).toBeNull()
    await expect(desktopHostWorkspaceToken('ws-1')).resolves.toBeUndefined()
    expect(bridge.getWorkspaceToken).not.toHaveBeenCalled()
  })

  it('follows Desktop sign-out and stops when Desktop turns sharing off', async () => {
    const { bridge, push, listeners } = fakeBridge(SIGNED_IN)
    await startDesktopHostSession(bridge)

    push({ status: 'signed_out' })
    expect(desktopHostUser.value).toBeNull()
    expect(isDesktopHostSessionActive()).toBe(true)

    push({ status: 'disabled' })
    expect(isDesktopHostSessionActive()).toBe(false)
    expect(listeners.size).toBe(0)
  })

  it.for([
    { name: 'signed in', result: SIGNED_IN, expected: true },
    {
      name: 'still signed out',
      result: { status: 'signed_out' } as const,
      expected: false,
    },
  ])(
    'reports whether the Desktop sign-in ended $name',
    async ({ result, expected }) => {
      const { bridge } = fakeBridge({ status: 'signed_out' })
      bridge.requestSignIn.mockResolvedValue(result)
      await startDesktopHostSession(bridge)

      await expect(requestDesktopHostSignIn()).resolves.toBe(expected)
    },
  )

  it.for([
    {
      name: 'hands over the token Desktop minted',
      getPartnerNodeToken: async () => 'partner-node-token',
      expected: 'partner-node-token',
    },
    {
      name: 'has none when Desktop has none',
      getPartnerNodeToken: async () => null,
      expected: undefined,
    },
    {
      name: 'has none when the bridge call fails',
      getPartnerNodeToken: async () => {
        throw new Error('ipc failed')
      },
      expected: undefined,
    },
    {
      name: 'has none on a Desktop build without the method',
      getPartnerNodeToken: undefined,
      expected: undefined,
    },
  ] satisfies {
    name: string
    getPartnerNodeToken: (() => Promise<string | null>) | undefined
    expected: string | undefined
  }[])(
    'a partner-node token read $name',
    async ({ getPartnerNodeToken, expected }) => {
      const { bridge } = fakeBridge(SIGNED_IN)
      await startDesktopHostSession({ ...bridge, getPartnerNodeToken })

      await expect(desktopHostPartnerNodeToken('ws-1')).resolves.toBe(expected)
    },
  )

  it.for([
    { name: 'has none', getPartnerNodeToken: async () => null },
    { name: 'lacks the method', getPartnerNodeToken: undefined },
  ] satisfies {
    name: string
    getPartnerNodeToken: (() => Promise<string | null>) | undefined
  }[])(
    'does not count a workspace-token read as a recovery when Desktop $name for a partner-node token',
    async ({ getPartnerNodeToken }) => {
      const { bridge } = fakeBridge(SIGNED_IN)
      await startDesktopHostSession({ ...bridge, getPartnerNodeToken })
      const before = desktopHostTokenRecoveries.value

      await desktopHostWorkspaceToken('ws-1')
      await desktopHostPartnerNodeToken('ws-1')
      await desktopHostWorkspaceToken('ws-1')

      expect(desktopHostTokenRecoveries.value).toBe(before)
    },
  )

  it('counts a workspace-token read that succeeds after a failed one', async () => {
    const { bridge } = fakeBridge(SIGNED_IN)
    bridge.getWorkspaceToken.mockResolvedValueOnce(null)
    await startDesktopHostSession(bridge)
    const before = desktopHostTokenRecoveries.value

    await desktopHostWorkspaceToken('ws-1')
    await desktopHostWorkspaceToken('ws-1')

    expect(desktopHostTokenRecoveries.value).toBe(before + 1)
  })

  describe('when Desktop changes state while a request is pending', () => {
    function deferred<T>() {
      let resolve!: (value: T) => void
      const promise = new Promise<T>((done) => (resolve = done))
      return { promise, resolve }
    }

    it('keeps a change that arrives while the initial state is loading', async () => {
      const { bridge, push } = fakeBridge(SIGNED_IN)
      const initial = deferred<DesktopHostAuthState>()
      bridge.getState.mockReturnValue(initial.promise)

      const starting = startDesktopHostSession(bridge)
      push({ status: 'signed_out' })
      initial.resolve(SIGNED_IN)
      await starting

      expect(isDesktopHostSessionActive()).toBe(true)
      expect(desktopHostUser.value).toBeNull()
    })

    it('drops a partner-node token fetched across a sign-out', async () => {
      const { bridge, push } = fakeBridge(SIGNED_IN)
      const token = deferred<string | null>()
      await startDesktopHostSession({
        ...bridge,
        getPartnerNodeToken: () => token.promise,
      })

      const fetching = desktopHostPartnerNodeToken('ws-1')
      push({ status: 'signed_out' })
      token.resolve('stale-partner-node-token')

      await expect(fetching).resolves.toBeUndefined()
    })

    it('drops a token fetched across a sign-out', async () => {
      const { bridge, push } = fakeBridge(SIGNED_IN)
      await startDesktopHostSession(bridge)
      const token = deferred<string | null>()
      bridge.getWorkspaceToken.mockReturnValue(token.promise)

      const fetching = desktopHostWorkspaceToken('ws-1')
      push({ status: 'signed_out' })
      token.resolve('stale-token')

      await expect(fetching).resolves.toBeUndefined()
    })

    it.for([
      {
        name: 'keeps it across the same session announced again',
        next: { ...SIGNED_IN },
        expected: 'host-token',
      },
      {
        name: 'keeps it when a renewed token adds profile details',
        next: { ...SIGNED_IN, name: 'Ada', email: 'ada@example.com' },
        expected: 'host-token',
      },
      {
        name: 'drops it when the session moves to another workspace',
        next: { ...SIGNED_IN, workspaceId: 'ws-2' },
        expected: undefined,
      },
      {
        name: 'drops it when another account signs in to the same workspace',
        next: { ...SIGNED_IN, userId: 'user-2' },
        expected: undefined,
      },
    ] satisfies {
      name: string
      next: DesktopHostAuthState
      expected: string | undefined
    }[])('a token fetch $name', async ({ next, expected }) => {
      const { bridge, push } = fakeBridge(SIGNED_IN)
      await startDesktopHostSession(bridge)
      const token = deferred<string | null>()
      bridge.getWorkspaceToken.mockReturnValue(token.promise)

      const fetching = desktopHostWorkspaceToken('ws-1')
      push(next)
      token.resolve('host-token')

      await expect(fetching).resolves.toBe(expected)
    })

    it('ignores a sign-in result that a newer change overtook', async () => {
      const { bridge, push } = fakeBridge({ status: 'signed_out' })
      await startDesktopHostSession(bridge)
      const signIn = deferred<DesktopHostAuthState>()
      bridge.requestSignIn.mockReturnValue(signIn.promise)

      const signingIn = requestDesktopHostSignIn()
      push({ status: 'signed_out' })
      signIn.resolve(SIGNED_IN)

      await expect(signingIn).resolves.toBe(false)
      expect(desktopHostUser.value).toBeNull()
    })
  })

  it.for([
    {
      name: 'signs out',
      result: { status: 'signed_out' } as const,
      expected: true,
    },
    { name: 'keeps its session', result: SIGNED_IN, expected: false },
  ])(
    'reports whether Desktop $name on sign-out',
    async ({ result, expected }) => {
      const { bridge } = fakeBridge(SIGNED_IN)
      bridge.signOut.mockResolvedValue(result)
      await startDesktopHostSession(bridge)

      await expect(requestDesktopHostSignOut()).resolves.toBe(expected)
      expect(desktopHostUser.value === null).toBe(expected)
    },
  )

  describe('workspace switch', () => {
    it('follows Desktop onto the workspace it switched to', async () => {
      const { bridge } = fakeBridge(SIGNED_IN)
      await startDesktopHostSession(bridge)

      expect(canDesktopHostSwitchWorkspace()).toBe(true)
      await expect(requestDesktopHostWorkspaceSwitch('ws-2')).resolves.toBe(
        true,
      )
      expect(bridge.switchWorkspace).toHaveBeenCalledWith('ws-2')
      expect(desktopHostUser.value?.workspaceId).toBe('ws-2')
    })

    it.for([
      { name: 'Desktop stays on its workspace', result: SIGNED_IN },
      { name: 'the switch fails', result: undefined },
    ])('reports no switch when $name', async ({ result }) => {
      const { bridge } = fakeBridge(SIGNED_IN)
      if (result) bridge.switchWorkspace.mockResolvedValue(result)
      else bridge.switchWorkspace.mockRejectedValue(new Error('consent'))
      await startDesktopHostSession(bridge)

      await expect(requestDesktopHostWorkspaceSwitch('ws-2')).resolves.toBe(
        false,
      )
      expect(desktopHostUser.value?.workspaceId).toBe('ws-1')
    })

    it('cannot switch on a Desktop build without the bridge method', async () => {
      const { bridge } = fakeBridge(SIGNED_IN)
      const { switchWorkspace: _omitted, ...olderBridge } = bridge
      await startDesktopHostSession(olderBridge)

      expect(canDesktopHostSwitchWorkspace()).toBe(false)
      await expect(requestDesktopHostWorkspaceSwitch('ws-2')).resolves.toBe(
        false,
      )
    })

    it('cannot switch while signed out', async () => {
      const { bridge } = fakeBridge({ status: 'signed_out' })
      await startDesktopHostSession(bridge)

      expect(canDesktopHostSwitchWorkspace()).toBe(false)
      await expect(requestDesktopHostWorkspaceSwitch('ws-2')).resolves.toBe(
        false,
      )
      expect(bridge.switchWorkspace).not.toHaveBeenCalled()
    })
  })

  it('does not start a Desktop sign-in while inactive', async () => {
    await expect(requestDesktopHostSignIn()).resolves.toBe(false)
  })
})
