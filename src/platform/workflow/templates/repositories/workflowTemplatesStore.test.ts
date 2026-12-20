import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { reportError } from '@comfyorg/telemetry/reportError'
import { i18n } from '@/i18n'
import { api } from '@/scripts/api'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

const sourceMocks = vi.hoisted(() => ({
  source: 'static' as 'catalog' | 'static',
  serverCatalog: false,
  telemetry: true,
  fallBackToStatic: vi.fn(),
  retryCatalog: vi.fn(),
  attempt: 0,
}))

vi.mock<unknown>(import('@comfyorg/telemetry'), () => ({
  useTelemetry: () => (sourceMocks.telemetry ? {} : null),
}))

beforeEach(() => {
  sourceMocks.attempt = 0
  sourceMocks.serverCatalog = false
  sourceMocks.telemetry = true
})

vi.mock(
  import('@/platform/workflow/templates/composables/useCatalogTemplateSource'),
  () => ({
    useCatalogTemplateSource: () => ({
      source: () => sourceMocks.source,
      fallBackToStatic: sourceMocks.fallBackToStatic,
      resumeCatalog: () => sourceMocks.source === 'catalog',
      retryCatalog: sourceMocks.retryCatalog,
      attempt: () => sourceMocks.attempt,
      endpointUrl: '/api/v1/catalog/templates',
      usageSource: 'comfy-cloud',
    }),
  }),
)

vi.mock(import('@comfyorg/telemetry/reportError'))

const apiMocks = vi.hoisted(() => {
  const getCoreWorkflowTemplates = vi.fn(
    async (_locale?: string): Promise<unknown[]> => [],
  )
  return {
    getCoreWorkflowTemplates,
    fetchCoreWorkflowTemplates: vi.fn(
      async (
        locale?: string,
      ): Promise<
        { ok: true; templates: unknown[] } | { ok: false; error: unknown }
      > => ({ ok: true, templates: await getCoreWorkflowTemplates(locale) }),
    ),
    fetchApi: vi.fn(async () => new Response(null, { status: 200 })),
  }
})

vi.mock<unknown>(import('@/scripts/api'), () => ({
  api: {
    fileURL: (route: string) => `https://cloud.example${route}`,
    getWorkflowTemplates: async () => ({}),
    getCoreWorkflowTemplates: apiMocks.getCoreWorkflowTemplates,
    fetchCoreWorkflowTemplates: apiMocks.fetchCoreWorkflowTemplates,
    fetchApi: apiMocks.fetchApi,
    getServerFeature: (name: string, fallback?: unknown) =>
      name === 'template_catalog' ? sourceMocks.serverCatalog : fallback,
    serverFeatureFlagsSettled: { value: true },
  },
}))

describe('workflowTemplatesStore', () => {
  it.for([
    {
      availability: 'available',
      isLoaded: true,
      requested: 'all',
      expected: 'all',
    },
    {
      availability: 'stale with Popular available',
      isLoaded: true,
      requested: 'removed-category',
      expected: 'popular',
    },
    {
      availability: 'unavailable before categories load',
      isLoaded: false,
      requested: 'removed-category',
      expected: 'all',
    },
  ])(
    'resolves an $availability requested category to $expected',
    ({ isLoaded, requested, expected }) => {
      const store = useWorkflowTemplatesStore()
      store.isLoaded = isLoaded

      expect(store.resolveCategoryId(requested)).toBe(expected)
    },
  )

  it('preserves a loaded extension category ID', async () => {
    vi.mocked(fetch).mockImplementation(async () => Response.json({}))
    vi.spyOn(api, 'getWorkflowTemplates').mockResolvedValue({
      'custom-module': ['example'],
    })
    vi.spyOn(api, 'getCoreWorkflowTemplates').mockResolvedValue([])
    const store = useWorkflowTemplatesStore()

    await store.loadWorkflowTemplates()

    expect(store.resolveCategoryId('extension-custom-module')).toBe(
      'extension-custom-module',
    )
  })
})

describe('workflowTemplatesStore logos', () => {
  async function loadWithCatalogLogos() {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ OpenAI: 'logo/openai.png', Google: 'logo/google.png' }),
    )
    const store = useWorkflowTemplatesStore()
    await store.loadWorkflowTemplates()
    store.setCatalogLogoUrls({ OpenAI: '/api/v1/catalog/media/logo-uid/1' })
    return store
  }

  it('uses the static logo once the session falls back to the static list', async () => {
    sourceMocks.source = 'catalog'
    const store = await loadWithCatalogLogos()
    expect(store.getLogoUrl('OpenAI')).toBe(
      'https://cloud.example/api/v1/catalog/media/logo-uid/1',
    )

    sourceMocks.source = 'static'

    expect(store.getLogoUrl('OpenAI')).toBe(
      'https://cloud.example/templates/logo/openai.png',
    )
  })

  it('uses a catalog logo only for the providers the catalog lists', async () => {
    sourceMocks.source = 'catalog'
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ OpenAI: 'logo/openai.png', Google: 'logo/google.png' }),
    )
    const store = useWorkflowTemplatesStore()
    await store.loadWorkflowTemplates()
    store.setCatalogLogoUrls({
      OpenAI: '/api/v1/catalog/media/logo-uid/1',
      Unsafe: 'https://example.com/logo.png',
    })

    expect(store.getLogoUrl('OpenAI')).toBe(
      'https://cloud.example/api/v1/catalog/media/logo-uid/1',
    )
    expect(store.getLogoUrl('Google')).toBe(
      'https://cloud.example/templates/logo/google.png',
    )
    expect(store.getLogoUrl('Unsafe')).toBe('')
  })
})

describe('workflowTemplatesStore templates by name', () => {
  const catalogItem = {
    name: 'catalog-only',
    title: 'Catalog only',
    description: 'From the catalog',
    mediaType: 'image',
    mediaSubtype: 'webp',
    size: 7,
    openSource: false,
    workflowUrl: '/api/v1/catalog/media/uid/1',
    workflowSha256: 'sha',
    thumbnailUrls: [],
    inputUrls: {},
    inputSha256: {},
    category: { key: 'foundation-image', title: 'Image' },
  }

  function requestedNames(): string[][] {
    return vi
      .mocked(fetch)
      .mock.calls.map(([input]) =>
        new URL(String(input), 'https://x').searchParams.getAll('name'),
      )
  }

  it('makes no catalog call when the source is the static list', async () => {
    sourceMocks.source = 'static'
    const store = useWorkflowTemplatesStore()

    await store.resolveTemplatesByName(['catalog-only'])

    expect(fetch).not.toHaveBeenCalled()
    expect(store.getTemplateByName('catalog-only')).toBeUndefined()
  })

  it('asks once by name for a miss and then reads it from the store', async () => {
    sourceMocks.source = 'catalog'
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ snapshot_id: 's', total: 1, items: [catalogItem] }),
    )
    const store = useWorkflowTemplatesStore()

    await store.resolveTemplatesByName(['catalog-only', 'missing'])
    await store.resolveTemplatesByName(['catalog-only'])

    expect(requestedNames()).toEqual([['catalog-only', 'missing']])
    expect(store.getTemplateByName('catalog-only')).toMatchObject({
      name: 'catalog-only',
      sourceModule: 'default',
      category: 'Image',
      size: 7,
      isPartnerNode: true,
    })
    expect(store.isKnownTemplateName('catalog-only')).toBe(true)
  })

  it('asks once for each name and leaves out names the endpoint refuses', async () => {
    sourceMocks.source = 'catalog'
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ snapshot_id: 's', total: 0, items: [] }),
    )
    const store = useWorkflowTemplatesStore()

    await store.resolveTemplatesByName(['a', 'a', 'b', 'x'.repeat(201)])

    expect(requestedNames()).toEqual([['a', 'b']])
  })

  it('stops reading catalog templates after the session falls back', async () => {
    sourceMocks.source = 'catalog'
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ snapshot_id: 's', total: 1, items: [catalogItem] }),
    )
    const store = useWorkflowTemplatesStore()
    await store.resolveTemplatesByName(['catalog-only'])

    sourceMocks.source = 'static'

    expect(store.getTemplateByName('catalog-only')).toBeUndefined()
    expect(store.getDefaultTemplate('catalog-only')).toBeUndefined()
  })

  it('moves the session to the static list when the name lookup fails', async () => {
    sourceMocks.source = 'catalog'
    vi.mocked(fetch).mockResolvedValue(new Response('', { status: 503 }))
    const store = useWorkflowTemplatesStore()

    await store.resolveTemplatesByName(['catalog-only'])

    expect(sourceMocks.fallBackToStatic).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: 'http', status: 503 }),
    )
  })

  it.for([
    {
      lookup: 'name',
      run: (store: ReturnType<typeof useWorkflowTemplatesStore>) =>
        store.resolveTemplatesByName(['catalog-only']),
    },
    {
      lookup: 'popular',
      run: (store: ReturnType<typeof useWorkflowTemplatesStore>) =>
        store.resolvePopularTemplates(5),
    },
  ])(
    'keeps the catalog when a $lookup lookup from before a retry fails after it',
    async ({ run }) => {
      sourceMocks.source = 'catalog'
      vi.mocked(fetch).mockImplementation(async () => {
        sourceMocks.attempt += 1
        return new Response('', { status: 503 })
      })
      const store = useWorkflowTemplatesStore()

      await run(store)

      expect(sourceMocks.fallBackToStatic).not.toHaveBeenCalled()
      expect(apiMocks.getCoreWorkflowTemplates).not.toHaveBeenCalled()
    },
  )

  it('loads the static index after a name lookup moves the session to it', async () => {
    sourceMocks.source = 'catalog'
    sourceMocks.fallBackToStatic.mockImplementation(() => {
      sourceMocks.source = 'static'
    })
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input).includes('/api/v1/catalog/templates')
        ? new Response('', { status: 503 })
        : Response.json({}),
    )
    apiMocks.getCoreWorkflowTemplates.mockResolvedValue(staticIndex)
    const store = useWorkflowTemplatesStore()
    await store.loadWorkflowTemplates()

    await store.resolveTemplatesByName(['static-one'])

    expect(apiMocks.getCoreWorkflowTemplates).toHaveBeenCalled()
    expect(store.isKnownTemplateName('static-one')).toBe(true)
  })

  it('lists popular catalog templates for screens that need a backfill', async () => {
    sourceMocks.source = 'catalog'
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ snapshot_id: 's', total: 1, items: [catalogItemEn] }),
    )
    const store = useWorkflowTemplatesStore()

    await store.resolvePopularTemplates(5)

    const params = new URL(
      String(vi.mocked(fetch).mock.calls[0]?.[0]),
      'https://x',
    ).searchParams
    expect(params.get('category')).toBe('popular')
    expect(params.get('sort')).toBe('popular')
    expect(params.get('limit')).toBe('5')
    expect(store.catalogTemplateList.map(({ name }) => name)).toEqual([
      'catalog-only',
    ])
  })

  it('forgets catalog templates of the old language when the language changes', async () => {
    sourceMocks.source = 'catalog'
    const store = useWorkflowTemplatesStore()
    store.rememberCatalogTemplates([catalogItemEn])
    expect(store.getTemplateByName('catalog-only')).toBeDefined()

    i18n.global.locale.value = 'ja'
    await nextTick()

    expect(store.getTemplateByName('catalog-only')).toBeUndefined()
    i18n.global.locale.value = 'en'
  })

  it('reports a static index request that does not load, and tries again on the next open', async () => {
    sourceMocks.source = 'catalog'
    vi.mocked(fetch).mockImplementation(async () => Response.json({}))
    const store = useWorkflowTemplatesStore()
    await store.loadWorkflowTemplates()
    sourceMocks.source = 'static'
    const down = new Error('Network Error')
    apiMocks.fetchCoreWorkflowTemplates.mockResolvedValueOnce({
      ok: false,
      error: down,
    })

    await store.loadStaticTemplates()

    expect(reportError).toHaveBeenCalledWith(
      down,
      expect.objectContaining({
        errorType: 'failure_loading_static_templates',
      }),
    )
    apiMocks.getCoreWorkflowTemplates.mockResolvedValue(staticIndex)
    await store.loadStaticTemplates()
    expect(store.isKnownTemplateName('static-one')).toBe(true)
  })
})

describe('workflowTemplatesStore in catalog mode', () => {
  it('reads index_logo.json but not the static template index', async () => {
    sourceMocks.source = 'catalog'
    vi.mocked(fetch).mockResolvedValue(Response.json({}))
    const store = useWorkflowTemplatesStore()

    await store.loadWorkflowTemplates()

    expect(apiMocks.getCoreWorkflowTemplates).not.toHaveBeenCalled()
    expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain(
      '/templates/index_logo.json',
    )
    expect(store.isLoaded).toBe(true)
  })

  it('gives telemetry the English metadata of a catalog template', async () => {
    sourceMocks.source = 'catalog'
    const { i18n } = await import('@/i18n')
    i18n.global.locale.value = 'ja'
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        snapshot_id: 's',
        total: 1,
        items: [{ ...catalogItemEn, tags: ['Image'], models: ['Flux'] }],
      }),
    )
    const store = useWorkflowTemplatesStore()

    await store.resolveEnglishTemplates(['catalog-only'])

    expect(
      new URL(
        String(vi.mocked(fetch).mock.calls[0]?.[0]),
        'https://x',
      ).searchParams.get('locale'),
    ).toBe('en')
    expect(store.getEnglishMetadata('catalog-only')).toMatchObject({
      category: 'Image',
      tags: ['Image'],
      models: ['Flux'],
    })
    i18n.global.locale.value = 'en'
  })

  it('reports an English lookup that does not answer, and keeps the template usable', async () => {
    sourceMocks.source = 'catalog'
    i18n.global.locale.value = 'ja'
    vi.mocked(fetch).mockResolvedValue(new Response('', { status: 503 }))
    const store = useWorkflowTemplatesStore()

    await store.resolveEnglishTemplates(['catalog-only'])

    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'failure_loading_catalog_english_templates',
        tags: { reason: 'http' },
      }),
    )
    expect(sourceMocks.fallBackToStatic).not.toHaveBeenCalled()
    i18n.global.locale.value = 'en'
  })

  it('asks for no English record when this install sends no telemetry', async () => {
    sourceMocks.source = 'catalog'
    sourceMocks.telemetry = false
    i18n.global.locale.value = 'ja'
    const store = useWorkflowTemplatesStore()

    await store.resolveEnglishTemplates(['catalog-only'])

    expect(fetch).not.toHaveBeenCalled()
    expect(store.getEnglishMetadata('catalog-only')).toBeNull()
    i18n.global.locale.value = 'en'
  })

  it('asks once for the English record of a template opened twice at once', async () => {
    sourceMocks.source = 'catalog'
    const { i18n } = await import('@/i18n')
    i18n.global.locale.value = 'ja'
    vi.mocked(fetch).mockImplementation(async () =>
      Response.json({ snapshot_id: 's', total: 1, items: [catalogItemEn] }),
    )
    const store = useWorkflowTemplatesStore()

    await Promise.all([
      store.resolveEnglishTemplates(['catalog-only']),
      store.resolveEnglishTemplates(['catalog-only']),
    ])

    expect(fetch).toHaveBeenCalledOnce()
    i18n.global.locale.value = 'en'
  })

  it('loads the static index once when the dialog opens after a fallback elsewhere', async () => {
    sourceMocks.source = 'catalog'
    vi.mocked(fetch).mockImplementation(async () => Response.json({}))
    apiMocks.getCoreWorkflowTemplates.mockResolvedValue(staticIndex)
    const store = useWorkflowTemplatesStore()
    await store.loadWorkflowTemplates()

    sourceMocks.source = 'static'
    await store.loadWorkflowTemplates()
    await store.loadWorkflowTemplates()

    expect(apiMocks.getCoreWorkflowTemplates).toHaveBeenCalledOnce()
    expect(store.isKnownTemplateName('static-one')).toBe(true)
  })

  it('fetches an empty static index only once when the session never used the catalog', async () => {
    sourceMocks.source = 'static'
    vi.mocked(fetch).mockImplementation(async () => Response.json({}))
    apiMocks.getCoreWorkflowTemplates.mockResolvedValue([])
    const store = useWorkflowTemplatesStore()

    await store.loadWorkflowTemplates()
    await store.loadWorkflowTemplates()

    expect(apiMocks.getCoreWorkflowTemplates).toHaveBeenCalledOnce()
  })

  it('tries the static index again on the next open after a load that returned nothing', async () => {
    sourceMocks.source = 'catalog'
    vi.mocked(fetch).mockImplementation(async () => Response.json({}))
    const store = useWorkflowTemplatesStore()
    await store.loadWorkflowTemplates()
    sourceMocks.source = 'static'
    apiMocks.getCoreWorkflowTemplates.mockResolvedValueOnce([])

    await store.loadWorkflowTemplates()
    expect(store.isKnownTemplateName('static-one')).toBe(false)

    apiMocks.getCoreWorkflowTemplates.mockResolvedValue(staticIndex)
    await store.loadWorkflowTemplates()

    expect(apiMocks.getCoreWorkflowTemplates).toHaveBeenCalledTimes(2)
    expect(store.isKnownTemplateName('static-one')).toBe(true)
  })

  it('keeps the static list when a catalog-mode load ends after it', async () => {
    sourceMocks.source = 'catalog'
    let finishCatalogLogos: (response: Response) => void = () => {}
    vi.mocked(fetch)
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finishCatalogLogos = resolve
          }),
      )
      .mockImplementation(async () => Response.json({}))
    apiMocks.getCoreWorkflowTemplates.mockResolvedValue(staticIndex)
    const store = useWorkflowTemplatesStore()
    const catalogLoad = store.loadWorkflowTemplates()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())

    sourceMocks.source = 'static'
    await store.loadStaticTemplates()
    finishCatalogLogos(Response.json({}))
    await catalogLoad

    expect(store.isKnownTemplateName('static-one')).toBe(true)
  })
})

describe('workflowTemplatesStore browser mode on a server with the catalog', () => {
  const fullList = {
    snapshot_id: 's',
    logoUrls: { OpenAI: '/api/v1/catalog/media/logo-uid/1' },
    categories: [
      {
        moduleName: 'default',
        title: 'Image',
        templates: [{ ...catalogItemEn, name: 'cached-one' }].map(
          ({ category: _category, ...template }) => template,
        ),
      },
    ],
  }

  function respondToFullList(fullListResponse: () => Response) {
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input).includes('view=full')
        ? fullListResponse()
        : Response.json({}),
    )
  }

  function fullListLocales(): (string | null)[] {
    return vi
      .mocked(fetch)
      .mock.calls.map(([input]) => new URL(String(input), 'https://x'))
      .filter((url) => url.searchParams.get('view') === 'full')
      .map((url) => url.searchParams.get('locale'))
  }

  it('loads the server list before the package, with its graphs and logos', async () => {
    sourceMocks.source = 'static'
    sourceMocks.serverCatalog = true
    respondToFullList(() => Response.json(fullList))
    const store = useWorkflowTemplatesStore()

    await store.loadWorkflowTemplates()

    expect(apiMocks.getCoreWorkflowTemplates).not.toHaveBeenCalled()
    expect(store.getTemplateByName('cached-one')?.workflowUrl).toBe(
      '/api/v1/catalog/media/uid/1',
    )
    expect(store.getLogoUrl('OpenAI')).toBe(
      'https://cloud.example/api/v1/catalog/media/logo-uid/1',
    )
  })

  it('shows the package logos when the server list falls back to the package', async () => {
    sourceMocks.source = 'static'
    sourceMocks.serverCatalog = true
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input).includes('view=full')
        ? new Response(null, { status: 503 })
        : Response.json({ OpenAI: 'logo/openai.png' }),
    )
    apiMocks.getCoreWorkflowTemplates.mockResolvedValue(staticIndex)
    const store = useWorkflowTemplatesStore()
    store.setCatalogLogoUrls({ OpenAI: '/api/v1/catalog/media/logo-uid/1' })

    await store.loadWorkflowTemplates()

    expect(store.getLogoUrl('OpenAI')).toBe(
      'https://cloud.example/templates/logo/openai.png',
    )
  })

  it('loads the package when the server has no list', async () => {
    sourceMocks.source = 'static'
    sourceMocks.serverCatalog = true
    respondToFullList(() => new Response(null, { status: 503 }))
    apiMocks.getCoreWorkflowTemplates.mockResolvedValue(staticIndex)
    const store = useWorkflowTemplatesStore()

    await store.loadWorkflowTemplates()

    expect(store.isKnownTemplateName('static-one')).toBe(true)
  })

  it.for([
    {
      name: 'a cached list',
      response: () =>
        Response.json(fullList, {
          headers: {
            'X-Comfy-Template-Source': 'cache',
            'X-Comfy-Template-Fetched-At': '1796000000',
            'X-Catalog-Snapshot': 's',
          },
        }),
      origin: { source: 'cache', fetchedAt: 1796000000, snapshotId: 's' },
      telemetry: {
        template_catalog_source: 'cache',
        template_catalog_version: 's',
      },
    },
    {
      name: 'the package',
      response: () => new Response(null, { status: 503 }),
      origin: { source: 'bundled' },
      telemetry: { template_catalog_source: 'bundled' },
    },
  ])(
    'records where the list came from for $name',
    async ({ response, origin, telemetry }) => {
      sourceMocks.source = 'static'
      sourceMocks.serverCatalog = true
      respondToFullList(response)
      apiMocks.getCoreWorkflowTemplates.mockResolvedValue(staticIndex)
      const store = useWorkflowTemplatesStore()

      await store.loadWorkflowTemplates()

      expect(store.catalogListOrigin).toEqual(origin)
      expect(store.catalogTelemetry('static-one')).toEqual(telemetry)
    },
  )

  it('asks the server to check the catalog again and returns to the catalog on retry', async () => {
    sourceMocks.source = 'static'
    sourceMocks.serverCatalog = true
    respondToFullList(() => new Response(null, { status: 503 }))
    const store = useWorkflowTemplatesStore()
    await store.loadWorkflowTemplates()

    await store.retryCatalog()

    expect(apiMocks.fetchApi).toHaveBeenCalledExactlyOnceWith(
      '/templates/refresh',
      { method: 'POST' },
    )
    expect(sourceMocks.retryCatalog).toHaveBeenCalledOnce()
    expect(store.catalogListOrigin).toBeUndefined()
  })

  it('reports a refresh the server refuses and still returns to the catalog', async () => {
    sourceMocks.source = 'static'
    sourceMocks.serverCatalog = true
    apiMocks.fetchApi.mockResolvedValueOnce(new Response(null, { status: 429 }))
    const store = useWorkflowTemplatesStore()

    await store.retryCatalog()

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: expect.stringContaining('429') }),
      expect.objectContaining({
        errorType: 'failure_refreshing_template_catalog',
      }),
    )
    expect(sourceMocks.retryCatalog).toHaveBeenCalledOnce()
  })

  it.for([
    { telemetry: true, expected: ['ja', 'en'] },
    { telemetry: false, expected: ['ja'] },
  ])(
    'loads the English list only when telemetry is sent ($telemetry)',
    async ({ telemetry, expected }) => {
      sourceMocks.source = 'static'
      sourceMocks.serverCatalog = true
      sourceMocks.telemetry = telemetry
      const { i18n } = await import('@/i18n')
      i18n.global.locale.value = 'ja'
      respondToFullList(() => Response.json(fullList))
      const store = useWorkflowTemplatesStore()

      await store.loadWorkflowTemplates()

      expect(fullListLocales()).toEqual(expect.arrayContaining(expected))
      expect(fullListLocales()).toHaveLength(expected.length)
      i18n.global.locale.value = 'en'
    },
  )
})

const staticIndex = [
  {
    moduleName: 'default',
    title: 'Static',
    templates: [
      {
        name: 'static-one',
        description: 'From the static index',
        mediaType: 'image',
        mediaSubtype: 'webp',
      },
    ],
  },
]

const catalogItemEn = {
  name: 'catalog-only',
  title: 'Catalog only',
  description: 'From the catalog',
  mediaType: 'image',
  mediaSubtype: 'webp',
  workflowUrl: '/api/v1/catalog/media/uid/1',
  workflowSha256: 'sha',
  thumbnailUrls: [],
  inputUrls: {},
  inputSha256: {},
  category: { key: 'foundation-image', title: 'Image' },
}

describe('workflowTemplatesStore catalog telemetry', () => {
  it.for([
    {
      name: 'a server with the catalog in query mode',
      serverCatalog: true,
      expected: {
        template_catalog_source: 'catalog',
        template_catalog_version: 'snap-9',
      },
    },
    {
      name: 'a server without the catalog',
      serverCatalog: false,
      expected: {},
    },
  ])('names the catalog snapshot on $name', ({ serverCatalog, expected }) => {
    sourceMocks.source = 'catalog'
    sourceMocks.serverCatalog = serverCatalog
    const store = useWorkflowTemplatesStore()

    store.rememberCatalogTemplates([catalogItemEn], 'snap-9')

    expect(store.catalogTelemetry('catalog-only')).toEqual(expected)
  })

  it('names the snapshot each template was listed in', () => {
    sourceMocks.source = 'catalog'
    sourceMocks.serverCatalog = true
    const store = useWorkflowTemplatesStore()

    store.rememberCatalogTemplates([catalogItemEn], 'snap-1')
    store.rememberCatalogTemplates(
      [{ ...catalogItemEn, name: 'catalog-later' }],
      'snap-2',
    )

    expect(store.catalogTelemetry('catalog-only')).toEqual({
      template_catalog_source: 'catalog',
      template_catalog_version: 'snap-1',
    })
  })

  it('names the snapshot of a template found by name', async () => {
    sourceMocks.source = 'catalog'
    sourceMocks.serverCatalog = true
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        snapshot_id: 'snap-7',
        total: 1,
        items: [catalogItemEn],
      }),
    )
    const store = useWorkflowTemplatesStore()

    await store.resolveTemplatesByName(['catalog-only'])

    expect(store.catalogTelemetry('catalog-only')).toEqual({
      template_catalog_source: 'catalog',
      template_catalog_version: 'snap-7',
    })
  })
})
