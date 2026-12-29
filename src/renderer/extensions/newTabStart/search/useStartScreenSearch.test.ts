import { delay } from 'es-toolkit'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { i18n } from '@/i18n'
import type { CatalogTemplatesPage } from '@/platform/workflow/templates/repositories/catalogTemplateSource'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { api } from '@/scripts/api'

import type { RecentRow } from './recentWorkflows'
import { useStartScreenSearch, useSteadyLoading } from './useStartScreenSearch'

const mocks = vi.hoisted(() => ({ source: 'static' as 'catalog' | 'static' }))

vi.mock(
  import('@/platform/workflow/templates/composables/useCatalogTemplateSource'),
  () => ({
    useCatalogTemplateSource: () => ({
      source: () => mocks.source,
      resumeCatalog: () => mocks.source === 'catalog',
      fallBackToStatic: () => {
        mocks.source = 'static'
      },
      retryCatalog: () => {},
      attempt: () => 0,
      endpointUrl: '/api/v1/catalog/templates',
      usageSource: 'comfy-local',
    }),
  }),
)

const template = (name: string, title: string, extra = {}) => ({
  name,
  title,
  description: '',
  mediaType: 'image',
  mediaSubtype: 'webp',
  sourceModule: 'default',
  ...extra,
})

const recent = (path: string, editedAt = 0): RecentRow => ({
  key: path,
  name: path,
  path,
  editedAt,
  open: false,
  workflow: {} as RecentRow['workflow'],
})

function setup({
  recentRows = ref<RecentRow[]>([]),
  canAskAgent = true,
  active = ref(true),
} = {}) {
  const query = ref('')
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const search = scope.run(() =>
    useStartScreenSearch(query, {
      recentRows,
      canAskAgent: ref(canAskAgent),
      active,
    }),
  )!
  return { query, search }
}

beforeEach(() => {
  mocks.source = 'static'
  const store = useWorkflowTemplatesStore()
  store.isLoaded = true
  Object.assign(store, {
    enhancedTemplates: [
      template('flux_street', 'Street photo with Flux'),
      template('wan_video', 'Wan video'),
      template('street_app', 'Street app', { isApp: true }),
    ],
  })
  vi.mocked(store.loadWorkflowTemplates).mockResolvedValue(undefined)
})

describe('useStartScreenSearch', () => {
  it('loads the template catalog only once active, and still serves recents and agent if the catalog stays empty', async () => {
    const store = useWorkflowTemplatesStore()
    store.isLoaded = false
    const active = ref(false)
    const { query, search } = setup({
      recentRows: ref([recent('workflows/street-night.json')]),
      active,
    })
    expect(store.loadWorkflowTemplates).not.toHaveBeenCalled()

    active.value = true
    await vi.waitFor(() =>
      expect(store.loadWorkflowTemplates).toHaveBeenCalledOnce(),
    )
    await new Promise((resolve) => setTimeout(resolve))

    query.value = 'street'
    await nextTick()

    expect(search.isPending.value).toBe(false)
    expect(search.isShown.value).toBe(true)
    expect(search.results.value.targets.map((target) => target.kind)).toEqual(
      expect.arrayContaining(['recent', 'agent']),
    )
  })

  it('starts hidden, groups recent and non-app templates with agent last, and supports wrapping navigation', async () => {
    const recentRows = ref([recent('workflows/street-night.json')])
    const { query, search } = setup({ recentRows })
    expect(search.isShown.value).toBe(false)
    expect(search.results.value.targets).toEqual([])

    query.value = 'street'
    await nextTick()

    expect(search.results.value.recent.map((row) => row.path)).toEqual([
      'workflows/street-night.json',
    ])
    expect(search.results.value.templates.map((t) => t.name)).toEqual([
      'flux_street',
    ])
    expect(search.results.value.targets.at(-1)).toEqual({ kind: 'agent' })

    expect(search.activeTarget.value?.kind).toBe('recent')
    search.move(1)
    expect(search.activeTarget.value?.kind).toBe('template')
    search.move(1)
    expect(search.activeTarget.value).toEqual({ kind: 'agent' })
    search.move(1)
    expect(search.activeTarget.value?.kind).toBe('recent')

    search.highlight({ kind: 'agent' })
    expect(search.activeTarget.value).toEqual({ kind: 'agent' })

    recentRows.value = [recent('workflows/street-day.json')]
    await nextTick()
    expect(search.activeTarget.value?.kind).toBe('recent')

    search.move(1)
    query.value = 'wan'
    await nextTick()
    expect(search.activeTarget.value).toMatchObject({
      kind: 'template',
      template: { name: 'wan_video' },
    })
  })
})

describe('useStartScreenSearch on the template catalog', () => {
  const catalogItem = (
    name: string,
    extra: Partial<CatalogTemplatesPage['items'][number]> = {},
  ): CatalogTemplatesPage['items'][number] => ({
    name,
    title: name,
    description: '',
    mediaType: 'image',
    mediaSubtype: 'webp',
    workflowUrl: `/api/v1/catalog/media/${name}/1`,
    workflowSha256: 'sha',
    thumbnailUrls: [],
    inputUrls: {},
    inputSha256: {},
    category: { key: 'foundation-image', title: 'Image' },
    ...extra,
  })

  const page = (...items: CatalogTemplatesPage['items']) =>
    Response.json({
      snapshot_id: 'snap',
      total: items.length,
      items,
      facets: { categories: [], models: [], tags: [], runs_on: [] },
    })

  const popularRequestLocales = () =>
    vi
      .mocked(fetch)
      .mock.calls.map(
        ([input]) => new URL(String(input), 'https://x').searchParams,
      )
      .filter((params) => params.get('category') === 'popular')
      .map((params) => params.get('locale'))

  function serveCatalog(
    search: (q: string) => Response | Promise<Response> = () => page(),
  ) {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const params = new URL(String(input), 'https://x').searchParams
      if (params.has('name')) return page(catalogItem('image_z_image_turbo'))
      if (params.get('category') === 'popular')
        return page(
          catalogItem('popular_flux'),
          catalogItem('popular_app', { isApp: true }),
        )
      return search(params.get('q') ?? '')
    })
  }

  beforeEach(() => {
    vi.useFakeTimers()
    mocks.source = 'catalog'
    Object.assign(useWorkflowTemplatesStore(), { enhancedTemplates: undefined })
  })

  it('lists curated then popular catalog templates without apps, and asks for them once', async () => {
    serveCatalog()
    const active = ref(true)
    const { search } = setup({ active })
    await vi.advanceTimersByTimeAsync(0)

    expect(search.popular.value.map(({ name }) => name)).toEqual([
      'image_z_image_turbo',
      'popular_flux',
    ])

    active.value = false
    await nextTick()
    active.value = true
    await vi.advanceTimersByTimeAsync(0)
    expect(popularRequestLocales()).toEqual(['en'])
  })

  it('lists popular templates again after the language changes', async () => {
    serveCatalog()
    const initialLocale = i18n.global.locale.value
    onTestFinished(() => {
      i18n.global.locale.value = initialLocale
    })
    const { search } = setup()
    await vi.advanceTimersByTimeAsync(0)

    i18n.global.locale.value = 'ja'
    await vi.advanceTimersByTimeAsync(0)

    expect(search.popular.value.map(({ name }) => name)).toEqual([
      'image_z_image_turbo',
      'popular_flux',
    ])
    expect(popularRequestLocales()).toEqual(['en', 'ja'])
  })

  it('stays pending until the catalog answers the typed search, then opens its templates by name', async () => {
    serveCatalog(async (q) => {
      if (q !== 'street') return page()
      await delay(1000)
      return page(
        catalogItem('catalog_street'),
        catalogItem('street_app', { isApp: true }),
      )
    })
    const { query, search } = setup({
      recentRows: ref([recent('workflows/street-night.json')]),
    })
    await vi.advanceTimersByTimeAsync(0)

    query.value = ' street '
    await vi.advanceTimersByTimeAsync(200)
    expect(search.isPending.value).toBe(true)
    expect(search.isShown.value).toBe(true)
    expect(search.results.value.targets).toEqual([])

    await vi.advanceTimersByTimeAsync(100)
    expect(search.isPending.value).toBe(true)

    await vi.advanceTimersByTimeAsync(1000)

    expect(search.isPending.value).toBe(false)
    expect(search.results.value.targets).toMatchObject([
      { kind: 'recent' },
      { kind: 'template', template: { name: 'catalog_street' } },
      { kind: 'agent' },
    ])
    expect(
      useWorkflowTemplatesStore().getTemplateByName('catalog_street'),
    ).toMatchObject({ sourceModule: 'default' })
  })

  it('lists popular catalog templates ahead of custom-node ones', async () => {
    serveCatalog()
    Object.assign(useWorkflowTemplatesStore(), {
      enhancedTemplates: [
        template('pack_example', 'Pack example', { sourceModule: 'some-pack' }),
      ],
    })
    const { search } = setup()
    await vi.advanceTimersByTimeAsync(0)

    expect(search.popular.value.map(({ name }) => name)).toEqual([
      'image_z_image_turbo',
      'popular_flux',
      'pack_example',
    ])
  })

  it('lists matching custom-node templates after the catalog hits, each name once', async () => {
    serveCatalog((q) =>
      q === 'street'
        ? page(catalogItem('catalog_street'), catalogItem('shared_street'))
        : page(),
    )
    Object.assign(useWorkflowTemplatesStore(), {
      enhancedTemplates: [
        template('shared_street', 'Street', { sourceModule: 'some-pack' }),
        template('pack_street', 'Street', { sourceModule: 'some-pack' }),
        template('pack_portrait', 'Portrait', { sourceModule: 'some-pack' }),
      ],
    })
    const { query, search } = setup()
    await vi.advanceTimersByTimeAsync(0)

    query.value = 'street'
    await vi.advanceTimersByTimeAsync(300)

    expect(search.results.value.templates.map(({ name }) => name)).toEqual([
      'catalog_street',
      'shared_street',
      'pack_street',
    ])
  })

  it('searches the static list once the catalog fails', async () => {
    serveCatalog(() => new Response(null, { status: 503 }))
    vi.spyOn(api, 'fetchCoreWorkflowTemplates').mockImplementation(async () => {
      await delay(1000)
      return {
        ok: true,
        templates: [
          {
            moduleName: 'default',
            title: 'Image',
            templates: [template('static_street', 'Street photo')],
          },
        ],
      }
    })
    const { query, search } = setup()
    await vi.advanceTimersByTimeAsync(0)

    query.value = 'street'
    await vi.advanceTimersByTimeAsync(300)
    expect(search.isPending.value).toBe(true)

    await vi.advanceTimersByTimeAsync(1000)

    expect(search.isPending.value).toBe(false)
    expect(search.results.value.templates.map(({ name }) => name)).toEqual([
      'static_street',
    ])
  })
})

describe('useSteadyLoading', () => {
  function setupSteady(loading: boolean) {
    vi.useFakeTimers()
    const isLoading = ref(loading)
    const scope = effectScope()
    const shown = scope.run(() =>
      useSteadyLoading(isLoading, { delayMs: 150, minVisibleMs: 200 }),
    )!
    return { isLoading, shown, stop: () => scope.stop() }
  }

  it('skips quick loads, shows loads past the delay, and holds them for minVisibleMs', async () => {
    const quick = setupSteady(true)
    await vi.advanceTimersByTimeAsync(100)
    quick.isLoading.value = false
    await vi.advanceTimersByTimeAsync(500)
    expect(quick.shown.value).toBe(false)

    const slow = setupSteady(true)
    await vi.advanceTimersByTimeAsync(149)
    expect(slow.shown.value).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(slow.shown.value).toBe(true)

    await vi.advanceTimersByTimeAsync(10)
    slow.isLoading.value = false
    await nextTick()
    expect(slow.shown.value).toBe(true)

    await vi.advanceTimersByTimeAsync(189)
    expect(slow.shown.value).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(slow.shown.value).toBe(false)
  })

  it('leaves no timer behind when its scope ends mid-delay', async () => {
    const { shown, stop } = setupSteady(true)
    stop()
    await vi.advanceTimersByTimeAsync(500)
    expect(shown.value).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
})
