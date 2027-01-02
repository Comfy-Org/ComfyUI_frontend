import { UnauthorizedError } from '@comfyorg/api-client/ComfyApi'
import { describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'

describe('api.getSettings', () => {
  it('returns the settings payload', async () => {
    const settings = { 'Comfy.ColorPalette': 'dark' }
    vi.spyOn(api, 'fetchApi').mockResolvedValue(Response.json(settings))

    await expect(api.getSettings()).resolves.toEqual(settings)
  })

  it.for([
    {
      name: 'HTTP/2, no reason phrase',
      statusText: '',
      expected: 'Failed to load settings: 401 Unauthorized',
    },
    {
      name: 'HTTP/1.1, reason phrase present',
      statusText: 'Token Expired',
      expected: 'Failed to load settings: 401 Token Expired',
    },
  ])(
    'names the failed request on a 401 ($name)',
    async ({ statusText, expected }) => {
      vi.spyOn(api, 'fetchApi').mockResolvedValue(
        new Response(null, { status: 401, statusText }),
      )

      await expect(api.getSettings()).rejects.toThrow(UnauthorizedError)
      await expect(api.getSettings()).rejects.toThrow(expected)
    },
  )
})
