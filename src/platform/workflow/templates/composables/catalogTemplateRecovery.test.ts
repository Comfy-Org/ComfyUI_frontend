import type { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'
import { fromPartial } from '@total-typescript/shoehorn'
import type { PostHog } from 'posthog-js'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { effectScope, ref } from 'vue'
import type { EffectScope } from 'vue'

import { api } from '@/scripts/api'
import { useSystemStatsStore } from '@/stores/systemStatsStore'

type FlagCallback = (
  flags: string[],
  variants: Record<string, unknown>,
  context?: { errorsLoading?: boolean },
) => void

const mocks = vi.hoisted(() => ({
  flagOn: true,
  onFeatureFlags: vi.fn<(callback: FlagCallback) => () => void>(),
  trackCatalogTemplatesRecovered: vi.fn<() => void>(),
}))

vi.mock(import('@comfyorg/telemetry'), () => ({
  useTelemetry: () =>
    fromPartial<TelemetryRegistry>({
      trackCatalogTemplatesSessionStarted: () => {},
      trackCatalogTemplatesRecovered: mocks.trackCatalogTemplatesRecovered,
    }),
}))

vi.mock(import('@comfyorg/telemetry/reportError'))

vi.mock(import('posthog-js'), () => ({
  default: fromPartial<PostHog>({
    isFeatureEnabled: () => mocks.flagOn,
    onFeatureFlags: mocks.onFeatureFlags,
  }),
}))

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true,
}))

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
    category: { key: 'foundation-image', title: 'Image' },
  }
}

const page = {
  snapshot_id: 's',
  total: 1,
  items: [item('a')],
  facets: { categories: [], models: [], tags: [], runs_on: [] },
}

const unavailable = () => new Response('', { status: 503 })

describe('catalog templates recovery after a fallback', () => {
  const scopes: EffectScope[] = []

  async function startSession() {
    vi.resetModules()
    const source = await import('./useCatalogTemplateSource')
    const { useTemplateQuery } = await import('./useTemplateQuery')
    await source.watchCatalogTemplatesFlag()
    for (const [callback] of mocks.onFeatureFlags.mock.calls)
      callback([], {}, { errorsLoading: false })

    function open() {
      const searchText = ref('')
      const scope = effectScope()
      scopes.push(scope)
      const query = scope.run(() =>
        useTemplateQuery(
          ref({
            category: 'all',
            models: [],
            tags: [],
            runsOn: [],
            sort: 'popular' as const,
          }),
          searchText,
          ref<'en'>('en'),
        ),
      )
      if (!query) throw new Error('useTemplateQuery returned nothing')
      return { ...query, searchText }
    }
    return { open, source: source.useCatalogTemplateSource() }
  }

  function catalogCalls() {
    return vi
      .mocked(fetch)
      .mock.calls.filter(([input]) =>
        String(input).includes('/api/v1/catalog/templates'),
      )
  }

  beforeAll(async () => {
    await import('./useTemplateQuery')
  })

  beforeEach(() => {
    vi.spyOn(api, 'getSystemStats').mockReturnValue(new Promise(() => {}))
    useSystemStatsStore()
    mocks.flagOn = true
    mocks.onFeatureFlags.mockClear()
    vi.useFakeTimers()
  })

  afterEach(() => {
    for (const scope of scopes.splice(0)) scope.stop()
  })

  it('uses the catalog again at the next open after the catalog answers', async () => {
    vi.mocked(fetch).mockImplementationOnce(async () => unavailable())
    vi.mocked(fetch).mockImplementation(async () => Response.json(page))
    const { open } = await startSession()
    const first = open()
    await vi.advanceTimersByTimeAsync(0)
    expect(first.state.value.mode).toBe('browser')

    await vi.advanceTimersByTimeAsync(5000)
    expect(first.state.value.mode).toBe('browser')

    const second = open()
    await vi.advanceTimersByTimeAsync(0)

    expect(second.state.value).toMatchObject({
      mode: 'server',
      status: 'ready',
    })
    expect(mocks.trackCatalogTemplatesRecovered).toHaveBeenCalledOnce()
  })

  it('retries after 5 s, 15 s and 60 s, then every 2 minutes', async () => {
    vi.mocked(fetch).mockImplementation(async () => unavailable())
    const { open } = await startSession()
    open()
    await vi.advanceTimersByTimeAsync(0)

    const callsAt = []
    for (const seconds of [4, 1, 14, 1, 59, 1, 119, 1, 119, 1]) {
      await vi.advanceTimersByTimeAsync(seconds * 1000)
      callsAt.push(catalogCalls().length)
    }

    expect(callsAt).toEqual([1, 2, 2, 3, 3, 4, 4, 5, 5, 6])
  })

  it('stops after 5 retries and stays on the static list for the session', async () => {
    vi.mocked(fetch).mockImplementation(async () => unavailable())
    const { open } = await startSession()
    open()
    await vi.advanceTimersByTimeAsync(0)

    await vi.advanceTimersByTimeAsync((5 + 15 + 60 + 120 + 120) * 1000)
    expect(catalogCalls()).toHaveLength(6)

    vi.mocked(fetch).mockImplementation(async () => Response.json(page))
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    const reopened = open()
    await vi.advanceTimersByTimeAsync(1000)

    expect(catalogCalls()).toHaveLength(6)
    expect(reopened.state.value.mode).toBe('browser')
  })

  it('waits for Retry-After on a 429 before it tries again', async () => {
    vi.mocked(fetch).mockImplementationOnce(
      async () =>
        new Response('', { status: 429, headers: { 'Retry-After': '30' } }),
    )
    vi.mocked(fetch).mockImplementation(async () => Response.json(page))
    const { open } = await startSession()
    open()
    await vi.advanceTimersByTimeAsync(0)

    await vi.advanceTimersByTimeAsync(29_000)
    expect(catalogCalls()).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(1000)
    expect(catalogCalls()).toHaveLength(2)
  })

  it('returns to the catalog after a retry whose answer arrives after the request timeout', async () => {
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
      const controller = new AbortController()
      setTimeout(
        () =>
          controller.abort(
            new DOMException('The operation timed out.', 'TimeoutError'),
          ),
        milliseconds,
      )
      return controller.signal
    })
    vi.mocked(fetch).mockImplementationOnce(async () => unavailable())
    vi.mocked(fetch).mockImplementation((input, init) =>
      new URL(String(input), 'https://x').searchParams.get('limit') === '1'
        ? new Promise<Response>((resolve, reject) => {
            const answer = setTimeout(() => resolve(Response.json(page)), 6000)
            init?.signal?.addEventListener('abort', () => {
              clearTimeout(answer)
              reject(init.signal?.reason)
            })
          })
        : Promise.resolve(Response.json(page)),
    )
    const { open } = await startSession()
    const dialog = open()
    await vi.advanceTimersByTimeAsync(5000 + 6000)

    dialog.searchText.value = 'flux'
    await vi.advanceTimersByTimeAsync(1000)

    expect(dialog.state.value).toMatchObject({
      mode: 'server',
      status: 'ready',
      query: { q: 'flux' },
    })
  })

  it('keeps a later, longer Retry-After from a request that was already in flight', async () => {
    vi.mocked(fetch).mockImplementationOnce(async () => unavailable())
    vi.mocked(fetch).mockImplementation(async () => Response.json(page))
    const { open, source } = await startSession()
    open()
    await vi.advanceTimersByTimeAsync(0)

    source.fallBackToStatic({
      reason: 'http',
      status: 429,
      retryAfterMs: 30_000,
    })
    await vi.advanceTimersByTimeAsync(29_000)
    expect(catalogCalls()).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(1000)
    expect(catalogCalls()).toHaveLength(2)
  })

  it('keeps an existing longer retry when a later failure asks for a shorter wait', async () => {
    vi.mocked(fetch).mockImplementationOnce(
      async () =>
        new Response('', { status: 429, headers: { 'Retry-After': '30' } }),
    )
    vi.mocked(fetch).mockImplementation(async () => Response.json(page))
    const { open, source } = await startSession()
    open()
    await vi.advanceTimersByTimeAsync(0)

    source.fallBackToStatic({ reason: 'http', status: 429, retryAfterMs: 1000 })
    await vi.advanceTimersByTimeAsync(29_000)

    expect(catalogCalls()).toHaveLength(1)
  })

  it('schedules no retry when Retry-After is longer than a browser timer can wait', async () => {
    vi.mocked(fetch).mockImplementationOnce(
      async () =>
        new Response('', {
          status: 429,
          headers: { 'Retry-After': '2592000' },
        }),
    )
    const timers = vi.spyOn(globalThis, 'setTimeout')
    const { open } = await startSession()
    open()
    await vi.advanceTimersByTimeAsync(0)

    expect(
      timers.mock.calls.filter(([, delay]) => (delay ?? 0) > 2 ** 31 - 1),
    ).toEqual([])
  })

  it('keeps the static cards while the user scrolls, and uses the catalog at the next search', async () => {
    vi.mocked(fetch).mockImplementationOnce(async () => unavailable())
    vi.mocked(fetch).mockImplementation(async () => Response.json(page))
    const { open } = await startSession()
    const dialog = open()
    await vi.advanceTimersByTimeAsync(5000)
    const callsAfterRecovery = catalogCalls().length

    dialog.loadMore()
    await vi.advanceTimersByTimeAsync(1000)
    expect(dialog.state.value.mode).toBe('browser')
    expect(catalogCalls()).toHaveLength(callsAfterRecovery)

    dialog.searchText.value = 'flux'
    await vi.advanceTimersByTimeAsync(1000)

    expect(dialog.state.value).toMatchObject({
      mode: 'server',
      status: 'ready',
      query: { q: 'flux' },
    })
  })

  it('makes no catalog call and no retry when the flag is off', async () => {
    mocks.flagOn = false
    vi.mocked(fetch).mockImplementation(async () => Response.json(page))
    const { open } = await startSession()
    const dialog = open()

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
    dialog.searchText.value = 'flux'
    await vi.advanceTimersByTimeAsync(1000)

    expect(catalogCalls()).toHaveLength(0)
    expect(dialog.state.value.mode).toBe('browser')
  })
})
