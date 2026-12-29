import { describe, expect, it, vi } from 'vitest'

import { catalogMediaUrl } from '@/platform/workflow/templates/utils/catalogMediaUrl'

vi.mock<unknown>(import('@/scripts/api'), () => ({
  api: { fileURL: (route: string) => `https://cloud.example${route}` },
}))

describe('catalogMediaUrl', () => {
  it.for([
    {
      path: '/api/v1/catalog/media/uid/2',
      url: 'https://cloud.example/api/v1/catalog/media/uid/2',
    },
    { path: undefined, url: undefined },
    { path: '', url: undefined },
    { path: '/templates/a.json', url: undefined },
    { path: 'https://example.com/api/v1/catalog/media/uid/2', url: undefined },
    { path: '//example.com/api/v1/catalog/media/uid/2', url: undefined },
    { path: '/api/v1/catalog/media/../../prompt', url: undefined },
    { path: '/api/v1/catalog/media/uid/2?x=1', url: undefined },
    { path: '/api/v1/catalog/media/uid/2#x', url: undefined },
    { path: '/api/v1/catalog/media/', url: undefined },
    { path: '/api/v1/catalog/media/%2e%2e/prompt', url: undefined },
    { path: '/api/v1/catalog/media/..%2f..%2fprompt', url: undefined },
    { path: '/api/v1/catalog/media/%2F%2Fevil.com', url: undefined },
    { path: '/api/v1/catalog/media/a%00', url: undefined },
    { path: '/api/v1/catalog/media\\uid', url: undefined },
  ])('turns $path into $url', ({ path, url }) => {
    expect(catalogMediaUrl(path)).toBe(url)
  })
})
