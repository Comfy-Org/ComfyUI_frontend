import { describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

const sourceMocks = vi.hoisted(() => ({
  source: 'static' as 'catalog' | 'static',
  fallBackToStatic: vi.fn()
}))

vi.mock(
  import('@/platform/workflow/templates/composables/useCatalogTemplateSource'),
  () => ({
    useCatalogTemplateSource: () => ({
      source: () => sourceMocks.source,
      fallBackToStatic: sourceMocks.fallBackToStatic,
      endpointUrl: '/api/v1/catalog/templates',
      usageSource: 'comfy-cloud'
    })
  })
)

vi.mock<unknown>(import('@/scripts/api'), () => ({
  api: {
    fileURL: (route: string) => `https://cloud.example${route}`,
    getWorkflowTemplates: async () => ({}),
    getCoreWorkflowTemplates: async () => []
  }
}))

describe('workflowTemplatesStore', () => {
  it.for([
    {
      availability: 'available',
      isLoaded: true,
      requested: 'all',
      expected: 'all'
    },
    {
      availability: 'stale with Popular available',
      isLoaded: true,
      requested: 'removed-category',
      expected: 'popular'
    },
    {
      availability: 'unavailable before categories load',
      isLoaded: false,
      requested: 'removed-category',
      expected: 'all'
    }
  ])(
    'resolves an $availability requested category to $expected',
    ({ isLoaded, requested, expected }) => {
      const store = useWorkflowTemplatesStore()
      store.isLoaded = isLoaded

      expect(store.resolveCategoryId(requested)).toBe(expected)
    }
  )

  it('preserves a loaded extension category ID', async () => {
    vi.mocked(fetch).mockImplementation(async () => Response.json({}))
    vi.spyOn(api, 'getWorkflowTemplates').mockResolvedValue({
      'custom-module': ['example']
    })
    vi.spyOn(api, 'getCoreWorkflowTemplates').mockResolvedValue([])
    const store = useWorkflowTemplatesStore()

    await store.loadWorkflowTemplates()

    expect(store.resolveCategoryId('extension-custom-module')).toBe(
      'extension-custom-module'
    )
  })
})

describe('workflowTemplatesStore logos', () => {
  it('uses a catalog logo only for the providers the catalog lists', async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ OpenAI: 'logo/openai.png', Google: 'logo/google.png' })
    )
    const store = useWorkflowTemplatesStore()
    await store.loadWorkflowTemplates()
    store.setCatalogLogoUrls({
      OpenAI: '/api/v1/catalog/media/logo-uid/1',
      Unsafe: 'https://example.com/logo.png'
    })

    expect(store.getLogoUrl('OpenAI')).toBe(
      'https://cloud.example/api/v1/catalog/media/logo-uid/1'
    )
    expect(store.getLogoUrl('Google')).toBe(
      'https://cloud.example/templates/logo/google.png'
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
    category: { key: 'foundation-image', title: 'Image' }
  }

  function requestedNames(): string[][] {
    return vi
      .mocked(fetch)
      .mock.calls.map(([input]) =>
        new URL(String(input), 'https://x').searchParams.getAll('name')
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
      Response.json({ snapshot_id: 's', total: 1, items: [catalogItem] })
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
      isPartnerNode: true
    })
    expect(store.isKnownTemplateName('catalog-only')).toBe(true)
  })

  it('asks once for each name and leaves out names the endpoint refuses', async () => {
    sourceMocks.source = 'catalog'
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ snapshot_id: 's', total: 0, items: [] })
    )
    const store = useWorkflowTemplatesStore()

    await store.resolveTemplatesByName(['a', 'a', 'b', 'x'.repeat(201)])

    expect(requestedNames()).toEqual([['a', 'b']])
  })

  it('stops reading catalog templates after the session falls back', async () => {
    sourceMocks.source = 'catalog'
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ snapshot_id: 's', total: 1, items: [catalogItem] })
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
      'http',
      503
    )
  })
})
