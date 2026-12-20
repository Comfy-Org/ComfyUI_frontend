import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import type { EffectScope } from 'vue'

import type { CatalogTemplatesPage } from '@/platform/workflow/templates/repositories/catalogTemplateSource'
import { useSystemStatsStore } from '@/stores/systemStatsStore'
import { api } from '@/scripts/api'
import {
  nextTemplateQueryState,
  useTemplateQuery,
} from '@/platform/workflow/templates/composables/useTemplateQuery'
import type {
  TemplatePage,
  TemplateQuery,
  TemplateQueryEvent,
  TemplateQueryState,
} from '@/platform/workflow/templates/composables/useTemplateQuery'

const mocks = vi.hoisted(() => ({
  source: 'catalog' as 'catalog' | 'static',
  fallBackToStatic: vi.fn(),
  fallBackElsewhere: () => {},
  returnToCatalog: () => {},
}))

vi.mock(
  import('@/platform/workflow/templates/utils/templateDistributions'),
  async () => {
    const { TemplateIncludeOnDistributionEnum } =
      await import('@comfyorg/api-client/templateTypes')
    return {
      templateDistributions: (serverOs: () => string | undefined) => [
        serverOs() === 'darwin'
          ? TemplateIncludeOnDistributionEnum.Mac
          : TemplateIncludeOnDistributionEnum.Local,
      ],
    }
  },
)

vi.mock(
  import('@/platform/workflow/templates/composables/useCatalogTemplateSource'),
  async () => {
    const { shallowRef } = await import('vue')
    const fallbacks = shallowRef(0)
    mocks.fallBackElsewhere = () => {
      mocks.source = 'static'
      fallbacks.value += 1
    }
    mocks.returnToCatalog = () => {
      mocks.source = 'catalog'
      fallbacks.value += 1
    }
    return {
      useCatalogTemplateSource: () => ({
        source: () => (fallbacks.value >= 0 ? mocks.source : mocks.source),
        fallBackToStatic: mocks.fallBackToStatic,
        resumeCatalog: () => mocks.source === 'catalog',
        retryCatalog: () => {},
        attempt: () => 0,
        endpointUrl: '/api/v1/catalog/templates',
        usageSource: 'comfy-cloud',
      }),
    }
  },
)

function item(name: string): CatalogTemplatesPage['items'][number] {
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
    category: { key: 'foundation-image', title: 'Image' },
  }
}

function answer(names: string[], nextCursor?: string): CatalogTemplatesPage {
  return {
    snapshot_id: 'snap',
    total: names.length,
    items: names.map(item),
    next_cursor: nextCursor,
    facets: { categories: [], models: [], tags: [], runs_on: [] },
  }
}

const browse: TemplateQuery = {
  q: '',
  category: 'all',
  models: [],
  tags: [],
  runsOn: [],
  sort: 'popular',
}
const search: TemplateQuery = { ...browse, q: 'flux' }

const readyPage: TemplatePage = {
  snapshotIds: { a: 'snap', b: 'snap' },
  items: answer(['a', 'b']).items,
  total: 4,
  scopeTotal: 9,
  nextCursor: 'cursor-1',
  facets: answer([]).facets,
}

const ready: TemplateQueryState = {
  mode: 'server',
  status: 'ready',
  query: browse,
  page: readyPage,
}

describe('nextTemplateQueryState', () => {
  it.for<{
    name: string
    from: TemplateQueryState
    event: TemplateQueryEvent
    to: (from: TemplateQueryState) => Partial<TemplateQueryState>
    same?: boolean
  }>([
    {
      name: 'a new query keeps the old cards while it loads',
      from: ready,
      event: { type: 'query', query: search },
      to: () => ({
        status: 'loading',
        query: search,
        shown: readyPage,
      }),
    },
    {
      name: 'the answer to the current query shows its cards',
      from: { mode: 'server', status: 'loading', query: search },
      event: { type: 'answer', query: search, page: answer(['x']) },
      to: () => ({ status: 'ready', query: search }),
    },
    {
      name: 'the answer to an older query changes nothing',
      from: { mode: 'server', status: 'loading', query: search },
      event: { type: 'answer', query: browse, page: answer(['x']) },
      to: (from) => from,
      same: true,
    },
    {
      name: 'an empty first page with no search and no filter moves to the static list',
      from: { mode: 'server', status: 'loading', query: browse },
      event: { type: 'answer', query: browse, page: answer([]) },
      to: () => ({ mode: 'browser', reason: 'empty' }),
    },
    {
      name: 'an empty search answer shows no templates',
      from: { mode: 'server', status: 'loading', query: search },
      event: { type: 'answer', query: search, page: answer([]) },
      to: () => ({ status: 'ready' }),
    },
    {
      name: 'asking for more without a cursor changes nothing',
      from: {
        ...ready,
        page: { ...readyPage, nextCursor: undefined },
      },
      event: { type: 'load_more' },
      to: (from) => from,
      same: true,
    },
    {
      name: 'asking for more with a cursor starts loading more',
      from: ready,
      event: { type: 'load_more' },
      to: () => ({ status: 'loading_more' }),
    },
    {
      name: 'a failure moves to the static list',
      from: ready,
      event: { type: 'failed', reason: 'timeout' },
      to: () => ({ mode: 'browser', reason: 'timeout' }),
    },
    {
      name: 'the static list stays for the session',
      from: { mode: 'browser', reason: 'http' },
      event: { type: 'query', query: search },
      to: (from) => from,
      same: true,
    },
  ])('$name', ({ from, event, to, same }) => {
    const next = nextTemplateQueryState(from, event)
    if (same) expect(next).toBe(from)
    else expect(next).toMatchObject(to(from))
  })

  it('shows the cards of the answer to the current query', () => {
    const next = nextTemplateQueryState(
      { mode: 'server', status: 'loading', query: search },
      { type: 'answer', query: search, page: answer(['x', 'y']) },
    )

    expect(
      next.mode === 'server' && next.status === 'ready'
        ? next.page.items.map(({ name }) => name)
        : [],
    ).toEqual(['x', 'y'])
  })

  it.for<{ name: string; query: TemplateQuery; mode: 'browser' | 'server' }>([
    {
      name: 'the Popular sidebar item',
      query: { ...browse, category: 'popular' },
      mode: 'browser',
    },
    {
      name: 'a sort change',
      query: { ...browse, sort: 'newest' },
      mode: 'browser',
    },
    {
      name: 'a category',
      query: { ...browse, category: 'foundation-image' },
      mode: 'server',
    },
    {
      name: 'the Node graph tab',
      query: { ...browse, isApp: false },
      mode: 'server',
    },
    {
      name: 'a model filter',
      query: { ...browse, models: ['Flux'] },
      mode: 'server',
    },
    {
      name: 'a runs-on filter',
      query: { ...browse, runsOn: ['ComfyUI'] },
      mode: 'server',
    },
  ])('an empty first page with $name gives $mode mode', ({ query, mode }) => {
    expect(
      nextTemplateQueryState(
        { mode: 'server', status: 'loading', query },
        { type: 'answer', query, page: answer([]) },
      ).mode,
    ).toBe(mode)
  })

  it('appends the next page, drops names already shown and keeps the first page scope total', () => {
    const loadingMore = nextTemplateQueryState(ready, { type: 'load_more' })
    const next = nextTemplateQueryState(loadingMore, {
      type: 'more_answer',
      query: browse,
      page: answer(['b', 'c', 'd']),
    })

    expect(next).toMatchObject({ status: 'ready' })
    expect(
      next.mode === 'server' && next.status === 'ready'
        ? next.page.items.map(({ name }) => name)
        : [],
    ).toEqual(['a', 'b', 'c', 'd'])
    expect(next).toMatchObject({ page: { scopeTotal: 9 } })
  })

  it('keeps the snapshot each shown template was listed in when a later page comes from a new one', () => {
    const loadingMore = nextTemplateQueryState(ready, { type: 'load_more' })
    const next = nextTemplateQueryState(loadingMore, {
      type: 'more_answer',
      query: browse,
      page: { ...answer(['b', 'c']), snapshot_id: 'snap-2' },
    })

    expect(next).toMatchObject({
      page: { snapshotIds: { a: 'snap', b: 'snap', c: 'snap-2' } },
    })
  })
})

describe('useTemplateQuery', () => {
  let scope: EffectScope

  function start(locale = ref<'en' | 'ja'>('en')) {
    const filters = ref<Omit<TemplateQuery, 'q'>>({
      category: 'all',
      models: [],
      tags: [],
      runsOn: [],
      sort: 'popular',
    })
    const searchText = ref('')
    scope = effectScope()
    const query = scope.run(() => useTemplateQuery(filters, searchText, locale))
    if (!query) throw new Error('useTemplateQuery returned nothing')
    return { ...query, filters, searchText, locale }
  }

  function requestedQueries(): string[] {
    return vi
      .mocked(fetch)
      .mock.calls.map(([input]) => new URL(String(input), 'https://x').search)
  }

  beforeEach(() => {
    mocks.source = 'catalog'
    vi.spyOn(api, 'getSystemStats').mockReturnValue(new Promise(() => {}))
    useSystemStatsStore().systemStats = null
    vi.useFakeTimers()
    vi.mocked(fetch).mockImplementation(async () =>
      Response.json(answer(['a'])),
    )
  })

  afterEach(() => {
    scope.stop()
  })

  it('makes no catalog call when the flag is off', async () => {
    mocks.source = 'static'
    const { state, searchText, filters } = start()
    searchText.value = 'flux'
    filters.value = { ...filters.value, category: 'foundation-image' }
    await vi.advanceTimersByTimeAsync(1000)

    expect(state.value).toEqual({ mode: 'browser', reason: 'flag_off' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it("asks the local surface with this install's distribution", async () => {
    start()
    await vi.advanceTimersByTimeAsync(0)

    const params = new URLSearchParams(requestedQueries()[0])
    expect(params.get('surface')).toBe('local_templates')
    expect(params.getAll('distribution')).toEqual(['local'])
  })

  it('asks once, 250 ms after the last key, also for one character', async () => {
    const { searchText } = start()
    await vi.advanceTimersByTimeAsync(0)
    vi.mocked(fetch).mockClear()

    searchText.value = '画'
    await vi.advanceTimersByTimeAsync(100)
    searchText.value = '画像'
    await vi.advanceTimersByTimeAsync(249)
    expect(fetch).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(requestedQueries()).toHaveLength(1)
    expect(requestedQueries()[0]).toContain(`q=${encodeURIComponent('画像')}`)
  })

  it('asks at once on a click and stops the call in flight', async () => {
    const signals: AbortSignal[] = []
    vi.mocked(fetch).mockImplementation(
      (_input, init) =>
        new Promise((resolve) => {
          if (init?.signal) signals.push(init.signal)
          init?.signal?.addEventListener('abort', () =>
            resolve(new Response('', { status: 499 })),
          )
        }),
    )
    const { filters, state } = start()
    await nextTick()
    filters.value = { ...filters.value, category: 'foundation-video' }
    await nextTick()

    expect(signals).toHaveLength(2)
    expect(signals[0].aborted).toBe(true)
    expect(signals[1].aborted).toBe(false)
    expect(state.value).toMatchObject({ mode: 'server', status: 'loading' })
  })

  it('moves to the static list on a failure, reports it once and stops asking', async () => {
    mocks.fallBackToStatic.mockImplementation(() => {
      mocks.source = 'static'
    })
    vi.mocked(fetch).mockResolvedValue(new Response('', { status: 503 }))
    const { state, filters } = start()
    await vi.advanceTimersByTimeAsync(0)

    expect(state.value).toEqual({
      mode: 'browser',
      reason: 'http',
      httpStatus: 503,
    })
    expect(mocks.fallBackToStatic).toHaveBeenCalledExactlyOnceWith({
      reason: 'http',
      status: 503,
    })

    vi.mocked(fetch).mockClear()
    filters.value = { ...filters.value, category: 'foundation-video' }
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not ask again when the query does not change', async () => {
    const { filters, searchText } = start()
    await vi.advanceTimersByTimeAsync(0)
    filters.value = { ...filters.value }
    searchText.value = '   '
    await vi.advanceTimersByTimeAsync(300)

    expect(requestedQueries()).toHaveLength(1)
  })

  it('asks again in the new language when the locale changes', async () => {
    const { locale } = start()
    await vi.advanceTimersByTimeAsync(0)
    locale.value = 'ja'
    await vi.advanceTimersByTimeAsync(0)

    expect(requestedQueries()).toHaveLength(2)
    expect(requestedQueries()[1]).toContain('locale=ja')
  })

  it('moves to the static list when the first page is empty', async () => {
    vi.mocked(fetch).mockImplementation(async () => Response.json(answer([])))
    const { state } = start()
    await vi.advanceTimersByTimeAsync(0)

    expect(state.value).toEqual({ mode: 'browser', reason: 'empty' })
    expect(mocks.fallBackToStatic).toHaveBeenCalledExactlyOnceWith({
      reason: 'empty',
    })
  })

  it.for(['a new query', 'closing the dialog'])(
    'stops a next-page call on %s',
    async (stop) => {
      const signals: AbortSignal[] = []
      vi.mocked(fetch)
        .mockResolvedValueOnce(Response.json(answer(['a'], 'cursor-1')))
        .mockImplementation(
          (_input, init) =>
            new Promise(() => {
              if (init?.signal) signals.push(init.signal)
            }),
        )
      const { loadMore, filters } = start()
      await vi.advanceTimersByTimeAsync(0)
      loadMore()
      await nextTick()

      if (stop === 'a new query') {
        filters.value = { ...filters.value, category: 'foundation-video' }
        await nextTick()
      } else {
        scope.stop()
      }

      expect(signals[0].aborted).toBe(true)
    },
  )

  it('loads the next page with the cursor and appends it', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json(answer(['a', 'b'], 'cursor-1')))
      .mockResolvedValueOnce(Response.json(answer(['b', 'c'])))
    const { state, loadMore } = start()
    await vi.advanceTimersByTimeAsync(0)

    loadMore()
    await vi.advanceTimersByTimeAsync(0)

    expect(requestedQueries()[1]).toContain('cursor=cursor-1')
    expect(
      state.value.mode === 'server' && state.value.status === 'ready'
        ? state.value.page.items.map(({ name }) => name)
        : [],
    ).toEqual(['a', 'b', 'c'])
  })

  it('asks for the following page by itself when a next page brings only repeats', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json(answer(['a', 'b'], 'cursor-1')))
      .mockResolvedValueOnce(Response.json(answer(['a', 'b'], 'cursor-2')))
      .mockResolvedValueOnce(Response.json(answer(['c'])))
    const { state, loadMore } = start()
    await vi.advanceTimersByTimeAsync(0)

    loadMore()
    await vi.advanceTimersByTimeAsync(0)

    expect(requestedQueries()[2]).toContain('cursor=cursor-2')
    expect(
      state.value.mode === 'server' && state.value.status === 'ready'
        ? state.value.page.items.map(({ name }) => name)
        : [],
    ).toEqual(['a', 'b', 'c'])
  })

  it.for([
    {
      name: 'the same cursor comes back',
      cursorFor: () => 'cursor-1',
      pages: 2,
    },
    {
      name: 'five pages in a row bring only repeats',
      cursorFor: (call: number) => `cursor-${call}`,
      pages: 6,
    },
  ])(
    'stops loading quietly, still on the catalog, when $name',
    async ({ cursorFor, pages }) => {
      let call = 0
      vi.mocked(fetch).mockImplementation(async () => {
        call += 1
        return Response.json(answer(['a', 'b'], cursorFor(call)))
      })
      const { state, loadMore } = start()
      await vi.advanceTimersByTimeAsync(0)

      loadMore()
      await vi.advanceTimersByTimeAsync(0)

      expect(fetch).toHaveBeenCalledTimes(pages)
      expect(state.value).toMatchObject({ mode: 'server', status: 'ready' })
      expect(mocks.fallBackToStatic).not.toHaveBeenCalled()
    },
  )

  it('sends the default sort when Relevance arrives before the search text', async () => {
    const { filters } = start()
    await vi.advanceTimersByTimeAsync(0)

    filters.value = { ...filters.value, sort: 'relevance' }
    await vi.advanceTimersByTimeAsync(0)

    expect(requestedQueries().at(-1)).toContain('sort=default')
    expect(requestedQueries().at(-1)).not.toContain('sort=relevance')
  })

  it.for([
    { name: 'the server flags arrive after the dialog opened', from: 'static' },
    { name: 'a retry after a fallback', from: 'catalog' },
  ] as const)('returns to the catalog when $name', async ({ from }) => {
    mocks.source = from
    const { state } = start()
    await vi.advanceTimersByTimeAsync(0)
    if (from === 'catalog') mocks.fallBackElsewhere()
    await vi.advanceTimersByTimeAsync(0)
    expect(state.value.mode).toBe('browser')
    vi.mocked(fetch).mockClear()

    mocks.returnToCatalog()
    await vi.advanceTimersByTimeAsync(0)

    expect(fetch).toHaveBeenCalledOnce()
    expect(state.value).toMatchObject({ mode: 'server', status: 'ready' })
  })

  it('asks again when the server OS arrives after the first page', async () => {
    start()
    await vi.advanceTimersByTimeAsync(0)
    vi.mocked(fetch).mockClear()

    useSystemStatsStore().systemStats = fromPartial({
      system: { os: 'darwin' },
    })
    await vi.advanceTimersByTimeAsync(0)

    expect(fetch).toHaveBeenCalledOnce()
    const params = new URLSearchParams(requestedQueries()[0])
    expect(params.getAll('distribution')).toEqual(['mac'])
  })

  it('stops asking the catalog after another screen moves the session to the static list', async () => {
    const { state, filters } = start()
    await vi.advanceTimersByTimeAsync(0)
    vi.mocked(fetch).mockClear()

    mocks.source = 'static'
    filters.value = { ...filters.value, category: 'foundation-video' }
    await vi.advanceTimersByTimeAsync(1000)

    expect(fetch).not.toHaveBeenCalled()
    expect(state.value).toEqual({
      mode: 'browser',
      reason: 'fallback_elsewhere',
    })
  })

  it('answers a search longer than the endpoint accepts with no results, without a request or a fallback', async () => {
    const { state, searchText } = start()
    await vi.advanceTimersByTimeAsync(0)
    vi.mocked(fetch).mockClear()

    searchText.value = 'x'.repeat(201)
    await vi.advanceTimersByTimeAsync(1000)

    expect(fetch).not.toHaveBeenCalled()
    expect(mocks.fallBackToStatic).not.toHaveBeenCalled()
    expect(state.value).toMatchObject({
      mode: 'server',
      status: 'ready',
      page: { items: [], total: 0 },
    })
    expect(
      state.value.mode === 'server' && state.value.status === 'ready'
        ? state.value.page.facets
        : undefined,
    ).toBeDefined()
  })

  it.for<{
    change: string
    apply: (started: ReturnType<typeof start>) => void
  }>([
    {
      change: 'category',
      apply: ({ filters }) => {
        filters.value = { ...filters.value, category: 'foundation-video' }
      },
    },
    {
      change: 'type',
      apply: ({ filters }) => {
        filters.value = { ...filters.value, isApp: true }
      },
    },
    {
      change: 'language',
      apply: ({ locale }) => {
        locale.value = 'ja'
      },
    },
  ])(
    'drops the shown counts and menus when the $change changes during a search longer than the endpoint accepts',
    async ({ apply }) => {
      vi.mocked(fetch).mockResolvedValue(
        Response.json({ ...answer(['a']), scope_total: 9 }),
      )
      const started = start()
      await vi.advanceTimersByTimeAsync(0)
      vi.mocked(fetch).mockClear()

      started.searchText.value = 'x'.repeat(201)
      await vi.advanceTimersByTimeAsync(1000)
      apply(started)
      await vi.advanceTimersByTimeAsync(0)

      expect(fetch).not.toHaveBeenCalled()
      expect(started.state.value).toEqual(
        expect.objectContaining({
          status: 'ready',
          page: { items: [], total: 0 },
        }),
      )
    },
  )

  it.for(['a first page', 'a next page'] as const)(
    'drops %s in flight and moves to the static list when another screen falls back',
    async (pending) => {
      const signals: AbortSignal[] = []
      vi.mocked(fetch).mockImplementation(
        (_input, init) =>
          new Promise<Response>(() => {
            if (init?.signal) signals.push(init.signal)
          }),
      )
      if (pending === 'a next page')
        vi.mocked(fetch).mockResolvedValueOnce(
          Response.json(answer(['a'], 'cursor-1')),
        )
      const { state, loadMore } = start()
      await vi.advanceTimersByTimeAsync(0)
      if (pending === 'a next page') loadMore()
      await nextTick()

      mocks.fallBackElsewhere()
      await nextTick()

      expect(signals.at(-1)?.aborted).toBe(true)
      expect(state.value).toEqual({
        mode: 'browser',
        reason: 'fallback_elsewhere',
      })
      expect(mocks.fallBackToStatic).not.toHaveBeenCalled()
    },
  )

  it('aborts and sends nothing while paused, then resumes from the current inputs', async () => {
    const signals: AbortSignal[] = []
    vi.mocked(fetch).mockImplementation(async (_input, init) => {
      if (init?.signal) signals.push(init.signal)
      return Response.json(answer(['a']))
    })
    const filters = ref<Omit<TemplateQuery, 'q'>>({
      category: 'all',
      models: [],
      tags: [],
      runsOn: [],
      sort: 'popular',
    })
    const searchText = ref('')
    const paused = ref(false)
    scope = effectScope()
    scope.run(() => useTemplateQuery(filters, searchText, ref('en'), paused))
    vi.mocked(fetch).mockImplementationOnce(
      (_input, init) =>
        new Promise<Response>(() => {
          if (init?.signal) signals.push(init.signal)
        }),
    )
    filters.value = { ...filters.value, category: 'foundation-video' }
    await nextTick()

    paused.value = true
    await nextTick()
    expect(signals.at(-1)?.aborted).toBe(true)
    vi.mocked(fetch).mockClear()
    searchText.value = 'flux'
    filters.value = { ...filters.value, category: 'extension-my-pack' }
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetch).not.toHaveBeenCalled()

    filters.value = { ...filters.value, category: 'foundation-image' }
    paused.value = false
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledOnce()
    expect(requestedQueries().at(-1)).toContain('category=foundation-image')
    expect(requestedQueries().at(-1)).toContain('q=flux')
  })
})
