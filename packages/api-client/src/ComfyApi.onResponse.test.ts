import { describe, expect, it, vi } from 'vitest'

import { ComfyApi } from './ComfyApi'

describe('ComfyApi response port', () => {
  it('hands the host every response fetchApi resolves with, failures included', async () => {
    const refusal = new Response(null, {
      status: 503,
      headers: { 'X-Comfy-Maintenance': '1' },
    })
    vi.mocked(fetch).mockResolvedValue(refusal)
    const onResponse = vi.fn()
    const api = new ComfyApi({
      isCloud: false,
      featureFlagOverride: () => undefined,
      onFreeMemory: () => {},
      onResponse,
    })

    const response = await api.fetchApi('/jobs', { skipStatusRetry: true })

    expect(response).toBe(refusal)
    expect(onResponse).toHaveBeenCalledExactlyOnceWith(refusal)
  })
})
