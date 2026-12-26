import { describe, expect, it, vi } from 'vitest'

import { ComfyApi } from './ComfyApi'

function createApi(response: Response) {
  const api = new ComfyApi({
    isCloud: false,
    featureFlagOverride: () => undefined,
    onFreeMemory: () => {},
  })
  vi.spyOn(api, 'fetchApi').mockResolvedValue(response)
  return api
}

describe('ComfyApi.getModelFolders', () => {
  it('drops blacklisted folders from the list', async () => {
    const api = createApi(
      Response.json([
        { name: 'checkpoints', folders: [] },
        { name: 'configs', folders: [] },
        { name: 'custom_nodes', folders: [] },
      ]),
    )

    expect(await api.getModelFolders()).toEqual([
      { name: 'checkpoints', folders: [] },
    ])
  })

  it('resolves an empty list on 404', async () => {
    const api = createApi(new Response(null, { status: 404 }))

    expect(await api.getModelFolders()).toEqual([])
  })

  it.for([
    {
      name: 'an error status with a JSON body',
      response: () => Response.json({ error: 'starting' }, { status: 500 }),
    },
    {
      name: 'a body that is not a list',
      response: () => Response.json({ error: 'unexpected' }),
    },
    {
      name: 'a body that is not JSON',
      response: () => new Response('<!doctype html>'),
    },
  ])('resolves undefined for $name', async ({ response }) => {
    const api = createApi(response())

    expect(await api.getModelFolders()).toBeUndefined()
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('/experiment/models'),
    )
  })
})
