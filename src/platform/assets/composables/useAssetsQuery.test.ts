import { effectScope, toValue, watch } from 'vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import {
  refreshAll,
  useAssetsQuery
} from '@/platform/assets/composables/useAssetsQuery'
import type { AssetItem, AssetResponse } from '@comfyorg/assets-core/schema'
import { api } from '@/scripts/api'

// Ported from the deleted useAssetsQuery.test.ts (fe #16254, 606c2ac30b). Only the
// transient-failure retry coverage is restored here — the rest of that file's
// pagination-dedup assertions no longer match current `doLoadMore`/`loadNew`
// behavior on `main` (no overlap dedup, no updated knownIds mid-walk) and would
// need separate, unrelated fixes to re-add; out of scope for this row.
vi.mock(import('@/scripts/api'))

const mockIsCloud = vi.hoisted(() => vi.fn(() => false))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockIsCloud()
  }
}))

const fetchApiMock = vi.mocked(api.fetchApi)

function asset(id: string): AssetItem {
  return {
    id,
    name: `${id}.png`,
    loader_path: `${id}.png`,
    tags: ['output'],
    created_at: '2026-08-26T00:00:00Z',
    updated_at: '2026-08-26T00:00:00Z'
  }
}

function response(
  ids: string[],
  {
    hasMore = false,
    nextCursor,
    total = ids.length
  }: { hasMore?: boolean; nextCursor?: string; total?: number } = {}
): Response {
  const body: AssetResponse = {
    assets: ids.map(asset),
    total,
    has_more: hasMore,
    ...(nextCursor === undefined ? {} : { next_cursor: nextCursor })
  }
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' }
  })
}

async function createList(
  key: string,
  initialIds: string[],
  options: { hasMore?: boolean; nextCursor?: string; total?: number } = {}
) {
  fetchApiMock.mockResolvedValueOnce(response(initialIds, options))
  const scope = effectScope()
  const list = scope.run(() => useAssetsQuery({ name_contains: key }))!
  onTestFinished(() => scope.stop())
  await vi.waitFor(() => expect(toValue(list.isLoading)).toBe(false))
  return list
}

function requestedAfterCursors() {
  return fetchApiMock.mock.calls.slice(1).map(([url]) => {
    const requestUrl = new URL(url, 'http://localhost')
    return requestUrl.searchParams.get('after')
  })
}

const transientFailures: {
  name: string
  fail: () => Promise<Response>
  reason: string
}[] = [
  {
    name: 'HTTP 500',
    fail: () => Promise.resolve(new Response(null, { status: 500 })),
    reason: 'asset request failed'
  },
  {
    name: 'offline request',
    fail: () => Promise.reject(new Error('offline')),
    reason: 'asset fetch failed'
  }
]

describe('useAssetsQuery loadMore transient failure retry', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it.for(transientFailures)(
    'retains rows and retries the same cursor after $name',
    async ({ fail, reason }) => {
      const list = await createList(`retry-${reason}`, ['newest'], {
        hasMore: true,
        nextCursor: 'page-2'
      })
      fetchApiMock
        .mockImplementationOnce(fail)
        .mockResolvedValueOnce(response(['older'], { hasMore: false }))

      await list.loadMore()
      await vi.waitFor(() => expect(toValue(list.isLoading)).toBe(false))

      expect(console.error).toHaveBeenCalledWith(reason, expect.anything())
      expect(toValue(list.items).map(({ id }) => id)).toEqual(['newest'])
      expect(toValue(list.hasMore)).toBe(false)
      await vi.advanceTimersByTimeAsync(2000)
      expect(toValue(list.hasMore)).toBe(true)

      await list.loadMore()
      await vi.waitFor(() => expect(toValue(list.isLoading)).toBe(false))

      expect(requestedAfterCursors()).toEqual(['page-2', 'page-2'])
      expect(toValue(list.hasMore)).toBe(false)
      expect(toValue(list.items).map(({ id }) => id)).toEqual([
        'newest',
        'older'
      ])
    }
  )
})

const malformedResponses: {
  name: string
  response: Response
  reason: string
}[] = [
  {
    name: 'malformed JSON',
    response: new Response('{', {
      headers: { 'Content-Type': 'application/json' }
    }),
    reason: 'failed to decode asset json response'
  },
  {
    name: 'an invalid response schema',
    response: new Response(JSON.stringify({ assets: [] }), {
      headers: { 'Content-Type': 'application/json' }
    }),
    reason: 'Failed to parse asset response'
  }
]

describe('useAssetsQuery malformed response', () => {
  it.for(malformedResponses)(
    'terminates pagination after $name',
    async ({ response, reason }) => {
      const list = await createList(`malformed-${reason}`, ['newest'], {
        hasMore: true,
        nextCursor: 'page-2'
      })
      fetchApiMock.mockResolvedValueOnce(response)

      await expect(list.loadMore()).resolves.toBe(false)

      expect(console.error).toHaveBeenCalledWith(reason, expect.anything())
      expect(toValue(list.items).map(({ id }) => id)).toEqual(['newest'])
      expect(toValue(list.hasMore)).toBe(false)

      await expect(list.loadMore()).resolves.toBe(false)
      expect(requestedAfterCursors()).toEqual(['page-2'])
    }
  )
})

describe('useAssetsQuery refresh propagation', () => {
  it.for([
    { operation: 'loadNew', sourceIds: [] },
    { operation: 'loadNew', sourceIds: ['source-only'] },
    { operation: 'invalidate', sourceIds: [] },
    { operation: 'invalidate', sourceIds: ['source-only'] }
  ] as const)(
    'refreshes disjoint queries after $operation with source $sourceIds',
    async ({ operation, sourceIds }) => {
      let added = false
      vi.mocked(api.fetchApi).mockImplementation(async (url) => {
        const tags = new URL(url, 'http://localhost').searchParams.get(
          'tags_any'
        )
        const previous = tags === 'input' ? [...sourceIds] : ['other-root']
        return response(added ? ['new-input', ...previous] : previous, {
          hasMore: tags !== 'input' && sourceIds.length > 0,
          nextCursor: 'older'
        })
      })
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      const lists = scope.run(() => ({
        source: useAssetsQuery({ tags_any: ['input'] }),
        all: useAssetsQuery({ tags_any: ['input', 'output', 'temp'] })
      }))!
      await vi.waitFor(() => {
        expect(toValue(lists.source.isLoading)).toBe(false)
        expect(toValue(lists.all.isLoading)).toBe(false)
      })

      added = true
      await lists.source[operation]()

      expect(toValue(lists.source.items).map(({ id }) => id)).toEqual([
        'new-input',
        ...sourceIds
      ])
      expect(toValue(lists.all.items).map(({ id }) => id)).toEqual([
        'new-input',
        'other-root'
      ])
    }
  )
})

describe('useAssetsQuery stale invalidation', () => {
  it('preserves concurrent invalidations across an in-flight page', async () => {
    const list = await createList(
      'stale-in-flight',
      ['deleted-a', 'deleted-b', 'newest'],
      {
        hasMore: true,
        nextCursor: 'page-2'
      }
    )
    let resolvePage!: (response: Response) => void
    fetchApiMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePage = resolve
      })
    )

    const loading = list.loadMore()
    await vi.waitFor(() => expect(fetchApiMock).toHaveBeenCalledTimes(2))
    const invalidatingA = list.invalidate(['deleted-a'])
    const invalidatingB = list.invalidate(['deleted-b'])
    resolvePage(response(['deleted-a', 'deleted-b', 'older']))
    await Promise.all([loading, invalidatingA, invalidatingB])

    expect(toValue(list.items).map(({ id }) => id)).toEqual(['newest', 'older'])
  })

  it('runs a full invalidation queued behind a stale-item invalidation', async () => {
    const list = await createList('stale-then-full', ['deleted', 'old'])
    fetchApiMock.mockResolvedValueOnce(response(['fresh']))

    await Promise.all([list.invalidate(['deleted']), list.invalidate()])

    expect(toValue(list.items).map(({ id }) => id)).toEqual(['fresh'])
  })
})

describe('useAssetsQuery refresh in place', () => {
  function ids(prefix: string, count: number) {
    return Array.from({ length: count }, (_, i) => `${prefix}-${i}`)
  }

  function requestedParams() {
    return fetchApiMock.mock.calls.map(([url]) => {
      const { searchParams } = new URL(url, 'http://localhost')
      return [searchParams.get('after'), searchParams.get('limit')]
    })
  }

  async function createTwoPageList(key: string) {
    const list = await createList(key, ids('first', 100), {
      hasMore: true,
      nextCursor: 'page-2'
    })
    fetchApiMock.mockResolvedValueOnce(
      response(ids('second', 100), { hasMore: true, nextCursor: 'page-3' })
    )
    await list.loadMore()
    fetchApiMock.mockClear()
    return list
  }

  const listedIds = (list: {
    items: ReturnType<typeof useAssetsQuery>['items']
  }) => toValue(list.items).map(({ id }) => id)

  it('keeps every loaded page on screen until the same range has arrived', async () => {
    const list = await createTwoPageList('refresh-range')
    const loaded = [...ids('first', 100), ...ids('second', 100)]
    const refreshed = ['new', ...loaded.slice(0, 199)]
    let respond!: (response: Response) => void
    fetchApiMock.mockReturnValueOnce(
      new Promise((resolve) => {
        respond = resolve
      })
    )

    const refreshing = refreshAll()
    await vi.waitFor(() => expect(fetchApiMock).toHaveBeenCalledOnce())
    expect(listedIds(list)).toEqual(loaded)

    respond(response(refreshed, { hasMore: true, nextCursor: 'after-range' }))
    await refreshing
    expect(listedIds(list)).toEqual(refreshed)

    fetchApiMock.mockResolvedValueOnce(response([loaded[199], 'older']))
    await list.loadMore()
    expect(listedIds(list)).toEqual(['new', ...loaded, 'older'])
    expect(requestedParams()).toEqual([
      [null, '200'],
      ['after-range', '100']
    ])
  })

  it('splits a range larger than the biggest page the server allows', async () => {
    const list = await createList('refresh-split', ids('a', 600), {
      hasMore: true,
      nextCursor: 'more'
    })
    fetchApiMock.mockClear()
    fetchApiMock
      .mockResolvedValueOnce(
        response(ids('a', 500), { hasMore: true, nextCursor: 'rest' })
      )
      .mockResolvedValueOnce(response(ids('b', 100)))

    await refreshAll()

    expect(requestedParams()).toEqual([
      [null, '500'],
      ['rest', '100']
    ])
    expect(listedIds(list)).toEqual([...ids('a', 500), ...ids('b', 100)])
    expect(toValue(list.hasMore)).toBe(false)
  })

  it.for([
    {
      name: 'a rejected request',
      failure: new Response(null, { status: 400 })
    },
    { name: 'a malformed response', failure: new Response('{') }
  ])('keeps the list and its paging after $name', async ({ name, failure }) => {
    const list = await createTwoPageList(`refresh-failure-${name}`)
    const loaded = listedIds(list)
    fetchApiMock.mockResolvedValueOnce(failure)

    await refreshAll()

    expect(listedIds(list)).toEqual(loaded)
    expect(toValue(list.hasMore)).toBe(true)
    fetchApiMock.mockResolvedValueOnce(response(['older']))
    await list.loadMore()
    expect(listedIds(list)).toEqual([...loaded, 'older'])
    expect(requestedParams().at(-1)).toEqual(['page-3', '100'])
  })

  it('does not bring back an asset deleted while the refresh was in flight', async () => {
    const list = await createList('refresh-deleted', ['deleted', 'kept'])
    let respond!: (response: Response) => void
    fetchApiMock.mockReturnValueOnce(
      new Promise((resolve) => {
        respond = resolve
      })
    )

    const refreshing = refreshAll()
    await vi.waitFor(() => expect(fetchApiMock).toHaveBeenCalledTimes(2))
    const deleting = list.invalidate(['deleted'])
    respond(response(['deleted', 'kept']))
    await Promise.all([refreshing, deleting])

    expect(listedIds(list)).toEqual(['kept'])
  })
})

describe('useAssetsQuery loadNew in other orders', () => {
  async function createSortedList(
    sort: 'created_at' | 'name',
    initialIds: string[],
    options: { hasMore?: boolean; nextCursor?: string } = {}
  ) {
    fetchApiMock.mockResolvedValueOnce(response(initialIds, options))
    const scope = effectScope()
    const list = scope.run(() => useAssetsQuery({ sort, order: 'asc' }))!
    onTestFinished(() => scope.stop())
    await vi.waitFor(() => expect(toValue(list.isLoading)).toBe(false))
    fetchApiMock.mockClear()
    return list
  }

  const listedIds = (list: Awaited<ReturnType<typeof createSortedList>>) =>
    toValue(list.items).map(({ id }) => id)

  it('leaves oldest first alone while later pages are still to be loaded', async () => {
    const list = await createSortedList('created_at', ['oldest'], {
      hasMore: true,
      nextCursor: 'page-2'
    })

    await list.loadNew()

    expect(fetchApiMock).not.toHaveBeenCalled()
    expect(listedIds(list)).toEqual(['oldest'])
  })

  it('adds a new asset at the end of a fully loaded oldest first list', async () => {
    const list = await createSortedList('created_at', ['oldest', 'older'])
    fetchApiMock
      .mockResolvedValueOnce(response(['new']))
      .mockResolvedValueOnce(response(['oldest', 'older', 'new']))

    await list.loadNew()

    expect(listedIds(list)).toEqual(['oldest', 'older', 'new'])
  })

  it('puts a new asset where the server sorts it by name', async () => {
    const list = await createSortedList('name', ['a', 'c'], {
      hasMore: true,
      nextCursor: 'after-c'
    })
    fetchApiMock
      .mockResolvedValueOnce(response(['b']))
      .mockResolvedValueOnce(
        response(['a', 'b', 'c'], { hasMore: true, nextCursor: 'after-c' })
      )

    await list.loadNew()

    expect(listedIds(list)).toEqual(['a', 'b', 'c'])
  })

  it('refreshes once for a new asset that sorts beyond the loaded range', async () => {
    const list = await createSortedList('name', ['a', 'b'], {
      hasMore: true,
      nextCursor: 'after-b'
    })
    const loadedRange = () =>
      response(['a', 'b'], { hasMore: true, nextCursor: 'after-b' })
    fetchApiMock
      .mockResolvedValueOnce(response(['z']))
      .mockResolvedValueOnce(loadedRange())
      .mockResolvedValueOnce(response(['z']))

    await list.loadNew()
    await list.loadNew()

    expect(
      fetchApiMock.mock.calls.map(([url]) =>
        new URL(url, 'http://localhost').searchParams.get('limit')
      )
    ).toEqual(['1', '100', '1'])
  })
})

describe('useAssetsQuery joined pagination', () => {
  it('reports shared progress to a caller joining a completed page task', async () => {
    const list = await createList('joined-progress', ['newest'], {
      hasMore: true,
      nextCursor: 'page-2'
    })
    fetchApiMock.mockResolvedValueOnce(response(['older']))
    let joinedLoad: Promise<boolean> | undefined
    const stopWatching = watch(
      () => toValue(list.items).length,
      () => {
        queueMicrotask(() => {
          joinedLoad = list.loadMore()
        })
      },
      { flush: 'sync' }
    )
    onTestFinished(stopWatching)

    const firstLoad = list.loadMore()

    await expect(firstLoad).resolves.toBe(true)
    await vi.waitFor(() => expect(joinedLoad).toBeDefined())
    await expect(joinedLoad).resolves.toBe(true)
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
  })
})

describe('useAssetsQuery loadNew pagination', () => {
  it('prepends multiple pages in newest-to-oldest order', async () => {
    const list = await createList('order', ['known'])
    fetchApiMock
      .mockResolvedValueOnce(
        response(['newest', 'newer'], { hasMore: true, nextCursor: 'page-2' })
      )
      .mockResolvedValueOnce(
        response(['new'], { hasMore: true, nextCursor: 'page-3' })
      )
      .mockResolvedValueOnce(response(['newish'], { hasMore: false }))

    await list.loadNew()

    expect(toValue(list.items).map(({ id }) => id)).toEqual([
      'newest',
      'newer',
      'new',
      'newish',
      'known'
    ])
    expect(requestedAfterCursors()).toEqual([null, 'page-2', 'page-3'])
  })

  it('stops at a known id without inserting duplicates from overlapping pages', async () => {
    const list = await createList('known-id', ['known', 'old'])
    fetchApiMock
      .mockResolvedValueOnce(
        response(['new'], { hasMore: true, nextCursor: 'page-2' })
      )
      .mockResolvedValueOnce(
        response(['new', 'known', 'older-unseen'], {
          hasMore: true,
          nextCursor: 'page-3'
        })
      )
      .mockRejectedValue(new Error('unexpected page after known id'))

    await list.loadNew()

    expect(fetchApiMock).toHaveBeenCalledTimes(3)
    expect(toValue(list.items).map(({ id }) => id)).toEqual([
      'new',
      'known',
      'old'
    ])
    expect(requestedAfterCursors()).toEqual([null, 'page-2'])
  })

  it('terminates when the cursor does not advance', async () => {
    const list = await createList('stuck-cursor', ['known'])
    fetchApiMock
      .mockResolvedValueOnce(
        response(['newest'], { hasMore: true, nextCursor: 'stuck' })
      )
      .mockResolvedValueOnce(
        response(['newer'], { hasMore: true, nextCursor: 'stuck' })
      )
      .mockRejectedValue(new Error('unexpected extra page'))

    await list.loadNew()

    expect(fetchApiMock).toHaveBeenCalledTimes(3)
    expect(toValue(list.items).map(({ id }) => id)).toEqual([
      'newest',
      'newer',
      'known'
    ])
    expect(requestedAfterCursors()).toEqual([null, 'stuck'])
  })

  it('terminates when cursors cycle', async () => {
    const list = await createList('cycling-cursor', ['known'])
    fetchApiMock
      .mockResolvedValueOnce(
        response(['newest'], { hasMore: true, nextCursor: 'A' })
      )
      .mockResolvedValueOnce(
        response(['newer'], { hasMore: true, nextCursor: 'B' })
      )
      .mockResolvedValueOnce(
        response(['new'], { hasMore: true, nextCursor: 'A' })
      )
      .mockRejectedValue(new Error('unexpected page after cursor cycle'))

    await list.loadNew()

    expect(fetchApiMock).toHaveBeenCalledTimes(4)
    expect(toValue(list.items).map(({ id }) => id)).toEqual([
      'newest',
      'newer',
      'new',
      'known'
    ])
    expect(requestedAfterCursors()).toEqual([null, 'A', 'B'])
  })
})

describe('useAssetsQuery loadMore pagination', () => {
  it('deduplicates overlapping pages and reports successful progress', async () => {
    const list = await createList('load-more', ['newest', 'overlap'], {
      hasMore: true,
      nextCursor: 'page-2'
    })
    fetchApiMock.mockResolvedValueOnce(
      response(['overlap', 'older'], { hasMore: false })
    )

    await expect(list.loadMore()).resolves.toBe(true)

    expect(toValue(list.items).map(({ id }) => id)).toEqual([
      'newest',
      'overlap',
      'older'
    ])
  })

  it('stops pagination when a cursor does not advance', async () => {
    const list = await createList('stuck-load-more', ['newest'], {
      hasMore: true,
      nextCursor: 'stuck'
    })
    fetchApiMock.mockResolvedValueOnce(
      response(['older'], { hasMore: true, nextCursor: 'stuck' })
    )

    await expect(list.loadMore()).resolves.toBe(true)

    expect(toValue(list.hasMore)).toBe(false)
    await expect(list.loadMore()).resolves.toBe(false)
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
  })

  it('stops pagination when cursors cycle across calls', async () => {
    const list = await createList('cycling-load-more', ['newest'], {
      hasMore: true,
      nextCursor: 'A'
    })
    fetchApiMock
      .mockResolvedValueOnce(
        response(['older'], { hasMore: true, nextCursor: 'B' })
      )
      .mockResolvedValueOnce(
        response(['oldest'], { hasMore: true, nextCursor: 'A' })
      )

    await expect(list.loadMore()).resolves.toBe(true)
    await expect(list.loadMore()).resolves.toBe(true)

    expect(toValue(list.hasMore)).toBe(false)
    await expect(list.loadMore()).resolves.toBe(false)
    expect(fetchApiMock).toHaveBeenCalledTimes(3)
  })
})

describe('useAssetsQuery request params', () => {
  it('asks Cloud to skip the total count on every page', async () => {
    const list = await createList('params', ['newest'], {
      hasMore: true,
      nextCursor: 'page-2'
    })
    fetchApiMock.mockResolvedValueOnce(response(['older'], { hasMore: false }))

    await list.loadMore()

    const requests = fetchApiMock.mock.calls.map(
      ([url]) => new URL(url, 'http://localhost').searchParams
    )
    expect(requests).toHaveLength(2)
    for (const params of requests) {
      expect(params.get('include_total')).toBe('false')
      expect(params.get('include_public')).toBe('false')
    }
  })
})

describe('useAssetsQuery capped totals', () => {
  it.for([
    { runtime: 'cloud', isCloud: true, expected: 'true' },
    { runtime: 'local', isCloud: false, expected: null }
  ])(
    'sends capped_total=$expected on $runtime',
    async ({ runtime, isCloud, expected }) => {
      mockIsCloud.mockReturnValue(isCloud)

      await createList(`capped-total-${runtime}`, ['newest'])

      const requestedUrl = new URL(
        fetchApiMock.mock.calls[0][0],
        'http://localhost'
      )
      expect(requestedUrl.searchParams.get('capped_total')).toBe(expected)
    }
  )

  it('keeps loading pages while has_more holds at the capped total', async () => {
    mockIsCloud.mockReturnValue(true)
    const list = await createList('capped-total-paging', ['newest'], {
      hasMore: true,
      nextCursor: 'page-2',
      total: 1
    })
    fetchApiMock.mockResolvedValueOnce(
      response(['older'], {
        hasMore: true,
        nextCursor: 'page-3',
        total: 1
      })
    )

    await expect(list.loadMore()).resolves.toBe(true)

    expect(toValue(list.items).map(({ id }) => id)).toEqual(['newest', 'older'])
    expect(toValue(list.hasMore)).toBe(true)
    expect(requestedAfterCursors()).toEqual(['page-2'])
  })

  it('stays silent and avoids backoff on AbortError', async () => {
    fetchApiMock.mockRejectedValueOnce(
      new DOMException('The selected project changed', 'AbortError')
    )
    const scope = effectScope()
    const list = scope.run(() =>
      useAssetsQuery({ name_contains: 'project-switch-abort' })
    )!
    onTestFinished(() => scope.stop())

    await vi.waitFor(() => expect(fetchApiMock).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(toValue(list.isLoading)).toBe(false))

    expect(console.error).not.toHaveBeenCalled()
    expect(toValue(list.hasMore)).toBe(true)
  })
})
