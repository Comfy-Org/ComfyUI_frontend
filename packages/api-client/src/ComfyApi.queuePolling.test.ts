import { assert, describe, expect, it, vi } from 'vitest'

import { ComfyApi } from './ComfyApi'
import { anonymousApiAuthProvider } from './apiAuthProvider'
import type { AuthHeader } from './authTypes'
import type { StatusWsMessageStatus } from './executionTypes'
import { fetchWithRetry } from './fetchWithRetry'
import type { WebSessionRequests } from './webSessionFetch'
import { provideWebSessionRequests } from './webSessionFetch'

function setupClient(isCloud = false) {
  const sockets: FakeWebSocket[] = []

  class FakeWebSocket extends EventTarget {
    static readonly CLOSED = 3
    readyState = 0
    binaryType = ''
    send = vi.fn()

    constructor() {
      super()
      sockets.push(this)
    }

    open() {
      expect(this.readyState).toBe(0)
      this.readyState = 1
      this.dispatchEvent(new Event('open'))
    }

    close() {
      if (this.readyState === FakeWebSocket.CLOSED) return
      this.readyState = FakeWebSocket.CLOSED
      this.dispatchEvent(new CloseEvent('close', { code: 1006 }))
    }

    failHandshake() {
      this.dispatchEvent(new Event('error'))
      this.close()
    }
  }

  vi.stubGlobal('WebSocket', FakeWebSocket)
  const api = new ComfyApi({
    isCloud,
    featureFlagOverride: () => undefined,
    onFreeMemory: () => {}
  })
  const statuses: (StatusWsMessageStatus | null)[] = []
  api.addEventListener('status', ({ detail }) => statuses.push(detail))

  function latestSocket() {
    const socket = sockets.at(-1)
    assert.exists(socket)
    return socket
  }

  async function startFallback() {
    await api.init()
    latestSocket().failHandshake()
  }

  return { api, latestSocket, startFallback, statuses }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function queueResponse(remaining: number) {
  return Response.json({ exec_info: { queue_remaining: remaining } })
}

function firstPollSignal() {
  const signal = vi.mocked(fetch).mock.calls[0]?.[1]?.signal
  assert.exists(signal)
  return signal
}

const noSessionToken: WebSessionRequests['workspaceToken'] = async () => ({
  status: 'error',
  code: 'NO_SESSION',
  retryable: false
})

function signedOutWebSession() {
  return provideWebSessionRequests({
    scope: async () => undefined,
    refreshSession: async () => {},
    workspaceId: () => undefined,
    send: (url, init) => fetch(url, init),
    ingestHeaders: async () => ({}),
    workspaceToken: noSessionToken,
    remintWorkspaceToken: noSessionToken,
    authorizeResource: async () => ({})
  })
}

describe('ComfyApi fallback queue polling', () => {
  it('stops polling /prompt once a reconnected socket opens', async () => {
    const { latestSocket, startFallback, statuses } = setupClient()
    vi.spyOn(Math, 'random').mockReturnValue(0)
    vi.mocked(fetch).mockResolvedValueOnce(queueResponse(2))

    await startFallback()
    await vi.advanceTimersByTimeAsync(300)
    latestSocket().failHandshake()
    await vi.advanceTimersByTimeAsync(700)

    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/\/api\/prompt$/),
      expect.any(Object)
    )
    expect(statuses).toEqual([{ exec_info: { queue_remaining: 2 } }])

    latestSocket().open()
    await vi.advanceTimersByTimeAsync(5_000)

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(statuses).toEqual([{ exec_info: { queue_remaining: 2 } }])
  })

  it('does not request /prompt if the socket opens before the first poll', async () => {
    const { latestSocket, startFallback, statuses } = setupClient()

    await startFallback()
    await vi.advanceTimersByTimeAsync(300)
    latestSocket().open()
    await vi.advanceTimersByTimeAsync(5_000)

    expect(fetch).not.toHaveBeenCalled()
    expect(statuses).toEqual([])
  })

  it('aborts an in-flight poll without emitting stale status when the socket opens', async () => {
    const { latestSocket, startFallback, statuses } = setupClient()
    const pending = deferred<Response>()
    vi.mocked(fetch).mockReturnValueOnce(pending.promise)

    await startFallback()
    await vi.advanceTimersByTimeAsync(1_000)
    const signal = firstPollSignal()
    expect(signal.aborted).toBe(false)

    latestSocket().open()
    expect(signal.aborted).toBe(true)
    pending.resolve(queueResponse(4))
    await vi.advanceTimersByTimeAsync(5_000)

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(statuses).toEqual([])
  })

  it('emits equal fallback snapshots and releases each completed attempt signal', async () => {
    const { startFallback, statuses } = setupClient()
    vi.mocked(fetch).mockImplementation(async () => queueResponse(0))

    await startFallback()
    await vi.advanceTimersByTimeAsync(3_000)

    expect(statuses).toEqual([
      { exec_info: { queue_remaining: 0 } },
      { exec_info: { queue_remaining: 0 } },
      { exec_info: { queue_remaining: 0 } }
    ])
    const signals = vi.mocked(fetch).mock.calls.map(([, init]) => init?.signal)
    expect(new Set(signals).size).toBe(3)
    expect(signals.map((signal) => signal?.aborted)).toEqual([true, true, true])
  })

  it.for([
    {
      name: 'network rejection',
      fail: () => Promise.reject(new TypeError('offline'))
    },
    {
      name: 'non-OK JSON',
      fail: async () => Response.json({ error: 'internal' }, { status: 500 })
    },
    {
      name: 'retryable 503',
      fail: async () => new Response(null, { status: 503 })
    }
  ])(
    'emits null on $name and recovers on the next valid poll',
    async ({ fail }) => {
      const { api, startFallback, statuses } = setupClient()
      api.setAuthProvider({
        ...anonymousApiAuthProvider,
        fetch: (input, init, _retryOn401, _lifecycle, policy) =>
          fetchWithRetry(input, init, { policy })
      })
      vi.mocked(fetch)
        .mockImplementationOnce(fail)
        .mockImplementationOnce(fail)
        .mockResolvedValueOnce(queueResponse(2))

      await startFallback()
      await vi.advanceTimersByTimeAsync(3_000)

      expect(statuses).toEqual([
        null,
        null,
        { exec_info: { queue_remaining: 2 } }
      ])
      expect(fetch).toHaveBeenCalledTimes(3)
    }
  )

  it.for([
    {
      name: 'response body',
      requestsWhileStalled: 1,
      stall: () => {
        vi.mocked(fetch).mockImplementationOnce(async (_input, init) => {
          const signal = init?.signal
          assert.exists(signal)
          return new Response(
            new ReadableStream({
              start(body) {
                signal.addEventListener(
                  'abort',
                  () => body.error(signal.reason),
                  {
                    once: true
                  }
                )
              }
            })
          )
        })
        return () => expect(firstPollSignal().aborted).toBe(true)
      }
    },
    {
      name: 'Cloud auth',
      requestsWhileStalled: 0,
      stall: (api: ComfyApi) => {
        const pending = deferred<AuthHeader | null>()
        api.setAuthProvider({
          ...anonymousApiAuthProvider,
          getAuthHeader: vi
            .fn(anonymousApiAuthProvider.getAuthHeader)
            .mockReturnValueOnce(pending.promise)
        })
        return () => pending.resolve(null)
      }
    }
  ])(
    'times out a stalled $name and resumes polling',
    async ({ requestsWhileStalled, stall }) => {
      const { api, startFallback, statuses } = setupClient(true)
      vi.mocked(fetch).mockImplementation(async () => queueResponse(1))
      const finishStall = stall(api)

      await startFallback()
      await vi.advanceTimersByTimeAsync(6_000)
      expect(fetch).toHaveBeenCalledTimes(requestsWhileStalled)
      expect(statuses).toEqual([])

      await vi.advanceTimersByTimeAsync(5_000)
      expect(statuses).toEqual([null])
      expect(fetch).toHaveBeenCalledTimes(requestsWhileStalled)

      await vi.advanceTimersByTimeAsync(1_000)
      expect(statuses).toEqual([null, { exec_info: { queue_remaining: 1 } }])
      expect(fetch).toHaveBeenCalledTimes(requestsWhileStalled + 1)

      finishStall()
      await vi.advanceTimersByTimeAsync(0)

      expect(statuses).toEqual([null, { exec_info: { queue_remaining: 1 } }])
      const lateRequests = vi
        .mocked(fetch)
        .mock.calls.slice(requestsWhileStalled + 1)
      expect(lateRequests.filter(([, init]) => !init?.signal?.aborted)).toEqual(
        []
      )
    }
  )

  it('aborts a poll before reset auth resolves and starts one loop if the replacement fails', async ({
    onTestFinished
  }) => {
    const { api, latestSocket, startFallback, statuses } = setupClient(true)
    const originalWindowName = window.name
    onTestFinished(() => {
      window.name = originalWindowName
    })
    const token = deferred<string>()
    const getAuthToken = vi.fn(async () => 'current-token')
    api.setAuthProvider({ ...anonymousApiAuthProvider, getAuthToken })
    const pending = deferred<Response>()
    vi.mocked(fetch)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(queueResponse(1))

    await startFallback()
    await vi.advanceTimersByTimeAsync(1_000)
    const signal = firstPollSignal()
    expect(signal.aborted).toBe(false)

    getAuthToken.mockReturnValueOnce(token.promise)
    const reset = api.resetSocket()
    expect(signal.aborted).toBe(true)
    pending.resolve(queueResponse(4))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(statuses).toEqual([])

    token.resolve('replacement-token')
    await reset
    latestSocket().failHandshake()
    await vi.advanceTimersByTimeAsync(1_000)

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(statuses).toEqual([{ exec_info: { queue_remaining: 1 } }])
  })

  it('aborts a poll when reconnect exits unauthenticated', async ({
    onTestFinished
  }) => {
    const { api, startFallback, statuses } = setupClient(true)
    onTestFinished(signedOutWebSession())
    const token = deferred<string | undefined>()
    const getAuthToken = vi
      .fn<() => Promise<string | undefined>>()
      .mockResolvedValueOnce('token')
      .mockReturnValueOnce(token.promise)
    api.setAuthProvider({ ...anonymousApiAuthProvider, getAuthToken })
    const pending = deferred<Response>()
    vi.mocked(fetch).mockReturnValueOnce(pending.promise)

    await startFallback()
    await vi.advanceTimersByTimeAsync(1_000)
    const signal = firstPollSignal()
    expect(signal.aborted).toBe(false)

    token.resolve(undefined)
    await vi.advanceTimersByTimeAsync(0)
    expect(signal.aborted).toBe(true)
    pending.resolve(queueResponse(4))
    await vi.advanceTimersByTimeAsync(5_000)

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(statuses).toEqual([])
  })
})
