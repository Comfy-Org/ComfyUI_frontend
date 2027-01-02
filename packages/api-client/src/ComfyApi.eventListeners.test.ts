import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import { ComfyApi } from './ComfyApi'
import type { ComfyApiPorts } from './ComfyApi'

const ports: ComfyApiPorts = {
  isCloud: false,
  featureFlagOverride: () => undefined,
  onFreeMemory: () => {},
}

describe('ComfyApi event listener error isolation', () => {
  it('does not let a throwing listener abort dispatch to other listeners', () => {
    const api = new ComfyApi(ports)
    const calls: string[] = []

    api.addEventListener('reconnected', () => {
      calls.push('a')
      throw new Error('boom from a custom node')
    })
    api.addEventListener('reconnected', () => {
      calls.push('b')
    })

    expect(() => api.dispatchCustomEvent('reconnected')).not.toThrow()
    // The second listener still runs even though the first threw.
    expect(calls).toEqual(['a', 'b'])
    expect(console.warn).toHaveBeenCalledOnce()
    expect(String(vi.mocked(console.warn).mock.calls[0][0])).toContain(
      'reconnected',
    )
    // The thrown error itself is logged (second arg) for debugging.
    expect(vi.mocked(console.warn).mock.calls[0][1]).toBeInstanceOf(Error)
  })

  it('preserves the native `this` binding when invoking listeners', () => {
    const api = new ComfyApi(ports)
    const listener = vi.fn()
    api.addEventListener('reconnected', listener)
    api.dispatchCustomEvent('reconnected')
    // Native EventTarget binds `this` to the target; the wrapper must too.
    expect(listener.mock.contexts[0]).toBe(api)
  })

  it('guards async listener rejections and logs the error object', async () => {
    const api = new ComfyApi(ports)
    const err = new Error('async boom')

    api.addEventListener('reconnected', () => Promise.reject(err))
    api.dispatchCustomEvent('reconnected')

    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled())
    expect(vi.mocked(console.warn).mock.calls[0][1]).toBe(err)
  })

  it('guards bare PromiseLike thenables (no .catch method) without throwing', async () => {
    const api = new ComfyApi(ports)
    const err = new Error('thenable boom')

    api.addEventListener('reconnected', () => ({
      then(_onFulfilled: unknown, onRejected: (e: unknown) => void) {
        onRejected(err)
        return this
      },
    }))
    expect(() => api.dispatchCustomEvent('reconnected')).not.toThrow()

    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled())
    expect(vi.mocked(console.warn).mock.calls[0][1]).toBe(err)
  })

  it('supports EventListenerObject ({ handleEvent }) listeners', () => {
    const api = new ComfyApi(ports)
    const handleEvent = vi.fn()

    api.addEventListener(
      'reconnected',
      fromPartial<() => void>({
        handleEvent,
      }),
    )
    api.dispatchCustomEvent('reconnected')

    expect(handleEvent).toHaveBeenCalledOnce()
  })

  it('logs at warn, not error (RUM collects console.error by default)', () => {
    const api = new ComfyApi(ports)

    api.addEventListener('reconnected', () => {
      throw new Error('boom')
    })
    api.dispatchCustomEvent('reconnected')

    expect(console.error).not.toHaveBeenCalled()
  })

  it('removeEventListener still removes a guarded listener', () => {
    const api = new ComfyApi(ports)
    const handler = vi.fn()

    api.addEventListener('reconnected', handler)
    api.dispatchCustomEvent('reconnected')
    expect(handler).toHaveBeenCalledTimes(1)

    api.removeEventListener('reconnected', handler)
    api.dispatchCustomEvent('reconnected')
    // Not called a second time — the wrapper was matched and removed.
    expect(handler).toHaveBeenCalledTimes(1)
  })
})

describe('ComfyApi b_preview deprecation', () => {
  it('does not warn for b_preview_with_metadata listeners', () => {
    const api = new ComfyApi(ports)
    api.addEventListener('b_preview_with_metadata', () => {})
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('warns once per session for b_preview listeners and still delivers the event', () => {
    const api = new ComfyApi(ports)
    const first = vi.fn()
    const second = vi.fn()

    api.addEventListener('b_preview', first)
    expect(console.warn).toHaveBeenCalledOnce()

    api.addEventListener('b_preview', second)
    new ComfyApi(ports).addEventListener('b_preview', () => {})
    expect(console.warn).toHaveBeenCalledOnce()
    const warning = String(vi.mocked(console.warn).mock.calls[0][0])
    expect(warning).toContain('b_preview_with_metadata')
    expect(warning).toContain("Keep 'b_preview' for legacy-only producers")
    expect(warning).toContain('deduplicate by Blob identity')

    const blob = new Blob(['x'], { type: 'image/png' })
    api.dispatchCustomEvent('b_preview', blob)
    expect(first).toHaveBeenCalledOnce()
    expect(first.mock.calls[0][0].detail).toBe(blob)
    expect(second).toHaveBeenCalledOnce()
  })
})
