import { describe, expect, it, vi } from 'vitest'

import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

vi.mock<unknown>(import('@/scripts/api'), () => ({
  api: {
    fileURL: (route: string) => `https://cloud.example${route}`,
    getWorkflowTemplates: async () => ({}),
    getCoreWorkflowTemplates: async () => []
  }
}))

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
