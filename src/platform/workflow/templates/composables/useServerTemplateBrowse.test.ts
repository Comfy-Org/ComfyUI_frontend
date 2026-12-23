import type { TemplateTypeFilter } from '@comfyorg/api-client/templateTypes'
import type { TemplateSortMode } from '@comfyorg/shared-frontend-utils/templateFilters'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import type { EffectScope } from 'vue'

import { i18n } from '@/i18n'
import { useServerTemplateBrowse } from '@/platform/workflow/templates/composables/useServerTemplateBrowse'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

const mocks = vi.hoisted(() => ({
  source: 'catalog' as 'catalog' | 'static',
  fallBackToStatic: vi.fn(),
}))

vi.mock(
  import('@/platform/workflow/templates/composables/useCatalogTemplateSource'),
  () => ({
    useCatalogTemplateSource: () => ({
      source: () => mocks.source,
      resumeCatalog: () => mocks.source === 'catalog',
      fallBackToStatic: ({ reason }: { reason: string }) => {
        mocks.fallBackToStatic(reason)
        mocks.source = 'static'
      },
      retryCatalog: () => {},
      attempt: () => 0,
      endpointUrl: '/api/v1/catalog/templates',
      usageSource: 'comfy-cloud',
    }),
  }),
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
    category: { key: 'foundation-image', title: '画像' },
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
        count: 1,
      },
      {
        key: 'foundation-image',
        title: '画像',
        icon: 'icon-[lucide--image]',
        group: { key: 'foundation', title: '基礎' },
        count: 2,
      },
      {
        key: 'foundation-video',
        title: 'ビデオ',
        group: { key: 'foundation', title: '基礎' },
        count: 0,
      },
      { key: 'partner-nodes', count: 1 },
    ],
    models: [{ value: 'Flux', count: 2 }],
    tags: [{ value: 'Image', count: 2 }],
    runs_on: [{ value: 'ComfyUI', count: 2 }],
  },
}

describe('useServerTemplateBrowse', () => {
  let scope: EffectScope

  function start(
    changes: {
      type?: TemplateTypeFilter
      sort?: TemplateSortMode
      navItem?: string
    } = {},
    telemetry: Parameters<typeof useServerTemplateBrowse>[1] = {},
  ) {
    const input = {
      navItem: ref<string | null>(changes.navItem ?? 'foundation-image'),
      type: ref<TemplateTypeFilter>(changes.type ?? 'all'),
      search: ref(''),
      models: ref<string[]>([]),
      tags: ref<string[]>([]),
      runsOn: ref<string[]>([]),
      sort: ref<TemplateSortMode>(changes.sort ?? 'popular'),
    }
    scope = effectScope()
    const browse = scope.run(() => useServerTemplateBrowse(input, telemetry))
    if (!browse) throw new Error('useServerTemplateBrowse returned nothing')
    return { ...browse, input }
  }

  function requested(): URLSearchParams[] {
    return vi
      .mocked(fetch)
      .mock.calls.map(
        ([input]) => new URL(String(input), 'https://x').searchParams,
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
      serverSort: 'size',
    },
    { type: 'nodeGraph', sort: 'newest', isApp: 'false', serverSort: 'newest' },
    {
      type: 'all',
      sort: 'vram-low-to-high',
      isApp: null,
      serverSort: 'default',
    },
  ])(
    'sends the $type tab as is_app $isApp and the sort as $serverSort',
    async ({ type, sort, isApp, serverSort }) => {
      start({ type, sort })
      await vi.advanceTimersByTimeAsync(0)

      const [params] = requested()
      expect(params.get('category')).toBe('foundation-image')
      expect(params.get('is_app')).toBe(isApp)
      expect(params.get('sort')).toBe(serverSort)
    },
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
        icon: 'icon-[lucide--shopping-bag]',
      }),
      {
        title: '基礎',
        items: [
          expect.objectContaining({ id: 'foundation-image', label: '画像' }),
          expect.objectContaining({ id: 'foundation-video', label: 'ビデオ' }),
        ],
      },
      expect.objectContaining({ id: 'partner-nodes' }),
    ])
    expect(view.value).toMatchObject({
      models: ['Flux'],
      tags: ['Image'],
      runsOn: ['ComfyUI'],
      total: 2,
      scopeTotal: 9,
      hasMore: true,
    })
    expect(view.value?.templates.map(({ name }) => name)).toEqual(['a', 'b'])
  })

  it('keeps the Extensions group and shows its local templates without a new catalog call', async () => {
    const store = useWorkflowTemplatesStore()
    Object.assign(store, {
      extensionNavGroup: {
        title: 'Extensions',
        items: [{ id: 'extension-my-pack', label: 'my-pack' }],
      },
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

  it('keeps every answer by name and uses its logos', async () => {
    start()
    await vi.advanceTimersByTimeAsync(0)
    const store = useWorkflowTemplatesStore()

    expect(store.getTemplateByName('a')).toMatchObject({
      sourceModule: 'default',
    })
    expect(store.getLogoUrl('OpenAI')).toContain('/api/v1/catalog/media/logo/1')
  })

  it.for<{ filter: 'models' | 'tags'; param: string; kept: string }>([
    { filter: 'models', param: 'model', kept: 'Flux' },
    { filter: 'tags', param: 'tag', kept: 'Image' },
  ])(
    'leaves a selected $filter value out of the query in a category that does not list it',
    async ({ filter, param, kept }) => {
      const videoPage = {
        ...firstPage,
        total: 0,
        items: [],
        facets: {
          ...firstPage.facets,
          models: [{ value: 'Wan', count: 3 }],
          tags: [{ value: 'Video', count: 3 }],
        },
      }
      vi.mocked(fetch).mockImplementation(async (request) =>
        Response.json(
          new URL(String(request), 'https://x').searchParams.get('category') ===
            'foundation-video'
            ? videoPage
            : firstPage,
        ),
      )
      const { input } = start()
      await vi.advanceTimersByTimeAsync(0)
      input[filter].value = [kept]
      await vi.advanceTimersByTimeAsync(0)
      expect(requested().at(-1)?.getAll(param)).toEqual([kept])

      input.navItem.value = 'foundation-video'
      await vi.advanceTimersByTimeAsync(0)

      expect(requested().at(-1)?.get('category')).toBe('foundation-video')
      expect(requested().at(-1)?.getAll(param)).toEqual([])
      expect(input[filter].value).toEqual([kept])

      input.navItem.value = 'foundation-image'
      await vi.advanceTimersByTimeAsync(0)

      expect(requested().at(-1)?.getAll(param)).toEqual([kept])
    },
  )

  describe('telemetry', () => {
    function answerFor(
      delays: Record<string, number>,
      totals: Record<string, number>,
    ) {
      vi.mocked(fetch).mockImplementation(async (request) => {
        const q =
          new URL(String(request), 'https://x').searchParams.get('q') ?? ''
        await new Promise((resolve) => setTimeout(resolve, delays[q] ?? 0))
        return Response.json({ ...firstPage, total: totals[q] ?? 2 })
      })
    }

    it('reports a search with its own answer when an older answer arrives during the new search debounce', async () => {
      answerFor({ flux: 450, wan: 50 }, { flux: 3, wan: 5 })
      const onAnswer = vi.fn()
      const { input } = start({}, { onAnswer })
      await vi.advanceTimersByTimeAsync(0)

      input.search.value = 'flux'
      await vi.advanceTimersByTimeAsync(600)
      input.search.value = 'wan'
      await vi.advanceTimersByTimeAsync(150)
      expect(onAnswer).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1000)
      expect(onAnswer).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          q: 'wan',
          total: 5,
          scopeTotal: 9,
          searchChanged: true,
        }),
      )
    })

    it('reports a filter change without a search change, with the answer that matches it', async () => {
      const onAnswer = vi.fn()
      const { input } = start({}, { onAnswer })
      await vi.advanceTimersByTimeAsync(0)

      input.models.value = ['Flux']
      await vi.advanceTimersByTimeAsync(1000)

      expect(onAnswer).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          models: ['Flux'],
          total: 2,
          searchChanged: false,
        }),
      )
    })

    it('reports no catalog answer for a search made while a pack is selected', async () => {
      const onAnswer = vi.fn()
      const { input } = start({}, { onAnswer })
      await vi.advanceTimersByTimeAsync(0)
      input.navItem.value = 'extension-my-pack'
      await vi.advanceTimersByTimeAsync(0)

      input.search.value = 'flux'
      await vi.advanceTimersByTimeAsync(1000)

      expect(onAnswer).not.toHaveBeenCalled()
    })

    it('reports nothing again for a next page or a language change', async () => {
      const onAnswer = vi.fn()
      const { input, loadMore } = start({}, { onAnswer })
      await vi.advanceTimersByTimeAsync(0)
      input.search.value = 'flux'
      await vi.advanceTimersByTimeAsync(1000)
      onAnswer.mockClear()

      loadMore()
      await vi.advanceTimersByTimeAsync(1000)
      i18n.global.locale.value = 'ja'
      await vi.advanceTimersByTimeAsync(1000)
      i18n.global.locale.value = 'en'
      await vi.advanceTimersByTimeAsync(1000)

      expect(onAnswer).not.toHaveBeenCalled()
    })

    it.for<{ when: string; failAfterMs: number; handedOver: boolean }>([
      { when: 'after the search settled', failAfterMs: 2000, handedOver: true },
      { when: 'before the search settled', failAfterMs: 0, handedOver: false },
    ])(
      'hands an unanswered search to the static list only when the catalog fails $when',
      async ({ failAfterMs, handedOver }) => {
        vi.mocked(fetch).mockImplementation(async (request) => {
          const q = new URL(String(request), 'https://x').searchParams.get('q')
          if (!q) return Response.json(firstPage)
          await new Promise((resolve) => setTimeout(resolve, failAfterMs))
          return new Response('', { status: 503 })
        })
        vi.spyOn(
          useWorkflowTemplatesStore(),
          'loadStaticTemplates',
        ).mockResolvedValue(undefined)
        const onAnswer = vi.fn()
        const onUnansweredFallback = vi.fn()
        const { input } = start({}, { onAnswer, onUnansweredFallback })
        await vi.advanceTimersByTimeAsync(0)

        input.search.value = 'flux'
        await vi.advanceTimersByTimeAsync(3000)

        expect(onAnswer).not.toHaveBeenCalled()
        expect(onUnansweredFallback.mock.calls).toEqual(
          handedOver ? [[{ searchChanged: true }]] : [],
        )
      },
    )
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
