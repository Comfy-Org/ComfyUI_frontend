import { describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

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
