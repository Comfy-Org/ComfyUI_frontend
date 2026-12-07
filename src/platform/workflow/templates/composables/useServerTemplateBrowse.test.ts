import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import type { EffectScope } from 'vue'

import type { TemplateTypeFilter } from '@comfyorg/api-client/templateTypes'
import type { TemplateSortMode } from '@comfyorg/shared-frontend-utils/templateFilters'
import { useServerTemplateBrowse } from '@/platform/workflow/templates/composables/useServerTemplateBrowse'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

const mocks = vi.hoisted(() => ({
  source: 'catalog' as 'catalog' | 'static',
  fallBackToStatic: vi.fn(),
  trackSearchQuery: vi.fn()
}))

vi.mock<unknown>(import('@comfyorg/telemetry'), () => ({
  useTelemetry: () => ({ trackSearchQuery: mocks.trackSearchQuery })
}))

vi.mock(
  import('@/platform/workflow/templates/composables/useCatalogTemplateSource'),
  () => ({
    useCatalogTemplateSource: () => ({
      source: () => mocks.source,
      fallBackToStatic: (reason: string) => {
        mocks.fallBackToStatic(reason)
        mocks.source = 'static'
      },
      endpointUrl: '/api/v1/catalog/templates',
      usageSource: 'comfy-cloud'
    })
  })
)

function item(name: string) {
  return {
    name,
    title: name,
    description: name,
    mediaType: 'image',
    mediaSubtype: 'webp',
    workflowUrl: `/api/v1/catalog/media/${name}/1`,
    workflowSha256: 'sha',
    thumbnailUrls: [],
    inputUrls: {},
    inputSha256: {},
    category: { key: 'foundation-image', title: '画像' }
  }
}

const firstPage = {
  snapshot_id: 's',
  total: 2,
  scope_total: 9,
  items: [item('a'), item('b')],
  next_cursor: 'cursor-1',
  logoUrls: { OpenAI: '/api/v1/catalog/media/logo/1' },
  facets: {
    categories: [
      { key: 'all', count: 2 },
      { key: 'popular', count: 2 },
      {
        key: 'basics-product-&-ads',
        title: '製品と広告',
        icon: 'icon-[lucide--shopping-bag]',
        count: 1
      },
      {
        key: 'foundation-image',
        title: '画像',
        icon: 'icon-[lucide--image]',
        group: { key: 'foundation', title: '基礎' },
        count: 2
      },
      {
        key: 'foundation-video',
        title: 'ビデオ',
        group: { key: 'foundation', title: '基礎' },
        count: 0
      },
      { key: 'partner-nodes', count: 1 }
    ],
    models: [{ value: 'Flux', count: 2 }],
    tags: [{ value: 'Image', count: 2 }],
    runs_on: [{ value: 'ComfyUI', count: 2 }]
  }
}

describe('useServerTemplateBrowse', () => {
  let scope: EffectScope

  function start(
    changes: {
      type?: TemplateTypeFilter
      sort?: TemplateSortMode
      navItem?: string
    } = {}
  ) {
    const input = {
      navItem: ref<string | null>(changes.navItem ?? 'foundation-image'),
      type: ref<TemplateTypeFilter>(changes.type ?? 'all'),
      search: ref(''),
      models: ref<string[]>([]),
      tags: ref<string[]>([]),
      runsOn: ref<string[]>([]),
      sort: ref<TemplateSortMode>(changes.sort ?? 'popular')
    }
    scope = effectScope()
    const browse = scope.run(() => useServerTemplateBrowse(input))
    if (!browse) throw new Error('useServerTemplateBrowse returned nothing')
    return { ...browse, input }
  }

  function requested(): URLSearchParams[] {
    return vi
      .mocked(fetch)
      .mock.calls.map(
        ([input]) => new URL(String(input), 'https://x').searchParams
      )
  }

  beforeEach(() => {
    mocks.source = 'catalog'
    vi.useFakeTimers()
    vi.mocked(fetch).mockImplementation(async () => Response.json(firstPage))
  })

  afterEach(() => {
    scope.stop()
  })

  it('makes no catalog call and gives no view when the flag is off', async () => {
    mocks.source = 'static'
    const { view } = start()
    await vi.advanceTimersByTimeAsync(1000)

    expect(view.value).toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.for<{
    type: TemplateTypeFilter
    sort: TemplateSortMode
    isApp: string | null
    serverSort: string
  }>([
    {
      type: 'apps',
      sort: 'model-size-low-to-high',
      isApp: 'true',
      serverSort: 'size'
    },
    { type: 'nodeGraph', sort: 'newest', isApp: 'false', serverSort: 'newest' },
    {
      type: 'all',
      sort: 'vram-low-to-high',
      isApp: null,
      serverSort: 'default'
    }
  ])(
    'sends the $type tab as is_app $isApp and the sort as $serverSort',
    async ({ type, sort, isApp, serverSort }) => {
      start({ type, sort })
      await vi.advanceTimersByTimeAsync(0)

      const [params] = requested()
      expect(params.get('category')).toBe('foundation-image')
      expect(params.get('is_app')).toBe(isApp)
      expect(params.get('sort')).toBe(serverSort)
    }
  )

  it('builds the sidebar from facets, with each category under its group', async () => {
    const { view, navItems } = start()
    await vi.advanceTimersByTimeAsync(0)

    expect(navItems.value).toEqual([
      expect.objectContaining({ id: 'all' }),
      expect.objectContaining({ id: 'popular' }),
      expect.objectContaining({
        id: 'basics-product-&-ads',
        label: '製品と広告',
        icon: 'icon-[lucide--shopping-bag]'
      }),
      {
        title: '基礎',
        items: [
          expect.objectContaining({ id: 'foundation-image', label: '画像' }),
          expect.objectContaining({ id: 'foundation-video', label: 'ビデオ' })
        ]
      },
      expect.objectContaining({ id: 'partner-nodes' })
    ])
    expect(view.value).toMatchObject({
      models: ['Flux'],
      tags: ['Image'],
      runsOn: ['ComfyUI'],
      total: 2,
      scopeTotal: 9,
      hasMore: true
    })
    expect(view.value?.templates.map(({ name }) => name)).toEqual(['a', 'b'])
  })

  it('keeps the Extensions group and shows its local templates without a new catalog call', async () => {
    const store = useWorkflowTemplatesStore()
    Object.assign(store, {
      extensionNavGroup: {
        title: 'Extensions',
        items: [{ id: 'extension-my-pack', label: 'my-pack' }]
      }
    })
    const { view, navItems, input } = start()
    await vi.advanceTimersByTimeAsync(0)

    expect(navItems.value?.at(-1)).toMatchObject({ title: 'Extensions' })

    input.navItem.value = 'extension-my-pack'
    await vi.advanceTimersByTimeAsync(1000)

    expect(view.value).toBeUndefined()
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('sends no catalog query while a pack is selected, even when the search changes', async () => {
    const { input } = start()
    await vi.advanceTimersByTimeAsync(0)
    input.navItem.value = 'extension-my-pack'
    await vi.advanceTimersByTimeAsync(0)
    vi.mocked(fetch).mockClear()

    input.search.value = 'flux'
    await vi.advanceTimersByTimeAsync(1000)

    expect(fetch).not.toHaveBeenCalled()
  })

  it("reports a catalog search with the answer's total once the answer is in", async () => {
    const { input } = start()
    await vi.advanceTimersByTimeAsync(0)

    input.search.value = 'flux'
    await vi.advanceTimersByTimeAsync(1000)

    expect(mocks.trackSearchQuery).toHaveBeenCalledExactlyOnceWith({
      surface: 'templates',
      query: 'flux',
      query_length: 4,
      result_count: 2,
      has_results: true
    })
  })

  it('keeps every answer by name and uses its logos', async () => {
    start()
    await vi.advanceTimersByTimeAsync(0)
    const store = useWorkflowTemplatesStore()

    expect(store.getTemplateByName('a')).toMatchObject({
      sourceModule: 'default'
    })
    expect(store.getLogoUrl('OpenAI')).toContain('/api/v1/catalog/media/logo/1')
  })

  it('loads the static list when the catalog fails', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('', { status: 503 }))
    const store = useWorkflowTemplatesStore()
    const loadStatic = vi
      .spyOn(store, 'loadStaticTemplates')
      .mockResolvedValue(undefined)
    const { view } = start()
    await vi.advanceTimersByTimeAsync(0)

    expect(view.value).toBeUndefined()
    expect(mocks.fallBackToStatic).toHaveBeenCalledExactlyOnceWith('http')
    expect(loadStatic).toHaveBeenCalledOnce()
  })
})
