import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createAgentEventSource } from './agentEventSource'
import type { AgentSocketFailure } from './agentEventSource'

class FakeSocket extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 3
  static instances: FakeSocket[] = []

  readyState = FakeSocket.CONNECTING
  send = vi.fn()

  constructor(readonly url: string) {
    super()
    FakeSocket.instances.push(this)
  }

  open(): void {
    this.readyState = FakeSocket.OPEN
    this.dispatchEvent(new Event('open'))
  }

  receive(frame: unknown): void {
    this.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify(frame) }),
    )
  }

  receiveRaw(data: string): void {
    this.dispatchEvent(new MessageEvent('message', { data }))
  }

  error(): void {
    this.dispatchEvent(new Event('error'))
  }

  close(): void {
    if (this.readyState === FakeSocket.CLOSED) return
    this.readyState = FakeSocket.CLOSED
    this.dispatchEvent(new Event('close'))
  }
}

async function connected(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
}

function sockets(): FakeSocket[] {
  return FakeSocket.instances
}

function lastSocket(): FakeSocket {
  const socket = FakeSocket.instances.at(-1)
  if (!socket) throw new Error('no socket was opened')
  return socket
}

function createSource(
  options: {
    endpoint?: string
    getAuthParams?: () => Promise<URLSearchParams | null>
    random?: () => number
    maxReconnectDelayMs?: number
    reportFailure?: (error: unknown, failure: AgentSocketFailure) => void
  } = {},
) {
  return createAgentEventSource({
    endpoint: '/api/agent/events',
    getAuthParams: async () => new URLSearchParams(),
    random: () => 1,
    ...options,
  })
}

function tokenParams(token: string): URLSearchParams {
  return new URLSearchParams({ token })
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false })
  FakeSocket.instances = []
  vi.stubGlobal('WebSocket', FakeSocket)
})

describe('createAgentEventSource', () => {
  it.for([
    ['http://agent.test/api/agent/events', 'ws:'],
    ['https://agent.test/api/agent/events', 'wss:'],
  ])(
    'transforms %s into a %s socket endpoint',
    async ([endpoint, protocol]) => {
      const source = createSource({ endpoint })

      source.subscribe(vi.fn())
      await connected()

      const socketUrl = new URL(lastSocket().url)
      expect(socketUrl.protocol).toBe(protocol)
      expect(socketUrl.host).toBe('agent.test')
      expect(socketUrl.pathname).toBe('/api/agent/events')
    },
  )

  it('delivers JSON frames', async () => {
    const source = createSource()
    const seen = vi.fn()

    source.subscribe(seen)
    await connected()
    lastSocket().open()
    lastSocket().receive({ type: 'agent_message_delta', data: { delta: 'hi' } })

    expect(seen).toHaveBeenCalledWith({
      type: 'agent_message_delta',
      data: { delta: 'hi' },
    })
  })

  it('delivers frames to an observer without holding the socket open', async () => {
    const source = createSource()
    const observed = vi.fn()
    source.observe?.(observed)
    await connected()
    expect(sockets()).toHaveLength(0)

    const unsubscribe = source.subscribe(vi.fn())
    await connected()
    lastSocket().open()
    lastSocket().receive({ type: 'agent_message_done', data: {} })
    expect(observed).toHaveBeenCalledWith({
      type: 'agent_message_done',
      data: {},
    })

    unsubscribe()
    expect(lastSocket().readyState).toBe(FakeSocket.CLOSED)
  })

  it('reports the current state to a status listener that joins an open socket', async () => {
    const source = createSource()
    const status = vi.fn()

    source.subscribe(vi.fn())
    await connected()
    lastSocket().open()
    source.onStatus(status)

    expect(status.mock.calls).toEqual([[true]])
  })

  it('forwards an empty text frame instead of dropping it', async () => {
    const source = createSource()
    const seen = vi.fn()

    source.subscribe(seen)
    await connected()
    lastSocket().open()
    lastSocket().receiveRaw('')

    expect(seen).toHaveBeenCalledWith('')
  })

  it('reconnects exactly once when the upgrade fails before open', async () => {
    const source = createSource()
    const status = vi.fn()

    source.subscribe(vi.fn())
    await connected()
    source.onStatus(status)
    lastSocket().error()
    await vi.advanceTimersByTimeAsync(999)

    expect(sockets()[0].readyState).toBe(FakeSocket.CLOSED)
    expect(status.mock.calls).toEqual([[false], [false]])
    expect(sockets()).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(1)
    expect(sockets()).toHaveLength(2)

    await vi.advanceTimersByTimeAsync(5000)
    expect(sockets()).toHaveLength(2)
  })

  it('reports live again once the replacement socket opens', async () => {
    const source = createSource()
    const status = vi.fn()

    source.subscribe(vi.fn())
    await connected()
    source.onStatus(status)
    sockets()[0].open()
    sockets()[0].close()
    await vi.advanceTimersByTimeAsync(1000)
    sockets()[1].open()

    expect(status.mock.calls.map(([live]) => live)).toEqual([
      false,
      true,
      false,
      true,
    ])
  })

  it('drops frames from a superseded socket after resubscribing', async () => {
    const source = createSource()
    const first = vi.fn()
    const second = vi.fn()

    const unsubscribe = source.subscribe(first)
    await connected()
    sockets()[0].open()
    unsubscribe()
    source.subscribe(second)
    await connected()
    sockets()[1].open()
    sockets()[0].receive({
      type: 'agent_message_delta',
      data: { delta: 'old' },
    })
    sockets()[1].receive({
      type: 'agent_message_delta',
      data: { delta: 'new' },
    })

    expect(sockets()).toHaveLength(2)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledWith({
      type: 'agent_message_delta',
      data: { delta: 'new' },
    })
  })

  it('stops the socket and pending reconnect on unsubscribe', async () => {
    const source = createSource()

    const unsubscribe = source.subscribe(vi.fn())
    await connected()
    sockets()[0].open()
    sockets()[0].close()
    unsubscribe()
    await vi.advanceTimersByTimeAsync(1000)

    expect(sockets()).toHaveLength(1)
  })

  it('reports the stream down when the last subscriber leaves', async () => {
    const source = createSource()
    const status = vi.fn()
    source.onStatus(status)

    const unsubscribe = source.subscribe(vi.fn())
    await connected()
    sockets()[0].open()
    unsubscribe()

    expect(status.mock.calls).toEqual([[false], [true], [false]])
    expect(sockets()[0].readyState).toBe(FakeSocket.CLOSED)
  })
})

describe('createAgentEventSource reconnect backoff', () => {
  it('doubles the delay per refused connect', async () => {
    const source = createSource()

    source.subscribe(vi.fn())
    await connected()
    sockets()[0].error()
    await vi.advanceTimersByTimeAsync(1000)
    sockets()[1].error()
    await vi.advanceTimersByTimeAsync(1999)
    expect(sockets()).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(sockets()).toHaveLength(3)
  })

  it('keeps backing off when the server accepts, sends one frame and closes', async () => {
    const source = createSource()

    source.subscribe(vi.fn())
    await connected()
    for (const wait of [1000, 2000, 4000]) {
      lastSocket().open()
      lastSocket().receive({ type: 'agent_message_delta', data: {} })
      lastSocket().close()
      const opened = sockets().length
      await vi.advanceTimersByTimeAsync(wait - 1)
      expect(sockets()).toHaveLength(opened)
      await vi.advanceTimersByTimeAsync(1)
      expect(sockets()).toHaveLength(opened + 1)
    }
  })

  it('schedules a reconnect when the socket constructor throws', async () => {
    let throwOnConstruct = true
    vi.stubGlobal(
      'WebSocket',
      Object.assign(
        function WebSocketStub(url: string) {
          if (!throwOnConstruct) return new FakeSocket(url)
          throwOnConstruct = false
          throw new DOMException('insecure socket', 'SecurityError')
        },
        {
          CONNECTING: FakeSocket.CONNECTING,
          OPEN: FakeSocket.OPEN,
          CLOSED: FakeSocket.CLOSED,
        },
      ),
    )
    const source = createSource()
    const status = vi.fn()
    source.onStatus(status)

    source.subscribe(vi.fn())
    await connected()
    expect(sockets()).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets()).toHaveLength(1)
  })

  it('keeps backing off when the server accepts the upgrade and then closes', async () => {
    const source = createSource()

    source.subscribe(vi.fn())
    await connected()
    for (const wait of [1000, 2000, 4000]) {
      lastSocket().open()
      lastSocket().close()
      const opened = sockets().length
      await vi.advanceTimersByTimeAsync(wait - 1)
      expect(sockets()).toHaveLength(opened)
      await vi.advanceTimersByTimeAsync(1)
      expect(sockets()).toHaveLength(opened + 1)
    }
  })

  it('reconnects promptly after a socket that stayed open closes without traffic', async () => {
    const source = createSource()
    source.subscribe(vi.fn())
    await connected()
    sockets()[0].error()
    await vi.advanceTimersByTimeAsync(1_000)
    sockets()[1].error()
    await vi.advanceTimersByTimeAsync(2_000)

    sockets()[2].open()
    await vi.advanceTimersByTimeAsync(30_000)
    sockets()[2].close()
    await vi.advanceTimersByTimeAsync(1_000)

    expect(sockets()).toHaveLength(4)
  })

  it('caps the delay and spreads it with jitter', async () => {
    const source = createSource({ maxReconnectDelayMs: 4000, random: () => 0 })

    source.subscribe(vi.fn())
    await connected()
    for (const wait of [500, 1000, 2000, 2000]) {
      lastSocket().error()
      await vi.advanceTimersByTimeAsync(wait)
    }

    expect(sockets()).toHaveLength(5)
  })
})

describe('createAgentEventSource reconnect', () => {
  it('drops the open socket and connects again with a freshly read credential', async () => {
    const tokens = ['account-a', 'account-b']
    const source = createSource({
      getAuthParams: async () => tokenParams(tokens.shift() ?? ''),
    })
    source.subscribe(vi.fn())
    await connected()
    sockets()[0].open()

    source.reconnect()
    await connected()

    expect(sockets()[0].readyState).toBe(FakeSocket.CLOSED)
    expect(sockets()).toHaveLength(2)
    expect(new URL(sockets()[1].url).searchParams.get('token')).toBe(
      'account-b',
    )
  })

  it('opens the socket with the newer token when a reconnect lands while the first token is read', async () => {
    const pending: ((token: string) => void)[] = []
    const source = createSource({
      getAuthParams: () =>
        new Promise((resolve) =>
          pending.push((token) => resolve(tokenParams(token))),
        ),
    })

    source.subscribe(vi.fn())
    source.reconnect()
    pending[0]('account-a')
    await connected()
    pending[1]('account-b')
    await connected()

    expect(
      sockets().map((socket) => new URL(socket.url).searchParams.get('token')),
    ).toEqual(['account-b'])
  })

  it('opens nothing when no one is listening', async () => {
    const source = createSource()

    source.reconnect()
    await connected()

    expect(sockets()).toHaveLength(0)
  })
})

describe('createAgentEventSource token', () => {
  it('presents the caller credential as ?token=, read afresh on every connect', async () => {
    const tokens = ['first', 'second']
    const source = createSource({
      getAuthParams: async () => tokenParams(tokens.shift() ?? ''),
    })

    source.subscribe(vi.fn())
    await connected()
    sockets()[0].open()
    sockets()[0].close()
    await vi.advanceTimersByTimeAsync(1000)

    expect(new URL(sockets()[0].url).searchParams.get('token')).toBe('first')
    expect(new URL(sockets()[1].url).searchParams.get('token')).toBe('second')
  })

  it('connects without a token when the read returns no credential', async () => {
    const source = createSource({
      getAuthParams: async () => new URLSearchParams(),
    })

    source.subscribe(vi.fn())
    await connected()

    expect(new URL(lastSocket().url).searchParams.has('token')).toBe(false)
  })

  it('opens no socket while the auth read keeps rejecting', async () => {
    const getAuthParams = vi.fn(async (): Promise<URLSearchParams | null> => {
      throw new Error('token refresh failed')
    })
    const source = createSource({ getAuthParams })

    source.subscribe(vi.fn())
    await connected()
    await vi.advanceTimersByTimeAsync(1000 + 2000 + 4000)

    expect(getAuthParams).toHaveBeenCalledTimes(4)
    expect(sockets()).toHaveLength(0)
  })

  it('opens the socket with the credential once a later auth read succeeds', async () => {
    const reads: (() => Promise<URLSearchParams | null>)[] = [
      async () => {
        throw new Error('token refresh failed')
      },
      async () => tokenParams('recovered'),
    ]
    const source = createSource({
      getAuthParams: () => reads.shift()?.() ?? Promise.resolve(null),
    })
    const status = vi.fn()
    source.onStatus(status)

    source.subscribe(vi.fn())
    await connected()
    expect(sockets()).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(1000)
    sockets()[0].open()

    expect(
      sockets().map((socket) => new URL(socket.url).searchParams.get('token')),
    ).toEqual(['recovered'])
    expect(status.mock.calls).toEqual([[false], [false], [true]])
  })

  it('opens nothing when no one can authenticate the socket', async () => {
    const source = createSource({ getAuthParams: async () => null })

    source.subscribe(vi.fn())
    await connected()

    expect(sockets()).toHaveLength(0)
  })

  it('opens the socket once a later read supplies the missing credential', async () => {
    const reads: (() => Promise<URLSearchParams | null>)[] = [
      async () => null,
      async () => tokenParams('signed-in'),
    ]
    const source = createSource({
      getAuthParams: () => reads.shift()?.() ?? Promise.resolve(null),
    })

    source.subscribe(vi.fn())
    await connected()
    expect(sockets()).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(1000)

    expect(
      sockets().map((socket) => new URL(socket.url).searchParams.get('token')),
    ).toEqual(['signed-in'])
  })

  it('reconnects after an auth read that never settles', async () => {
    const reads: (() => Promise<URLSearchParams | null>)[] = [
      () => new Promise<URLSearchParams | null>(() => {}),
      async () => tokenParams('recovered'),
    ]
    const source = createSource({
      getAuthParams: () => reads.shift()?.() ?? Promise.resolve(null),
    })

    source.subscribe(vi.fn())
    await connected()
    expect(sockets()).toHaveLength(0)

    source.reconnect()
    await connected()

    expect(
      sockets().map((socket) => new URL(socket.url).searchParams.get('token')),
    ).toEqual(['recovered'])
  })

  it('carries every auth param onto the socket URL', async () => {
    const source = createAgentEventSource({
      endpoint: '/api/agent/events',
      getAuthParams: async () => new URLSearchParams({ workspace_id: 'ws-1' }),
    })

    source.subscribe(vi.fn())
    await connected()

    const params = new URL(lastSocket().url).searchParams
    expect(params.get('workspace_id')).toBe('ws-1')
    expect(params.has('token')).toBe(false)
  })

  it('opens nothing when the last listener leaves while the token is read', async () => {
    const source = createSource({ getAuthParams: async () => tokenParams('t') })

    source.subscribe(vi.fn())()
    await connected()

    expect(sockets()).toHaveLength(0)
  })

  it('opens exactly one socket when a listener returns while the token is read', async () => {
    const source = createSource({ getAuthParams: async () => tokenParams('t') })

    source.subscribe(vi.fn())()
    source.subscribe(vi.fn())
    await connected()

    expect(sockets()).toHaveLength(1)
  })
})

describe('createAgentEventSource send', () => {
  it('reports false before the socket is open and writes nothing', async () => {
    const source = createSource()
    source.subscribe(vi.fn())
    await connected()

    expect(source.send('{"type":"doc_subscribe"}')).toBe(false)
    expect(lastSocket().send).not.toHaveBeenCalled()
  })

  it('writes the frame verbatim on the open socket and reports true', async () => {
    const source = createSource()
    source.subscribe(vi.fn())
    await connected()
    lastSocket().open()

    expect(source.send('{"type":"doc_subscribe"}')).toBe(true)
    expect(lastSocket().send).toHaveBeenCalledWith('{"type":"doc_subscribe"}')
  })
  it('does not open a second socket when a stale auth read settles mid-reconnect', async () => {
    // The stale read's `finally` used to clear `connecting` unconditionally, releasing
    // the latch held by the newer generation's in-flight read. A subscribe arriving in
    // that window started a third read, and both survivors called open(), so the second
    // overwrote `socket` and the first stayed connected forever with every handler
    // bailing on `socket !== current`.
    const pending: Array<(params: URLSearchParams) => void> = []
    const source = createSource({
      getAuthParams: () =>
        new Promise<URLSearchParams>((resolve) => pending.push(resolve)),
    })

    source.subscribe(() => {})
    await connected()
    expect(pending).toHaveLength(1)

    source.reconnect()
    await connected()
    expect(pending).toHaveLength(2)

    pending[0](tokenParams('stale'))
    await connected()

    source.subscribe(() => {})
    await connected()
    expect(pending).toHaveLength(2)

    pending[1](tokenParams('current'))
    await connected()
    pending.at(-1)?.(tokenParams('extra'))
    await connected()

    expect(sockets()).toHaveLength(1)
    expect(lastSocket().url).toContain('token=current')
  })
  it('does not open a second socket when a subscribe lands as the auth read settles', async () => {
    // The window this closes is one microtask wide: with the latch released inside
    // readAuth, it was already false by the time connect() resumed, so a subscribe()
    // arriving in between started a second read in the SAME generation. Both reached
    // open() and the second overwrote `socket`, orphaning the first.
    const pending: Array<(params: URLSearchParams) => void> = []
    const source = createSource({
      getAuthParams: () =>
        new Promise<URLSearchParams>((resolve) => pending.push(resolve)),
    })

    source.subscribe(() => {})
    await connected()
    expect(pending).toHaveLength(1)

    pending[0](tokenParams('first'))
    await Promise.resolve()
    source.subscribe(() => {})
    await connected()
    pending.at(-1)?.(tokenParams('second'))
    await connected()

    expect(sockets()).toHaveLength(1)
  })
  it('reports an auth read that keeps failing once per run, not once per backoff', async () => {
    const failure = new Error('refresh rejected')
    const reportFailure = vi.fn()
    const source = createSource({
      getAuthParams: () => Promise.reject(failure),
      reportFailure,
    })

    source.subscribe(() => {})
    await connected()
    await vi.advanceTimersByTimeAsync(120_000)

    expect(reportFailure.mock.calls).toEqual([[failure, 'auth_read']])
  })

  it('reports a refused socket by name, without the credentialed URL', async () => {
    const reportFailure = vi.fn()
    const refusal = new SyntaxError(
      "The URL 'ws://host/api/agent/events?token=secret-value' is invalid.",
    )
    const RealSocket = globalThis.WebSocket
    vi.stubGlobal(
      'WebSocket',
      class {
        constructor() {
          throw refusal
        }
      },
    )
    try {
      const source = createSource({
        reportFailure,
        getAuthParams: async () => tokenParams('secret-value'),
      })
      source.subscribe(() => {})
      await connected()

      expect(reportFailure).toHaveBeenCalledOnce()
      const [reported, failure] = reportFailure.mock.calls[0]
      expect(failure).toBe('socket_construct')
      expect(reported).not.toBe(refusal)
      expect((reported as Error).message).toContain('SyntaxError')
      expect(JSON.stringify(reported)).not.toContain('secret-value')
      expect((reported as Error).message).not.toContain('secret-value')
    } finally {
      vi.stubGlobal('WebSocket', RealSocket)
    }
  })

  it('reports again after a socket that opened ends the failure run', async () => {
    const failure = new Error('refresh rejected')
    const reportFailure = vi.fn()
    const getAuthParams = vi
      .fn<() => Promise<URLSearchParams | null>>()
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(tokenParams('good'))
      .mockRejectedValue(failure)
    const source = createSource({ getAuthParams, reportFailure })

    source.subscribe(() => {})
    await connected()
    expect(reportFailure).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(30_000)
    lastSocket().open()
    await connected()
    await vi.advanceTimersByTimeAsync(30_000)
    lastSocket().close()
    await vi.advanceTimersByTimeAsync(30_000)

    expect(reportFailure).toHaveBeenCalledTimes(2)
  })
  it('reports each failure kind once, so an alternating run does not report every attempt', async () => {
    const reportFailure = vi.fn()
    const authFailure = new Error('refresh rejected')
    let refuse = false
    const RealSocket = globalThis.WebSocket
    vi.stubGlobal(
      'WebSocket',
      class {
        constructor() {
          throw new SyntaxError('refused')
        }
      },
    )
    try {
      const source = createSource({
        reportFailure,
        getAuthParams: async () => {
          refuse = !refuse
          if (refuse) throw authFailure
          return tokenParams('ok')
        },
      })
      source.subscribe(() => {})
      await connected()
      await vi.advanceTimersByTimeAsync(300_000)

      const kinds = reportFailure.mock.calls.map(([, failure]) => failure)
      expect(kinds).toEqual(
        expect.arrayContaining(['auth_read', 'socket_construct']),
      )
      expect(kinds).toHaveLength(2)
    } finally {
      vi.stubGlobal('WebSocket', RealSocket)
    }
  })

  it('does not report an auth read that a reconnect already superseded', async () => {
    const reportFailure = vi.fn()
    const pending: Array<(params: URLSearchParams) => void> = []
    const rejecters: Array<(error: unknown) => void> = []
    const source = createSource({
      reportFailure,
      getAuthParams: () =>
        new Promise<URLSearchParams>((resolve, reject) => {
          pending.push(resolve)
          rejecters.push(reject)
        }),
    })

    source.subscribe(() => {})
    await connected()
    source.reconnect()
    await connected()
    pending[1]?.(tokenParams('current'))
    await connected()

    rejecters[0]?.(new Error('stale refresh rejected'))
    await connected()

    expect(reportFailure).not.toHaveBeenCalled()
    expect(sockets()).toHaveLength(1)
  })

  it("reports a new identity's failure after a reconnect clears the run", async () => {
    const failure = new Error('refresh rejected')
    const reportFailure = vi.fn()
    const source = createSource({
      reportFailure,
      getAuthParams: () => Promise.reject(failure),
    })

    source.subscribe(() => {})
    await connected()
    expect(reportFailure).toHaveBeenCalledOnce()

    source.reconnect()
    await connected()

    expect(reportFailure).toHaveBeenCalledTimes(2)
  })

  it('keeps recovering after a reporter throws', async () => {
    const getAuthParams = vi
      .fn<() => Promise<URLSearchParams | null>>()
      .mockRejectedValueOnce(new Error('refresh rejected'))
      .mockResolvedValue(tokenParams('recovered'))
    const source = createSource({
      getAuthParams,
      reportFailure: () => {
        throw new Error('reporter exploded')
      },
    })

    source.subscribe(() => {})
    await connected()
    expect(sockets()).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(30_000)

    expect(lastSocket().url).toContain('token=recovered')
  })
})
