import { describe, expect, it, vi } from 'vitest'

import { ComfyApi } from './ComfyApi'
import type { ComfyApiPorts } from './ComfyApi'

const ports: ComfyApiPorts = {
  isCloud: false,
  featureFlagOverride: () => undefined,
  onFreeMemory: () => {}
}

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
    api.addEventListener('b_preview', second)

    expect(console.warn).toHaveBeenCalledOnce()
    expect(String(vi.mocked(console.warn).mock.calls[0][0])).toContain(
      'b_preview_with_metadata'
    )

    const blob = new Blob(['x'], { type: 'image/png' })
    api.dispatchCustomEvent('b_preview', blob)
    expect(first).toHaveBeenCalledOnce()
    expect(first.mock.calls[0][0].detail).toBe(blob)
    expect(second).toHaveBeenCalledOnce()
  })
})
