import { describe, expect, it, vi } from 'vitest'

import {
  fetchCatalogTemplateIndex,
  fetchCatalogTemplatePage
} from '@/platform/workflow/templates/repositories/catalogTemplateSource'

const page = {
  snapshot_id: 'snap-1',
  total: 1,
  items: [
    {
      name: 'image_z_image_turbo',
      title: 'Z-Image-Turbo',
      description: 'Fast text to image',
      mediaType: 'image',
      mediaSubtype: 'webp',
      workflowUrl: '/api/v1/catalog/media/uid/1',
      workflowSha256: 'abc',
      thumbnailUrls: [],
      inputUrls: {},
      inputSha256: {},
      category: { key: 'foundation-image', title: 'Image' }
    }
  ]
}

const fullList = { snapshot_id: 'snap-1', logoUrls: {}, categories: [] }

const fetchMock = vi.mocked(fetch)

function respond(status: number, body: unknown) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' }
    })
  )
}

function requestedUrl(): URL {
  const [input] = fetchMock.mock.calls[0]
  return new URL(String(input), 'https://cloud.comfy.org')
}

describe('catalogTemplateSource', () => {
  it('asks for one page with a plain request and no sign-in data', async () => {
    respond(200, page)

    const result = await fetchCatalogTemplatePage(
      { q: 'flux', tag: ['Video', 'Image'], is_app: false, sort: 'relevance' },
      'ja',
      new AbortController().signal
    )

    expect(result).toEqual({ ok: true, value: expect.objectContaining(page) })
    const url = requestedUrl()
    expect(url.pathname).toBe('/api/v1/catalog/templates')
    expect([...url.searchParams]).toEqual([
      ['is_app', 'false'],
      ['locale', 'ja'],
      ['q', 'flux'],
      ['sort', 'relevance'],
      ['surface', 'cloud_templates'],
      ['tag', 'Image'],
      ['tag', 'Video']
    ])
    const init = fetchMock.mock.calls[0][1]
    expect(init?.credentials).toBe('omit')
    expect(init?.headers).toEqual({ 'Comfy-Usage-Source': 'comfy-cloud' })
  })

  it('asks for the full list in full-list mode', async () => {
    respond(200, fullList)

    const result = await fetchCatalogTemplateIndex(
      'en',
      new AbortController().signal
    )

    expect(result).toEqual({ ok: true, value: fullList })
    expect(requestedUrl().searchParams.get('view')).toBe('full')
  })

  it.for([
    {
      name: 'a 503',
      status: 503,
      body: { code: 'CATALOG_NOT_READY' },
      failure: { reason: 'http', status: 503 }
    },
    {
      name: 'a 404',
      status: 404,
      body: {},
      failure: { reason: 'http', status: 404 }
    },
    {
      name: 'an answer without items',
      status: 200,
      body: { snapshot_id: 's', total: 0 },
      failure: { reason: 'parse' }
    },
    {
      name: 'an answer that is not JSON',
      status: 200,
      body: undefined,
      failure: { reason: 'parse' }
    }
  ])('reports $failure.reason for $name', async ({ status, body, failure }) => {
    fetchMock.mockResolvedValue(
      new Response(body === undefined ? '<html>' : JSON.stringify(body), {
        status
      })
    )

    await expect(
      fetchCatalogTemplatePage({}, 'en', new AbortController().signal)
    ).resolves.toEqual({ ok: false, failure })
  })

  it('reports offline when the request does not reach the server', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))

    await expect(
      fetchCatalogTemplatePage({}, 'en', new AbortController().signal)
    ).resolves.toEqual({ ok: false, failure: { reason: 'offline' } })
  })

  it('reports a timeout after 5 s', async () => {
    const timeout = new AbortController()
    const timeoutSpy = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(timeout.signal)
    fetchMock.mockImplementation((_input, init) => {
      timeout.abort()
      return Promise.reject(init?.signal?.reason)
    })

    await expect(
      fetchCatalogTemplatePage({}, 'en', new AbortController().signal)
    ).resolves.toEqual({ ok: false, failure: { reason: 'timeout' } })
    expect(timeoutSpy).toHaveBeenCalledWith(5000)
  })

  it.for([
    { name: 'the caller stops it', stop: 'caller', reason: 'aborted' },
    { name: 'the 5 s timeout ends it', stop: 'timeout', reason: 'timeout' }
  ])(
    'reports $reason when $name during the body read',
    async ({ stop, reason }) => {
      const caller = new AbortController()
      const timeout = new AbortController()
      vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
      const response = new Response('{}')
      vi.spyOn(response, 'json').mockImplementation(async () => {
        ;(stop === 'caller' ? caller : timeout).abort()
        throw new DOMException('The operation was aborted.', 'AbortError')
      })
      fetchMock.mockResolvedValue(response)

      await expect(
        fetchCatalogTemplatePage({}, 'en', caller.signal)
      ).resolves.toEqual({ ok: false, failure: { reason } })
    }
  )

  it('reports aborted when the caller stops the request', async () => {
    const caller = new AbortController()
    fetchMock.mockImplementation((_input, init) => {
      caller.abort()
      return Promise.reject(init?.signal?.reason)
    })

    await expect(
      fetchCatalogTemplatePage({}, 'en', caller.signal)
    ).resolves.toEqual({ ok: false, failure: { reason: 'aborted' } })
  })
})
