import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ComfyApi } from './ComfyApi'
import type { ComfyApiPorts } from './ComfyApi'

const ports: ComfyApiPorts = {
  isCloud: false,
  featureFlagOverride: () => undefined,
  onFreeMemory: () => {},
}

const promptPolls = () =>
  vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/prompt'))
    .length

describe('ComfyApi status poll', () => {
  let failSocket: () => void

  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(fetch).mockReset()
    vi.stubGlobal(
      'WebSocket',
      vi.fn(function (this: Record<string, unknown>) {
        Object.assign(this, {
          readyState: 0,
          send: vi.fn(),
          close: vi.fn(),
          removeEventListener: vi.fn(),
          addEventListener: (event: string, handler: () => void) => {
            if (event === 'error') failSocket = handler
          },
        })
      }),
    )
  })

  it('stops polling once the server refuses the credentials', async () => {
    vi.mocked(fetch).mockImplementation(() =>
      Promise.resolve(new Response(null, { status: 403 })),
    )
    const api = new ComfyApi(ports)
    const onStatus = vi.fn()
    api.addCustomEventListener('status', onStatus)
    await api.init()

    failSocket()
    await vi.advanceTimersByTimeAsync(1_000)
    const pollsAtRefusal = promptPolls()
    await vi.advanceTimersByTimeAsync(10_000)

    expect(pollsAtRefusal).toBeGreaterThan(0)
    expect(promptPolls()).toBe(pollsAtRefusal)
    expect(onStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ detail: null }),
    )
  })

  it('drops a tick still in flight once a refusal stops the poll', async () => {
    let finishFirst: (response: Response) => void = () => {}
    vi.mocked(fetch)
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finishFirst = resolve
          }),
      )
      .mockImplementation(() =>
        Promise.resolve(new Response(null, { status: 403 })),
      )
    const api = new ComfyApi(ports)
    const onStatus = vi.fn()
    api.addCustomEventListener('status', onStatus)
    await api.init()

    failSocket()
    await vi.advanceTimersByTimeAsync(2_000)
    finishFirst(
      new Response(JSON.stringify({ exec_info: { queue_remaining: 0 } }), {
        status: 200,
      }),
    )
    await vi.advanceTimersByTimeAsync(0)

    expect(onStatus).toHaveBeenCalledOnce()
    expect(onStatus).toHaveBeenCalledWith(
      expect.objectContaining({ detail: null }),
    )
  })

  it('runs one poll per client while reads succeed', async () => {
    vi.mocked(fetch).mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ exec_info: { queue_remaining: 0 } }), {
          status: 200,
        }),
      ),
    )
    const api = new ComfyApi(ports)
    await api.init()

    failSocket()
    failSocket()
    await vi.advanceTimersByTimeAsync(3_000)

    expect(promptPolls()).toBe(3)
  })
})
