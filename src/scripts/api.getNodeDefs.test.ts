import { describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'

describe('api.getNodeDefs', () => {
  it('serves the prefetched response once, then fetches fresh definitions', async () => {
    vi.spyOn(api, 'fetchApi')
      .mockResolvedValueOnce(Response.json({ KSampler: { name: 'KSampler' } }))
      .mockResolvedValueOnce(
        Response.json({ VAEDecode: { name: 'VAEDecode' } }),
      )

    api.prefetchNodeDefs()
    api.prefetchNodeDefs()

    await expect(api.getNodeDefs()).resolves.toEqual({
      KSampler: { name: 'KSampler' },
    })
    await expect(api.getNodeDefs()).resolves.toEqual({
      VAEDecode: { name: 'VAEDecode' },
    })
    expect(api.fetchApi).toHaveBeenCalledTimes(2)
  })
  it.for([
    {
      prefetch: 'was rejected',
      settle: () => Promise.reject(new TypeError('Failed to fetch')),
    },
    {
      prefetch: 'got a server error',
      settle: () =>
        Promise.resolve(new Response('upstream down', { status: 503 })),
    },
    {
      prefetch: 'got a server error whose body never ends',
      settle: () =>
        Promise.resolve(new Response(new ReadableStream(), { status: 503 })),
    },
    {
      prefetch: 'lost its body after a successful status',
      settle: () =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              pull: (controller) =>
                controller.error(new TypeError('network error')),
            }),
          ),
        ),
    },
  ])(
    'fetches fresh definitions when the prefetch $prefetch',
    async ({ settle }) => {
      vi.spyOn(api, 'fetchApi')
        .mockImplementationOnce(settle)
        .mockResolvedValueOnce(
          Response.json({ KSampler: { name: 'KSampler' } }),
        )

      api.prefetchNodeDefs()

      await expect(api.getNodeDefs()).resolves.toEqual({
        KSampler: { name: 'KSampler' },
      })
    },
  )

  it('fetches fresh definitions once when the response body is not valid JSON', async () => {
    vi.spyOn(api, 'fetchApi')
      .mockResolvedValueOnce(new Response('{\n  "KSampler": {\n      '))
      .mockResolvedValueOnce(Response.json({ KSampler: { name: 'KSampler' } }))

    api.prefetchNodeDefs()

    await expect(api.getNodeDefs()).resolves.toEqual({
      KSampler: { name: 'KSampler' },
    })
    expect(api.fetchApi).toHaveBeenCalledTimes(2)
  })
  it('throws the parse error when the fresh definitions are not valid JSON either', async () => {
    vi.spyOn(api, 'fetchApi')
      .mockResolvedValueOnce(new Response('{"KSampler": `'))
      .mockResolvedValueOnce(new Response('{"KSampler": `'))

    await expect(api.getNodeDefs()).rejects.toBeInstanceOf(SyntaxError)
    expect(api.fetchApi).toHaveBeenCalledTimes(2)
  })
})
