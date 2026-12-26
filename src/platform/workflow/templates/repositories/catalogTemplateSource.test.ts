import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'
import { useSystemStatsStore } from '@/stores/systemStatsStore'
import {
  fetchCatalogTemplateIndex,
  fetchCatalogTemplatePage,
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
      category: { key: 'foundation-image', title: 'Image' },
    },
  ],
}

const fullList = { snapshot_id: 'snap-1', logoUrls: {}, categories: [] }

const fetchMock = vi.mocked(fetch)

function respond(status: number, body: unknown) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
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
      new AbortController().signal,
    )

    expect(result).toEqual({ ok: true, value: expect.objectContaining(page) })
    const url = requestedUrl()
    expect(url.pathname).toBe('/api/v1/catalog/templates')
    expect([...url.searchParams]).toEqual([
      ['is_app', 'false'],
      ['locale', 'ja'],
      ['q', 'flux'],
      ['sort', 'relevance'],
      ['surface', 'local_templates'],
      ['tag', 'Image'],
      ['tag', 'Video'],
    ])
    const init = fetchMock.mock.calls[0][1]
    expect(init?.credentials).toBe('omit')
  })

  it.for([
    {
      distribution: 'cloud',
      flags: { template_catalog: true },
      expected: false,
    },
    {
      distribution: 'localhost',
      flags: { template_catalog: true },
      expected: true,
    },
    {
      distribution: 'localhost',
      flags: { template_catalog: false },
      expected: false,
    },
    { distribution: 'localhost', flags: {}, expected: undefined },
  ])(
    'reads the server catalog flag as $expected on $distribution with $flags',
    async ({ distribution, flags, expected }) => {
      vi.stubGlobal('__DISTRIBUTION__', distribution)
      vi.resetModules()
      const { api } = await import('@/scripts/api')
      const source = await import('./catalogTemplateSource')
      api.serverFeatureFlags.value = flags
      api.serverFeatureFlagsSettled.value = true

      expect(source.serverHasTemplateCatalog()).toBe(expected)
    },
  )

  it.for([
    { name: 'accepted', answer: async () => new Response(null), ok: true },
    {
      name: 'refused',
      answer: async () => new Response(null, { status: 429 }),
      ok: false,
    },
    {
      name: 'unreachable',
      answer: async () => Promise.reject(new TypeError('offline')),
      ok: false,
    },
  ])(
    'returns ok $ok for a refresh the server $name',
    async ({ answer, ok }) => {
      fetchMock.mockImplementation(answer)
      const { refreshTemplateCatalog } = await import('./catalogTemplateSource')

      expect(await refreshTemplateCatalog()).toMatchObject({ ok })
    },
  )

  describe('per distribution', () => {
    it.for([
      {
        distribution: 'cloud',
        os: 'win32',
        surface: 'cloud_templates',
        distributions: [],
        usageSource: 'comfy-cloud',
      },
      {
        distribution: 'localhost',
        os: 'win32',
        surface: 'local_templates',
        distributions: ['local'],
        usageSource: 'comfy-local',
      },
      {
        distribution: 'localhost',
        os: 'win32',
        desktopBridge: true,
        surface: 'local_templates',
        distributions: ['local'],
        usageSource: 'comfy-desktop',
      },
      {
        distribution: 'desktop',
        os: 'win32',
        surface: 'local_templates',
        distributions: ['desktop', 'windows'],
        usageSource: 'comfy-desktop',
      },
      {
        distribution: 'desktop',
        os: 'darwin',
        surface: 'local_templates',
        distributions: ['desktop', 'mac'],
        usageSource: 'comfy-desktop',
      },
    ])(
      'asks $distribution on $os (Desktop bridge: $desktopBridge) for its surface and distribution',
      async ({
        distribution,
        os,
        desktopBridge,
        surface,
        distributions,
        usageSource,
      }) => {
        vi.stubGlobal('__DISTRIBUTION__', distribution)
        if (desktopBridge) vi.stubGlobal('__comfyDesktop2', {})
        vi.resetModules()
        const source = await import('./catalogTemplateSource')
        respond(200, page)

        await source.fetchCatalogTemplatePage(
          { distribution: source.catalogDistribution(() => os) },
          'en',
          new AbortController().signal,
        )

        const url = requestedUrl()
        expect(url.searchParams.get('surface')).toBe(surface)
        expect(url.searchParams.getAll('distribution')).toEqual(distributions)
        expect(fetchMock.mock.calls[0][1]?.headers).toEqual({
          'Comfy-Usage-Source': usageSource,
        })
      },
    )
  })

  describe("with Cloud's ComfyUI version", () => {
    async function requestWith(
      distribution: string,
      comfyuiVersion: string | undefined
    ) {
      vi.spyOn(api, 'getSystemStats').mockReturnValue(new Promise(() => {}))
      useSystemStatsStore().systemStats =
        comfyuiVersion === undefined
          ? null
          : fromPartial({ system: { comfyui_version: comfyuiVersion } })
      vi.stubGlobal('__DISTRIBUTION__', distribution)
      vi.resetModules()
      const source = await import('./catalogTemplateSource')
      respond(200, page)
      await source.fetchCatalogTemplatePage(
        {},
        'en',
        new AbortController().signal
      )
      respond(200, fullList)
      await source.fetchCatalogTemplateIndex('en', new AbortController().signal)
      return fetchMock.mock.calls.map(([input]) =>
        new URL(String(input), 'https://cloud.comfy.org').searchParams.get(
          'comfyui_version'
        )
      )
    }

    it.for([
      { distribution: 'cloud', version: 'v0.3.60', sent: '0.3.60' },
      { distribution: 'cloud', version: '0.3.60', sent: '0.3.60' },
      { distribution: 'cloud', version: undefined, sent: null },
      { distribution: 'cloud', version: '0.3.60-rc1', sent: null },
      { distribution: 'cloud', version: 'v0.3', sent: null },
      { distribution: 'localhost', version: '0.3.60', sent: null },
      { distribution: 'desktop', version: '0.3.60', sent: null }
    ])(
      'sends comfyui_version $sent on $distribution when the server runs $version',
      async ({ distribution, version, sent }) => {
        expect(await requestWith(distribution, version)).toEqual([sent, sent])
      }
    )
  })

  it('asks for the full list in full-list mode', async () => {
    respond(200, fullList)

    const result = await fetchCatalogTemplateIndex(
      'en',
      new AbortController().signal,
    )

    expect(result).toEqual({
      ok: true,
      value: fullList,
      origin: { source: 'catalog' },
    })
    expect([...requestedUrl().searchParams]).toEqual([
      ['locale', 'en'],
      ['surface', 'local_templates'],
      ['view', 'full'],
    ])
  })

  it.for<{
    name: string
    headers: Record<string, string>
    origin: unknown
  }>([
    {
      name: 'a cache the server could not check',
      headers: {
        'X-Comfy-Template-Source': 'cache',
        'X-Comfy-Template-Fetched-At': '1796000000',
        'X-Catalog-Snapshot': 'snap-1',
      },
      origin: { source: 'cache', fetchedAt: 1796000000, snapshotId: 'snap-1' },
    },
    {
      name: 'an unknown source and no fetch time',
      headers: { 'X-Comfy-Template-Source': 'elsewhere' },
      origin: { source: 'catalog' },
    },
  ])(
    'reads where the full list came from for $name',
    async ({ headers, origin }) => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify(fullList), {
          headers: { 'content-type': 'application/json', ...headers },
        }),
      )

      await expect(
        fetchCatalogTemplateIndex('en', new AbortController().signal),
      ).resolves.toEqual({ ok: true, value: fullList, origin })
    },
  )

  it.for([
    {
      name: 'a 503',
      status: 503,
      body: { code: 'CATALOG_NOT_READY' },
      failure: { reason: 'http', status: 503 },
    },
    {
      name: 'a 404',
      status: 404,
      body: {},
      failure: { reason: 'http', status: 404 },
    },
    {
      name: 'an answer without items',
      status: 200,
      body: { snapshot_id: 's', total: 0 },
      failure: { reason: 'parse' },
    },
    {
      name: 'an answer that is not JSON',
      status: 200,
      body: undefined,
      failure: { reason: 'parse' },
    },
  ])('reports $failure.reason for $name', async ({ status, body, failure }) => {
    fetchMock.mockResolvedValue(
      new Response(body === undefined ? '<html>' : JSON.stringify(body), {
        status,
      }),
    )

    await expect(
      fetchCatalogTemplatePage({}, 'en', new AbortController().signal),
    ).resolves.toEqual({ ok: false, failure })
  })

  it('reports offline when the request does not reach the server', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))

    await expect(
      fetchCatalogTemplatePage({}, 'en', new AbortController().signal),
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
      fetchCatalogTemplatePage({}, 'en', new AbortController().signal),
    ).resolves.toEqual({ ok: false, failure: { reason: 'timeout' } })
    expect(timeoutSpy).toHaveBeenCalledWith(5000)
  })

  it.for([
    { name: 'the caller stops it', stop: 'caller', reason: 'aborted' },
    { name: 'the 5 s timeout ends it', stop: 'timeout', reason: 'timeout' },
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
        fetchCatalogTemplatePage({}, 'en', caller.signal),
      ).resolves.toEqual({ ok: false, failure: { reason } })
    },
  )

  it('reports aborted when the caller stops the request', async () => {
    const caller = new AbortController()
    fetchMock.mockImplementation((_input, init) => {
      caller.abort()
      return Promise.reject(init?.signal?.reason)
    })

    await expect(
      fetchCatalogTemplatePage({}, 'en', caller.signal),
    ).resolves.toEqual({ ok: false, failure: { reason: 'aborted' } })
  })
})
