import { anonymousApiAuthProvider } from '@comfyorg/api-client/apiAuthProvider'
import { ComfyApi } from '@comfyorg/api-client/ComfyApi'
import type { AssetItem, AssetResponse } from '@comfyorg/assets-core/schema'
import VirtualGrid from '@comfyorg/design-system/common/VirtualGrid'
import type { ErrorResponse, ListAssetsData } from '@comfyorg/ingest-types'
import { zErrorResponse } from '@comfyorg/ingest-types/zod'
import { fireEvent, render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, effectScope, h, nextTick, toValue, watch } from 'vue'

import { useAssetSelection } from '@/platform/assets/composables/useAssetSelection'
import {
  refreshAll,
  useAssetsQuery,
} from '@/platform/assets/composables/useAssetsQuery'
import { useAssetSelectionStore } from '@/platform/assets/stores/useAssetSelectionStore'
import { fetchWithUnifiedRemint } from '@/platform/auth/unified/remintRetry'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))

const mockIsCloud = vi.hoisted(() => vi.fn(() => false))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockIsCloud()
  },
}))

const fetchApiMock = vi.mocked(api.fetchApi)

function asset(id: string): AssetItem {
  return {
    id,
    name: `${id}.png`,
    loader_path: `${id}.png`,
    tags: ['output'],
    created_at: '2026-08-26T00:00:00Z',
    updated_at: '2026-08-26T00:00:00Z',
  }
}

function response(
  ids: string[],
  {
    hasMore = false,
    nextCursor,
    total = ids.length,
  }: { hasMore?: boolean; nextCursor?: string; total?: number } = {},
): Response {
  const body: AssetResponse = {
    assets: ids.map(asset),
    total,
    has_more: hasMore,
    ...(nextCursor === undefined ? {} : { next_cursor: nextCursor }),
  }
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
  })
}

type Query = NonNullable<ListAssetsData['query']>
type List = ReturnType<typeof useAssetsQuery>
type AssetSort = NonNullable<Query['sort']>

const sortFields: AssetSort[] = [
  'created_at',
  'updated_at',
  'name',
  'size',
  'last_access_time',
]

function badRequest(code: string, message: string) {
  return Response.json({ code, message } satisfies ErrorResponse, {
    status: 400,
  })
}

function dated(id: string, seconds: number): AssetItem {
  return {
    ...asset(id),
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString(),
  }
}

function assetServer(
  rows: AssetItem[],
  {
    cap = 500,
    cursors = true,
    overlap = false,
  }: {
    cap?: number
    cursors?: boolean | 'first'
    overlap?: boolean
  } = {},
) {
  const anchors = new Map<string, { sort: AssetSort; row: AssetItem }>()
  const issued: string[] = []
  const pages: AssetItem[][] = []

  function ordered(query: Query, anchor?: AssetItem) {
    const field = query.sort ?? 'created_at'
    const direction = query.order === 'asc' ? 1 : -1
    function compareField(a: AssetItem, b: AssetItem) {
      if (field === 'size') return (a.size ?? 0) - (b.size ?? 0)
      if (field === 'name') return a.name.localeCompare(b.name)
      return (
        (Date.parse(a[field] ?? '') || 0) - (Date.parse(b[field] ?? '') || 0)
      )
    }
    const compare = (a: AssetItem, b: AssetItem) =>
      direction * (compareField(a, b) || a.id.localeCompare(b.id))
    const term = query.name_contains?.toLowerCase() ?? ''
    return rows
      .filter((row) => row.name.toLowerCase().includes(term))
      .filter(
        (row) =>
          !query.tags_any ||
          row.tags.some((tag) => query.tags_any?.includes(tag)),
      )
      .filter((row) => !row.tags.some((tag) => query.tags_none?.includes(tag)))
      .filter((row) => !anchor || compare(row, anchor) > 0)
      .sort(compare)
      .slice(anchor ? 0 : query.offset)
  }

  function page(url: string) {
    const params = new URL(url, 'http://localhost').searchParams
    const field = params.get('sort') ?? 'created_at'
    const sort = sortFields.find((candidate) => candidate === field)
    const after = params.get('after')
    const anchor = after ? anchors.get(after) : undefined
    const limit = Number(params.get('limit'))
    if (!sort) return badRequest('INVALID_SORT', 'Unknown asset sort field')
    if (!Number.isInteger(limit) || limit < 1 || limit > 500)
      return badRequest('INVALID_LIMIT', 'Limit must be between 1 and 500')
    if (
      after !== null &&
      (sort === 'last_access_time' || anchor?.sort !== sort)
    )
      return badRequest(
        'INVALID_CURSOR',
        'Cursor is invalid for this sort field',
      )
    const offset = anchor ? 0 : Number(params.get('offset'))
    if (!Number.isInteger(offset) || offset < 0)
      return badRequest(
        'INVALID_OFFSET',
        'Offset must be a non-negative integer',
      )
    const matching = ordered(
      {
        sort,
        order: params.get('order') === 'asc' ? 'asc' : 'desc',
        name_contains: params.get('name_contains') ?? undefined,
        tags_any: params.get('tags_any')?.split(','),
        tags_none: params.get('tags_none')?.split(','),
        offset,
      },
      anchor?.row,
    )
    if (anchor && overlap) matching.unshift(anchor.row)
    const assets = matching.slice(0, Math.min(cap, limit))
    pages.push(assets)
    const has_more = matching.length > assets.length
    const last = assets.at(-1)
    let next_cursor: string | undefined
    if (
      last &&
      has_more &&
      sort !== 'last_access_time' &&
      (cursors === 'first' ? pages.length === 1 : cursors)
    ) {
      next_cursor = JSON.stringify([sort, last[sort], last.id])
      anchors.set(next_cursor, { sort, row: { ...last } })
      issued.push(next_cursor)
    }
    return Response.json({
      assets,
      total: assets.length ? offset + assets.length + Number(has_more) : 0,
      has_more,
      next_cursor,
    } satisfies AssetResponse)
  }

  fetchApiMock.mockImplementation(async (url) => page(url))
  return {
    page,
    pages,
    issued,
    ids: (query: Query) =>
      ordered(
        query,
        query.after ? anchors.get(query.after)?.row : undefined,
      ).map(({ id }) => id),
  }
}

function afterServerPage(
  server: ReturnType<typeof assetServer>,
  count: number,
  update: () => void,
) {
  const target = server.pages.length + count
  fetchApiMock.mockImplementation(async (url) => {
    const reply = server.page(url)
    if (server.pages.length === target) update()
    return reply
  })
}

function listedIds(list: List) {
  return toValue(list.items).map(({ id }) => id)
}

async function openList(query: Query) {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const list = scope.run(() => useAssetsQuery(query))!
  await vi.advanceTimersByTimeAsync(0)
  expect(toValue(list.isLoading)).toBe(false)
  return { list, scope }
}

async function finishPages(list: List, complete = true) {
  for (let i = 0; i < 20 && toValue(list.hasMore); i++) {
    if (!(await list.loadMore())) break
  }
  expect(toValue(list.isComplete)).toBe(complete)
  return listedIds(list)
}

function responseWithUnfinishedBody(signal?: AbortSignal | null): Response {
  const body = new ReadableStream({
    start(controller) {
      signal?.addEventListener('abort', () =>
        controller.error(new DOMException('aborted', 'AbortError')),
      )
    },
  })
  return new Response(body)
}

function responseWithBrokenBody() {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.error(new TypeError('connection closed'))
      },
    }),
  )
}

async function createList(
  key: string,
  initialIds: string[],
  options: { hasMore?: boolean; nextCursor?: string; total?: number } = {},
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
    reason: 'asset request failed',
  },
  {
    name: 'offline request',
    fail: () => Promise.reject(new Error('offline')),
    reason: 'asset fetch failed',
  },
  {
    name: 'interrupted response body',
    fail: () => Promise.resolve(responseWithBrokenBody()),
    reason: 'failed to decode asset json response',
  },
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
        nextCursor: 'page-2',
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
        'older',
      ])
    },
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
      headers: { 'Content-Type': 'application/json' },
    }),
    reason: 'failed to decode asset json response',
  },
  {
    name: 'an invalid response schema',
    response: new Response(JSON.stringify({ assets: [] }), {
      headers: { 'Content-Type': 'application/json' },
    }),
    reason: 'Failed to parse asset response',
  },
]

describe('useAssetsQuery malformed response', () => {
  it.for(malformedResponses)(
    'terminates pagination after $name',
    async ({ response, reason }) => {
      const list = await createList(`malformed-${reason}`, ['newest'], {
        hasMore: true,
        nextCursor: 'page-2',
      })
      fetchApiMock.mockResolvedValueOnce(response)

      await expect(list.loadMore()).resolves.toBe(false)

      expect(console.error).toHaveBeenCalledWith(reason, expect.anything())
      expect(toValue(list.items).map(({ id }) => id)).toEqual(['newest'])
      expect(toValue(list.hasMore)).toBe(false)

      await expect(list.loadMore()).resolves.toBe(false)
      expect(requestedAfterCursors()).toEqual(['page-2'])
    },
  )
})

describe('useAssetsQuery refresh propagation', () => {
  it.for([
    { operation: 'loadNew', sourceIds: [] },
    { operation: 'loadNew', sourceIds: ['source-only'] },
    { operation: 'invalidate', sourceIds: [] },
    { operation: 'invalidate', sourceIds: ['source-only'] },
  ] as const)(
    'refreshes disjoint queries after $operation with source $sourceIds',
    async ({ operation, sourceIds }) => {
      let added = false
      vi.mocked(api.fetchApi).mockImplementation(async (url) => {
        const tags = new URL(url, 'http://localhost').searchParams.get(
          'tags_any',
        )
        const previous = tags === 'input' ? [...sourceIds] : ['other-root']
        return response(added ? ['new-input', ...previous] : previous, {
          hasMore: tags !== 'input' && sourceIds.length > 0,
          nextCursor: 'older',
        })
      })
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      const lists = scope.run(() => ({
        source: useAssetsQuery({ tags_any: ['input'] }),
        all: useAssetsQuery({ tags_any: ['input', 'output', 'temp'] }),
      }))!
      await vi.waitFor(() => {
        expect(toValue(lists.source.isLoading)).toBe(false)
        expect(toValue(lists.all.isLoading)).toBe(false)
      })

      added = true
      await lists.source[operation]()

      expect(toValue(lists.source.items).map(({ id }) => id)).toEqual([
        'new-input',
        ...sourceIds,
      ])
      expect(toValue(lists.all.items).map(({ id }) => id)).toEqual([
        'new-input',
        'other-root',
      ])
    },
  )
})

describe('useAssetsQuery stale invalidation', () => {
  it('preserves concurrent invalidations across an in-flight page', async () => {
    const list = await createList(
      'stale-in-flight',
      ['deleted-a', 'deleted-b', 'newest'],
      {
        hasMore: true,
        nextCursor: 'page-2',
      },
    )
    let resolvePage!: (response: Response) => void
    fetchApiMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePage = resolve
      }),
    )

    const loading = list.loadMore()
    await vi.waitFor(() => expect(fetchApiMock).toHaveBeenCalledTimes(2))
    const invalidatingA = list.invalidate(['deleted-a'])
    const invalidatingB = list.invalidate(['deleted-b'])
    resolvePage(response(['deleted-a', 'deleted-b', 'older']))
    await Promise.all([loading, invalidatingA, invalidatingB])

    expect(toValue(list.items).map(({ id }) => id)).toEqual(['newest', 'older'])
  })

  it.for([
    { load: 'loadMore', expected: ['kept', 'older'] },
    { load: 'loadNew', expected: ['new', 'kept', 'older'] },
  ] as const)(
    'can still load the next page after an invalidation cuts off the body of a $load',
    async ({ load, expected }) => {
      const list = await createList(
        `stale-cuts-off-${load}`,
        ['deleted', 'kept'],
        { hasMore: true, nextCursor: 'page-2' },
      )
      fetchApiMock
        .mockImplementationOnce((_url, init) =>
          Promise.resolve(responseWithUnfinishedBody(init?.signal)),
        )
        .mockImplementation(async (url) => {
          const after = new URL(url, 'http://localhost').searchParams.get(
            'after',
          )
          return after === 'page-2'
            ? response(['older'])
            : response(['new', 'kept'], { hasMore: true, nextCursor: 'page-2' })
        })

      const interrupted = list[load]()
      await vi.waitFor(() => expect(fetchApiMock).toHaveBeenCalledTimes(2))
      await list.invalidate(['deleted'])
      await interrupted

      expect(await list.loadMore()).toBe(true)
      expect(listedIds(list)).toEqual(expected)
      expect(fetchApiMock.mock.calls.at(-1)?.[0]).toContain('after=page-2')
      expect(console.error).not.toHaveBeenCalled()
    },
  )

  it('runs a full invalidation queued behind a stale-item invalidation', async () => {
    const list = await createList('stale-then-full', ['deleted', 'old'])
    fetchApiMock.mockResolvedValueOnce(response(['fresh']))

    await Promise.all([list.invalidate(['deleted']), list.invalidate()])

    expect(toValue(list.items).map(({ id }) => id)).toEqual(['fresh'])
  })
})

it('keeps the name search when loading further pages and new assets', async () => {
  fetchApiMock.mockResolvedValueOnce(
    response(['cat-2'], { hasMore: true, nextCursor: 'page-2' }),
  )
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const list = scope.run(() => useAssetsQuery({ name_contains: 'cat' }))!
  await vi.waitFor(() => expect(toValue(list.isLoading)).toBe(false))

  fetchApiMock.mockResolvedValueOnce(response(['cat-1']))
  await list.loadMore()
  fetchApiMock.mockResolvedValueOnce(response(['cat-3', 'cat-2']))
  await list.loadNew()

  expect(
    fetchApiMock.mock.calls.map(([url]) => {
      const { searchParams } = new URL(url, 'http://localhost')
      return [searchParams.get('after'), searchParams.get('name_contains')]
    }),
  ).toEqual([
    [null, 'cat'],
    ['page-2', 'cat'],
    [null, 'cat'],
  ])
  expect(toValue(list.items).map(({ id }) => id)).toEqual([
    'cat-3',
    'cat-2',
    'cat-1',
  ])
})

describe('useAssetsQuery edits across a page boundary', () => {
  const nameOrder = { sort: 'name', order: 'asc' } as const
  const checks = [nameOrder, {}].flatMap((query) =>
    ['before', 'after', 'aborted'].map((snapshot) => ({ query, snapshot })),
  )

  it.for(checks)(
    'case-010 keeps a pending creation for $query with the response $snapshot deletion',
    async ({ query, snapshot }) => {
      const rows = [dated('B', 2), dated('Z', 1)]
      const server = assetServer(rows)
      const { list } = await openList({ ...query, name_contains: '.png' })
      expect(listedIds(list)).toEqual(['B', 'Z'])
      rows.unshift(dated('A', 3))
      let release!: () => void
      const wait = new Promise<void>((resolve) => {
        release = resolve
      })
      fetchApiMock.mockImplementationOnce(async (url, options) => {
        const captured = snapshot === 'before' ? server.page(url) : undefined
        await wait
        if (snapshot === 'aborted') options?.signal?.throwIfAborted()
        return captured ?? server.page(url)
      })
      const updating = list.loadNew()
      await vi.advanceTimersByTimeAsync(0)
      expect(fetchApiMock).toHaveBeenCalledTimes(2)
      const changes: string[][] = []
      const stop = watch(
        () => listedIds(list),
        (ids) => changes.push(ids),
        { flush: 'sync' },
      )
      onTestFinished(stop)

      rows.splice(1, 1)
      const deleting = list.invalidate(['B'])
      expect(listedIds(list)).toEqual(['Z'])
      await vi.advanceTimersByTimeAsync(0)
      release()
      await Promise.all([updating, deleting])

      expect(listedIds(list)).toEqual(['A', 'Z'])
      expect(changes.flat()).not.toContain('B')
      expect(console.error).not.toHaveBeenCalled()
    },
  )

  it.for(
    [
      {
        id: 'case-011',
        initial: ['A', 'C', 'E'],
        remove: 'A',
        add: 'B',
        expected: ['B', 'C', 'E'],
      },
      {
        id: 'case-012',
        initial: ['B', 'C', 'E'],
        remove: 'C',
        add: 'A',
        expected: ['A', 'B', 'E'],
      },
    ].flatMap((scenario) =>
      [true, false].map((cursors) => ({ ...scenario, cursors })),
    ),
  )(
    '$id sees $add before the old boundary after removing $remove on loadMore with cursors=$cursors',
    async ({ initial, remove, add, expected, cursors }) => {
      const rows = initial.map(asset)
      assetServer(rows, { cap: 2, cursors })
      const { list } = await openList({ ...nameOrder, limit: 2 })
      expect(listedIds(list)).toEqual(initial.slice(0, 2))
      rows.splice(initial.indexOf(remove), 1)
      await list.invalidate([remove])
      rows.push(asset(add))

      await expect(list.loadMore()).resolves.toBe(true)

      expect(listedIds(list)).toEqual(expected)
      expect(toValue(list.isComplete)).toBe(true)
      await expect(list.loadMore()).resolves.toBe(false)
    },
  )

  it('case-010 restarts an interrupted second page once for concurrent deletions', async () => {
    const rows = ['B', 'C', 'Z', 'ZZ'].map(asset)
    const server = assetServer(rows, { cap: 2 })
    const { list } = await openList({
      ...nameOrder,
      name_contains: '.png',
      limit: 3,
    })
    await list.loadMore()
    rows.unshift(asset('A'))
    fetchApiMock
      .mockImplementationOnce(async (url) => server.page(url))
      .mockImplementationOnce(async (_, options) =>
        responseWithUnfinishedBody(options?.signal),
      )

    const checking = list.loadNew()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchApiMock).toHaveBeenCalledTimes(4)
    rows.splice(1, 2)
    const removing = [list.invalidate(['B']), list.invalidate(['C'])]
    expect(listedIds(list)).toEqual(['Z', 'ZZ'])
    await Promise.all([checking, ...removing])
    await vi.advanceTimersByTimeAsync(2500)

    expect(listedIds(list)).toEqual(['A', 'Z', 'ZZ'])
    expect(fetchApiMock).toHaveBeenCalledTimes(6)
    expect(console.error).not.toHaveBeenCalled()
  })

  it('case-010 recovers a creation queued behind a page interrupted by a deletion', async () => {
    const rows = ['B', 'Z', 'ZZ'].map(asset)
    assetServer(rows)
    const { list } = await openList({ ...nameOrder, limit: 2 })
    fetchApiMock.mockImplementationOnce(async (_, options) =>
      responseWithUnfinishedBody(options?.signal),
    )
    const paging = list.loadMore()
    rows.unshift(asset('A'))
    const checking = list.loadNew()
    await vi.advanceTimersByTimeAsync(0)
    rows.splice(1, 1)
    await Promise.all([paging, checking, list.invalidate(['B'])])

    expect(listedIds(list)).toEqual(['A', 'Z'])
    expect(await finishPages(list)).toEqual(['A', 'Z', 'ZZ'])
  })

  it('case-011 waits for the removal when the next page is requested in the same turn', async () => {
    const rows = ['A', 'C', 'E', 'G'].map(asset)
    assetServer(rows, { cap: 2 })
    const { list } = await openList({ ...nameOrder, limit: 2 })
    rows.shift()
    const removing = list.invalidate(['A'])
    rows.push(asset('B'))
    const loading = list.loadMore()

    await Promise.all([loading, removing])

    await expect(loading).resolves.toBe(true)
    expect(listedIds(list)).toEqual(['B', 'C', 'E'])
    expect(await finishPages(list)).toEqual(['B', 'C', 'E', 'G'])
  })

  const pageModes = [
    { cursors: true, overlap: false },
    { cursors: false, overlap: false },
    { cursors: true, overlap: true },
  ]

  it.for(
    [
      {
        id: 'case-017',
        offset: 1,
        remove: 'A',
        add: ['D'],
        expected: ['D', 'E', 'G'],
      },
      {
        id: 'case-018',
        offset: 0,
        remove: 'E',
        add: ['B'],
        expected: ['A', 'B', 'C', 'G'],
      },
      {
        id: 'case-019',
        offset: 1,
        remove: 'A',
        add: [],
        expected: ['E', 'G'],
      },
    ].flatMap((edit) => pageModes.map((mode) => ({ ...edit, ...mode }))),
  )(
    '$id rebuilds the page after removing unseen $remove on loadMore with cursors=$cursors overlap=$overlap',
    async ({ offset, remove, add, expected, cursors, overlap }) => {
      const rows = ['A', 'C', 'E', 'G'].map(asset)
      const server = assetServer(rows, { cap: 2, cursors, overlap })
      const query = { ...nameOrder, offset, limit: 2 }
      const { list } = await openList(query)
      const initial = server.ids(query).slice(0, 2)
      expect(listedIds(list)).toEqual(initial)
      rows.splice(
        rows.findIndex(({ id }) => id === remove),
        1,
      )
      await list.invalidate([remove])
      expect(listedIds(list)).toEqual(initial)
      rows.push(...add.map(asset))

      await expect(list.loadMore()).resolves.toBe(true)

      expect(listedIds(list)).toEqual(expected)
      expect(listedIds(list)).toEqual(server.ids(query))
      expect(toValue(list.isComplete)).toBe(true)
      const count = server.pages.length
      await expect(list.loadMore()).resolves.toBe(false)
      expect(server.pages).toHaveLength(count)
    },
  )

  const edits = [
    { offset: 0, remove: 'A' },
    { offset: 0, remove: 'G' },
    { offset: 1, remove: 'A' },
    { offset: 1, remove: 'C' },
    { offset: 1, remove: 'G' },
  ].flatMap((edit) =>
    [[], ['B']].flatMap((add) =>
      [1, 2].flatMap((limit) =>
        pageModes.map((mode) => ({ ...edit, ...mode, limit, add })),
      ),
    ),
  )

  it.for(edits)(
    'matches the server on loadMore after removing $remove and adding $add at offset=$offset limit=$limit cursors=$cursors overlap=$overlap',
    async ({ offset, remove, add, limit, cursors, overlap }) => {
      const rows = ['A', 'C', 'E', 'G', 'I', 'K'].map(asset)
      const server = assetServer(rows, { cap: 2, cursors, overlap })
      const query = { ...nameOrder, offset, limit }
      const { list } = await openList(query)
      const remaining = listedIds(list).filter((id) => id !== remove)
      rows.splice(
        rows.findIndex(({ id }) => id === remove),
        1,
      )
      const invalidating = list.invalidate([remove])
      rows.push(...add.map(asset))
      const loading = list.loadMore()
      await invalidating

      await expect(loading).resolves.toBe(true)

      const expected = server.ids(query)
      expect(listedIds(list)).toEqual(
        expected.slice(0, remaining.length + limit),
      )
      expect(await finishPages(list)).toEqual(expected)
      expect(server.pages.length).toBeLessThanOrEqual(2 * expected.length + 1)
    },
  )

  it('retains the selected boundary row across joined pages after an unseen deletion', async () => {
    const rows = ['A', 'C', 'E', 'G', 'I'].map(asset)
    const server = assetServer(rows, { cap: 2, overlap: true })
    const query = { ...nameOrder, offset: 1, limit: 1 }
    const { list, scope } = await openList(query)
    await list.loadMore()
    expect(listedIds(list)).toEqual(['C', 'E'])
    const selection = scope.run(() => {
      const current = useAssetSelection()
      watch(() => [...toValue(list.items)], current.reconcileSelection, {
        flush: 'sync',
      })
      current.setSelectedIds(['E'], [...toValue(list.items)])
      return current
    })!
    rows.pop()
    await list.invalidate(['I'])
    rows.push(asset('B'))
    const start = server.pages.length

    await Promise.all(Array.from({ length: 10 }, () => list.loadMore()))

    expect(listedIds(list)).toEqual(['B', 'C', 'E'])
    expect(selection.isSelected('E')).toBe(true)
    expect(useAssetSelectionStore().lastSelectedIndex).toBe(2)
    expect(server.pages.length - start).toBeLessThanOrEqual(3)
    expect(await finishPages(list)).toEqual(server.ids(query))
  })

  it('uses the absolute offset when a one-row server cap repeats the cursor', async () => {
    const rows = ['A', 'C', 'E', 'G'].map(asset)
    const server = assetServer(rows, { cap: 1, overlap: true })
    const query = { ...nameOrder, offset: 1, limit: 1 }
    const { list } = await openList(query)
    rows.shift()
    await list.invalidate(['A'])
    rows.push(asset('D'))

    await expect(list.loadMore()).resolves.toBe(true)

    expect(listedIds(list)).toEqual(['D', 'E'])
    expect(await finishPages(list)).toEqual(server.ids(query))
    expect(server.pages.length).toBeLessThanOrEqual(6)
  })

  it('ignores a late final page if an unseen row moved the starting offset', async () => {
    const rows = ['A', 'C', 'E', 'G'].map(asset)
    const server = assetServer(rows)
    const query = { ...nameOrder, offset: 1, limit: 2 }
    const { list } = await openList(query)
    let release!: () => void
    const wait = new Promise<void>((resolve) => {
      release = resolve
    })
    fetchApiMock.mockImplementationOnce(async (url) => {
      const stale = server.page(url)
      await wait
      return stale
    })
    const loading = list.loadMore()
    await vi.advanceTimersByTimeAsync(0)
    rows.shift()
    const removing = list.invalidate(['A'])
    rows.push(asset('D'))
    release()
    await Promise.all([loading, removing])

    expect(await finishPages(list)).toEqual(['D', 'E', 'G'])
    expect(server.pages).toHaveLength(3)
  })

  it('rechecks a previously complete offset range only once after an unseen deletion', async () => {
    const rows = ['A', 'C', 'E'].map(asset)
    const server = assetServer(rows)
    const { list } = await openList({ ...nameOrder, offset: 1, limit: 2 })
    expect(listedIds(list)).toEqual(['C', 'E'])
    expect(toValue(list.isComplete)).toBe(true)
    rows.shift()
    await list.invalidate(['A'])

    expect(await finishPages(list)).toEqual(['E'])
    await expect(list.loadMore()).resolves.toBe(false)
    expect(server.pages).toHaveLength(2)
  })

  it.for([
    { operation: 'loadNew', run: (list: List) => list.loadNew() },
    { operation: 'refreshAll', run: refreshAll },
  ])(
    'case-013 replaces B through a two-row overlapping window on $operation and continues beyond E',
    async ({ run }) => {
      const rows = ['B', 'C', 'E', 'F'].map(asset)
      assetServer(rows, { cap: 2, overlap: true })
      const { list } = await openList({ ...nameOrder, limit: 2 })
      await list.loadMore()
      expect(listedIds(list)).toEqual(['B', 'C', 'E'])
      rows[0] = asset('A')

      await run(list)

      expect(listedIds(list)).toEqual(['A', 'C', 'E'])
      expect(toValue(list.hasMore)).toBe(true)
      expect(await finishPages(list)).toEqual(['A', 'C', 'E', 'F'])
    },
  )
})

describe('asset server pagination contract', () => {
  function file(
    id: string,
    created: number,
    updated: number,
    size: number,
    accessed: number,
  ) {
    return {
      ...dated(id, created),
      updated_at: dated(id, updated).created_at,
      size,
      last_access_time: dated(id, accessed).created_at,
    }
  }

  it.for([
    { sort: 'name', expected: ['A', 'B', 'C'], tokens: 2 },
    { sort: 'created_at', expected: ['C', 'A', 'B'], tokens: 2 },
    { sort: 'updated_at', expected: ['B', 'C', 'A'], tokens: 2 },
    { sort: 'size', expected: ['B', 'A', 'C'], tokens: 2 },
    { sort: 'last_access_time', expected: ['C', 'B', 'A'], tokens: 0 },
  ] as const)(
    'follows $sort in ascending order across one-row pages',
    async ({ sort, expected, tokens }) => {
      const server = assetServer([
        file('A', 2, 3, 10, 3),
        file('B', 3, 1, 2, 2),
        file('C', 1, 2, 100, 1),
      ])
      const { list } = await openList({ sort, order: 'asc', limit: 1 })

      expect(await finishPages(list)).toEqual(expected)
      expect(server.issued).toHaveLength(tokens)
    },
  )

  it('ignores offset with a matching cursor and rejects invalid positions', async () => {
    const server = assetServer(['A', 'B', 'C'].map(asset))
    server.page('/assets?sort=name&order=asc&limit=1')
    const cursor = encodeURIComponent(server.issued[0])
    const next = server.page(
      `/assets?sort=name&order=asc&limit=1&after=${cursor}&offset=99`,
    )
    expect(next.status).toBe(200)
    expect(server.pages.at(-1)?.map(({ id }) => id)).toEqual(['B'])
    const negative = server.page('/assets?sort=name&limit=1&offset=-1')
    expect(negative.status).toBe(400)
    expect(zErrorResponse.parse(await negative.json())).toMatchObject({
      code: 'INVALID_OFFSET',
      message: expect.any(String),
    })
  })

  it.for([
    'sort=size&limit=1&after={cursor}',
    'sort=last_access_time&limit=1&after={cursor}',
    'sort=name&limit=1&after=unknown',
    'sort=missing&limit=1',
    'sort=name&limit=501',
  ])('returns typed validation errors for %s', async (params) => {
    const server = assetServer(['A', 'B'].map(asset))
    server.page('/assets?sort=name&order=asc&limit=1')
    const query = params.replace(
      '{cursor}',
      encodeURIComponent(server.issued[0]),
    )
    const invalid = server.page(`/assets?${query}`)
    expect(invalid.status).toBe(400)
    const error = zErrorResponse.parse(await invalid.json())
    expect(error.code).toBeTruthy()
    expect(error.message).toBeTruthy()
  })
})

describe('useAssetsQuery changes between pages', () => {
  const orders = [
    { sort: 'name', order: 'asc' },
    { sort: 'name', order: 'desc' },
    { sort: 'created_at', order: 'asc' },
    { sort: 'created_at', order: 'desc' },
  ] as const
  const combinations = orders.flatMap((order) =>
    [true, false].flatMap((cursors) =>
      [0, 1].flatMap((offset) =>
        [undefined, '.PNG'].map((name_contains) => ({
          ...order,
          cursors,
          offset,
          name_contains,
        })),
      ),
    ),
  )

  it.for(combinations)(
    'matches the server after mixed edits, $sort $order cursor=$cursors offset=$offset search=$name_contains',
    async ({ cursors, ...query }) => {
      const rows = [
        dated('A', 8),
        dated('C', 4),
        dated('E', 4),
        dated('G', 6),
        dated('I', 2),
        { ...dated('H', 3), name: 'H.txt' },
      ]
      const server = assetServer(rows, { cap: 2, cursors })
      const { list } = await openList({ ...query, limit: 3 })
      const removed = listedIds(list)[1]
      rows.splice(
        rows.findIndex(({ id }) => id === removed),
        1,
      )
      await list.invalidate([removed])
      rows.push(dated('B', 0), dated('F', 4), dated('J', 9))
      await Promise.all([list.loadNew(), list.loadNew()])
      expect(listedIds(list)).toEqual(
        server.ids(query).slice(0, listedIds(list).length),
      )
      expect(await finishPages(list)).toEqual(server.ids(query))

      rows.splice(0, 1, dated('D', 1))
      await list.loadNew()
      expect(listedIds(list)).toEqual(server.ids(query))
      expect(toValue(list.isComplete)).toBe(true)
    },
  )

  it('replaces B with A without a removal event even when Z still ends the result', async () => {
    const rows = [asset('B'), asset('Z')]
    assetServer(rows)
    const { list } = await openList({
      sort: 'name',
      order: 'asc',
      name_contains: '.png',
    })
    rows[0] = asset('A')

    await list.loadNew()

    expect(listedIds(list)).toEqual(['A', 'Z'])
  })

  it.for(['loadMore', 'loadNew'] as const)(
    'finds B before the deleted cursor C on %s',
    async (operation) => {
      const rows = [asset('A'), asset('C'), asset('E')]
      assetServer(rows)
      const { list } = await openList({ sort: 'name', order: 'asc', limit: 2 })
      expect(listedIds(list)).toEqual(['A', 'C'])
      rows.splice(1, 1)
      await list.invalidate(['C'])
      rows.push(asset('B'))

      await list[operation]()

      expect(await finishPages(list)).toEqual(['A', 'B', 'E'])
    },
  )

  it('keeps the initial after anchor through refresh and continuation', async () => {
    const rows = ['A', 'C', 'E', 'G'].map(asset)
    const server = assetServer(rows)
    const { list: source, scope } = await openList({
      sort: 'name',
      order: 'asc',
      limit: 1,
    })
    expect(listedIds(source)).toEqual(['A'])
    scope.stop()
    const { list } = await openList({
      sort: 'name',
      order: 'asc',
      after: server.issued[0],
      offset: 99,
      limit: 2,
    })
    expect(listedIds(list)).toEqual(['C', 'E'])
    rows.push(asset('B'), asset('0'))

    await list.loadNew()

    expect(await finishPages(list)).toEqual(['B', 'C', 'E', 'G'])
  })

  it('continues across overlaps and a missing cursor without repeating the initial offset', async () => {
    const server = assetServer(['0', 'A', 'B', 'C', 'D'].map(asset), {
      cursors: 'first',
      overlap: true,
    })
    const { list } = await openList({
      sort: 'name',
      order: 'asc',
      offset: 1,
      limit: 2,
    })
    expect(await finishPages(list)).toEqual(['A', 'B', 'C', 'D'])
    expect(
      fetchApiMock.mock.calls.map(([url]) => {
        const q = new URL(url, 'http://localhost').searchParams
        return [q.get('after'), q.get('offset')]
      }),
    ).toEqual([
      [null, '1'],
      [server.issued[0], null],
      [null, '4'],
    ])
  })

  it('discards a late page based on a deleted anchor', async () => {
    const rows = ['A', 'C', 'E'].map(asset)
    assetServer(rows)
    const { list } = await openList({ sort: 'name', order: 'asc', limit: 2 })
    let finish!: (value: Response) => void
    fetchApiMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const loading = list.loadMore()
    rows.splice(1, 1, asset('B'))
    const removing = list.invalidate(['C'])
    finish(response(['E']))
    await Promise.all([loading, removing])

    expect(await finishPages(list)).toEqual(['A', 'B', 'E'])
  })

  it('handles a creation and deletion dispatched together before the check starts', async () => {
    const rows = ['B', 'Z'].map(asset)
    assetServer(rows)
    const { list } = await openList({ sort: 'name', order: 'asc' })
    rows.splice(0, 1, asset('A'))

    await Promise.all([list.loadNew(), list.invalidate(['B'])])

    expect(listedIds(list)).toEqual(['A', 'Z'])
  })

  it('walks past an overlapping page with a fresh cursor during a refresh', async () => {
    fetchApiMock.mockResolvedValueOnce(response(['A', 'Z']))
    const { list } = await openList({ sort: 'name', order: 'asc' })
    fetchApiMock
      .mockResolvedValueOnce(
        response(['A'], { hasMore: true, nextCursor: 'one' }),
      )
      .mockResolvedValueOnce(
        response(['A'], { hasMore: true, nextCursor: 'two' }),
      )
      .mockResolvedValueOnce(response(['B', 'Z']))

    await list.loadNew()

    expect(listedIds(list)).toEqual(['A', 'B', 'Z'])
    expect(requestedAfterCursors()).toEqual([null, 'one', 'two'])
  })

  it.for([
    { count: 100, order: 'asc' },
    { count: 100, order: 'desc' },
    { count: 1000, order: 'asc' },
    { count: 1000, order: 'desc' },
  ] as const)(
    'detects a silent replacement at position 57 alongside a new edge in $count rows sorted $order',
    async ({ count, order }) => {
      const rows = Array.from({ length: count }, (_, i) =>
        dated(String(i), order === 'asc' ? i : count - i),
      )
      const server = assetServer(rows)
      const query = {
        sort: 'created_at',
        order,
        name_contains: '.png',
      } as const
      const { list } = await openList(query)
      expect((await finishPages(list))[56]).toBe('56')
      const start = server.pages.length
      rows[56] = { ...asset('replacement'), created_at: rows[56].created_at }
      rows.push(dated('edge', count + 1))

      await list.loadNew()

      expect(listedIds(list)).toContain('replacement')
      expect(listedIds(list)).not.toContain('56')
      expect(listedIds(list)).toEqual(server.ids(query))
      expect(toValue(list.isComplete)).toBe(true)
      expect(server.pages.slice(start).flat()).toHaveLength(count + 1)
      expect(server.pages.length - start).toBe(Math.ceil((count + 1) / 500))
    },
  )

  it.for(
    [100, 1000].flatMap((count) =>
      [true, false].flatMap((cursors) =>
        (
          [
            { sort: 'created_at', order: 'desc', offset: 0 },
            { sort: 'name', order: 'asc', offset: 1 },
          ] as const
        ).map((order) => ({ count, cursors, ...order })),
      ),
    ),
  )(
    'bounds requests after losing the last visible row among $count results, $sort cursors=$cursors',
    async ({ count, cursors, ...order }) => {
      const rows = Array.from({ length: count + 180 + order.offset }, (_, i) =>
        dated(String(i + 1).padStart(4, '0'), count + 180 - i),
      )
      const server = assetServer(rows, { cursors })
      const query = { ...order, name_contains: '.png', limit: 100 }
      const { list } = await openList(query)
      await loadRows(list, count)
      const start = server.pages.length
      const [removed] = rows.splice(order.offset + count - 1, 1)
      rows.unshift(dated('0000', count + 181))

      await list.loadNew()

      const expected = server.ids(query)
      const visible = listedIds(list)
      expect(server.pages.length - start).toBeLessThanOrEqual(
        Math.ceil(count / 500) + 2,
      )
      expect(visible.length).toBeGreaterThanOrEqual(count)
      expect(visible.length).toBeLessThanOrEqual(count + 100)
      expect(visible).not.toContain(removed.id)
      expect(visible).toEqual(expected.slice(0, visible.length))
      await expect(list.loadMore()).resolves.toBe(true)
      expect(listedIds(list)).toEqual(expected.slice(0, visible.length + 100))
      expect(await finishPages(list)).toEqual(expected)
    },
  )

  it.for([
    { count: 1000, cursors: true },
    { count: 1100, cursors: true },
    { count: 1100, cursors: false },
  ])(
    'keeps the selected thousandth search result when prepending one among $count rows cursor=$cursors',
    async ({ count, cursors }) => {
      const rows = Array.from({ length: count }, (_, i) =>
        dated(String(i), count - i),
      )
      const server = assetServer(rows, { cursors })
      const query = {
        sort: 'created_at',
        order: 'desc',
        name_contains: '.png',
        limit: 100,
      } as const
      const { list, scope } = await openList(query)
      await loadRows(list, 1000)
      const selection = scope.run(() => {
        const current = useAssetSelection()
        watch(() => [...toValue(list.items)], current.reconcileSelection)
        current.setSelectedIds(['999'], [...toValue(list.items)])
        return current
      })!
      const start = server.pages.length
      rows.push(dated('new', count + 1))

      await Promise.all(Array.from({ length: 50 }, () => list.loadNew()))
      await nextTick()

      expect(selection.isSelected('999')).toBe(true)
      expect(useAssetSelectionStore().lastSelectedIndex).toBe(1000)
      expect(listedIds(list)).toEqual(server.ids(query).slice(0, 1001))
      expect(server.pages.slice(start).map((page) => page.length)).toEqual([
        500, 500, 1,
      ])
      expect(await finishPages(list)).toEqual(server.ids(query))
    },
  )

  async function loadRows(list: List, count: number) {
    for (let i = 100; i < count; i += 100) await list.loadMore()
    expect(listedIds(list)).toHaveLength(count)
  }

  it('finds a backdated result inside a large search when its head is unchanged', async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => dated(String(i), i * 2))
    const server = assetServer(rows)
    const query = {
      sort: 'created_at',
      order: 'desc',
      name_contains: '.png',
    } as const
    const { list } = await openList(query)
    await loadRows(list, 1000)
    rows.push(dated('older', 259))

    await list.loadNew()

    expect(listedIds(list)).toEqual(server.ids(query))
    expect(toValue(list.isComplete)).toBe(true)
  })
})

const checkFailures = [
  {
    reason: '429',
    fail: () =>
      new Response(null, { status: 429, headers: { 'Retry-After': '1' } }),
  },
  { reason: '500', fail: () => new Response(null, { status: 500 }) },
  { reason: '503', fail: () => new Response(null, { status: 503 }) },
  { reason: 'broken 200 body', fail: responseWithBrokenBody },
]

function holdResponse() {
  let send!: (result: Response) => void
  const pending = new Promise<Response>((resolve) => {
    send = resolve
  })
  fetchApiMock.mockReturnValueOnce(pending)
  return send
}

async function openGrid(list: List, visible: boolean) {
  const height = 800
  const itemHeight = 200
  const scrollHeight = () => toValue(list.items).length * itemHeight
  let show!: () => void
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private callback: IntersectionObserverCallback
      constructor(callback: IntersectionObserverCallback) {
        this.callback = callback
      }
      observe(target: Element) {
        Object.defineProperties(target, {
          clientHeight: { configurable: true, value: height },
          scrollHeight: { configurable: true, get: scrollHeight },
        })
        const notify = (isIntersecting: boolean) =>
          this.callback(
            [
              fromPartial<IntersectionObserverEntry>({
                target,
                isIntersecting,
                time: 1,
              }),
            ],
            fromPartial<IntersectionObserver>({}),
          )
        show = () => notify(true)
        notify(visible)
      }
      disconnect() {}
    },
  )
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
      }
      observe(target: Element) {
        this.callback(
          [
            fromPartial<ResizeObserverEntry>({
              target,
              contentRect: new DOMRect(0, 0, 400, height),
            }),
          ],
          fromPartial<ResizeObserver>({}),
        )
      }
      disconnect() {}
    },
  )
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const loadMore = vi.fn(() => list.loadMore())
  const { unmount } = render(
    defineComponent(
      () => () =>
        h(
          VirtualGrid,
          {
            'data-testid': 'asset-grid',
            items: toValue(list.items),
            gridStyle: { display: 'grid', gridTemplateColumns: '400px' },
            defaultItemHeight: itemHeight,
            canLoadMore: toValue(list.hasMore),
            onLoadMore: loadMore,
          },
          { item: ({ item }: { item: AssetItem }) => h('button', item.id) },
        ),
    ),
  )
  onTestFinished(unmount)
  await vi.advanceTimersByTimeAsync(0)
  const cells = () =>
    screen.queryAllByRole('button').map((cell) => cell.textContent)
  const scroll = (scrollTop: number) =>
    fireEvent.scroll(screen.getByTestId('asset-grid'), {
      target: { scrollTop },
    })
  expect(cells()).toEqual(listedIds(list).slice(0, height / itemHeight + 1))
  return {
    cells,
    loadMore,
    show: () => show(),
    scrollToStart: () => scroll(0),
    scrollToEnd: () => scroll(Math.max(0, scrollHeight() - height)),
  }
}

describe('useAssetsQuery missing continuation after an initial cursor', () => {
  const nameOrder = { sort: 'name', order: 'asc', limit: 2 } as const

  function anchored(rows: AssetItem[], skip: number, cap = 500) {
    const server = assetServer(rows, { cursors: 'first', cap })
    server.page(`/assets?sort=name&order=asc&limit=1&offset=${skip - 1}`)
    return { ...nameOrder, after: server.issued[0] }
  }

  function requests() {
    return fetchApiMock.mock.calls.map(([url]) => {
      const params = new URL(url, 'http://localhost').searchParams
      expect(params.has('offset')).toBe(false)
      return { after: params.get('after'), limit: Number(params.get('limit')) }
    })
  }

  it.for([
    { operation: 'loadNew', run: (list: List) => list.loadNew() },
    { operation: 'refresh', run: refreshAll },
  ])(
    'case-056 publishes a silent replacement on $operation while hidden and continues from the search boundary',
    async ({ run }) => {
      vi.setTimerTickMode('manual')
      const rows = ['0', 'B', 'Z', 'ZZ'].map(asset)
      const query = { ...anchored(rows, 1), name_contains: '.png' }
      const { list } = await openList(query)
      const grid = await openGrid(list, false)
      expect(grid.cells()).toEqual(['B', 'Z'])
      rows[1] = asset('A')

      await run(list)
      await vi.advanceTimersByTimeAsync(500)

      expect(grid.cells()).toEqual(['A', 'Z'])
      expect(grid.loadMore).not.toHaveBeenCalled()
      grid.show()
      await grid.scrollToEnd()
      await vi.advanceTimersByTimeAsync(500)
      expect(grid.cells()).toEqual(['A', 'Z', 'ZZ'])
      expect(toValue(list.isComplete)).toBe(true)
      expect(requests().map(({ after }) => after)).toEqual(
        Array(3).fill(query.after),
      )
    },
  )

  it.for([undefined, 99])(
    'case-057 scrolls from the supplied cursor without falling back to offset %s',
    async (offset) => {
      vi.setTimerTickMode('manual')
      const rows = ['A', 'B', 'C', 'D', 'E', 'F'].map(asset)
      const query = { ...anchored(rows, 2), offset }
      const { list } = await openList(query)
      expect(listedIds(list)).toEqual(['C', 'D'])

      const grid = await openGrid(list, true)
      await grid.scrollToEnd()
      await vi.advanceTimersByTimeAsync(60000)

      expect(grid.cells()).toEqual(['C', 'D', 'E', 'F'])
      expect(grid.loadMore).toHaveBeenCalledOnce()
      expect(toValue(list.isComplete)).toBe(true)
      expect(requests()).toEqual([
        { after: query.after, limit: 2 },
        { after: query.after, limit: 4 },
      ])
    },
  )

  it('case-057 loads the next range only when the grid scrolls to the current end', async () => {
    vi.setTimerTickMode('manual')
    const ids = Array.from(
      { length: 43 },
      (_, i) => `file-${String(i + 1).padStart(2, '0')}`,
    )
    const rows = ['A', 'B', ...ids].map(asset)
    const query = { ...anchored(rows, 2), limit: 14 }
    const { list } = await openList(query)
    const grid = await openGrid(list, true)

    async function checkRange(count: number, loads: number) {
      await vi.advanceTimersByTimeAsync(500)
      expect(listedIds(list)).toEqual(ids.slice(0, count))
      expect(grid.loadMore).toHaveBeenCalledTimes(loads)
      expect(toValue(list.hasMore)).toBe(count < ids.length)
      expect(toValue(list.isComplete)).toBe(count === ids.length)
    }

    await checkRange(14, 0)
    expect(grid.cells()).toContain(ids[0])

    await grid.scrollToEnd()
    await checkRange(28, 1)
    expect(grid.cells()).toContain(ids[13])

    await grid.scrollToEnd()
    await checkRange(43, 2)
    expect(grid.cells()).toContain(ids[27])
    expect(requests()).toEqual([
      { after: query.after, limit: 14 },
      { after: query.after, limit: 28 },
      { after: query.after, limit: 56 },
    ])
  })

  it('uses the last issued cursor for an overlapping window until cursors resume', async () => {
    fetchApiMock
      .mockResolvedValueOnce(
        response(['C', 'D'], { hasMore: true, nextCursor: 'second' }),
      )
      .mockResolvedValueOnce(response(['D', 'E'], { hasMore: true }))
      .mockResolvedValueOnce(
        response(['D', 'E', 'F', 'G'], { hasMore: true, nextCursor: 'third' }),
      )
      .mockResolvedValueOnce(response(['G', 'H']))
    const { list } = await openList({ ...nameOrder, after: 'first' })

    expect(await finishPages(list)).toEqual(['C', 'D', 'E', 'F', 'G', 'H'])
    expect(requests()).toEqual([
      { after: 'first', limit: 2 },
      { after: 'second', limit: 2 },
      { after: 'second', limit: 4 },
      { after: 'third', limit: 2 },
    ])
  })

  it('replaces the repeated prefix in server order when more files arrive during paging', async () => {
    const rows = ['A', 'B', 'D', 'E', 'F'].map(asset)
    const query = anchored(rows, 2)
    const { list } = await openList(query)
    expect(listedIds(list)).toEqual(['D', 'E'])
    rows.push(asset('0'), asset('C'))

    await Promise.all(Array.from({ length: 50 }, () => list.loadMore()))

    expect(listedIds(list)).toEqual(['C', 'D', 'E', 'F'])
    expect(requests()).toHaveLength(2)
    expect(toValue(list.isComplete)).toBe(true)
  })

  it('widens just enough to retain the selected boundary during a hidden check', async () => {
    const rows = ['0', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'].map(asset)
    const query = anchored(rows, 1)
    const { list, scope } = await openList(query)
    await list.loadMore()
    expect(listedIds(list)).toEqual(['B', 'C', 'D', 'E'])
    const selection = scope.run(() => {
      const current = useAssetSelection()
      watch(() => [...toValue(list.items)], current.reconcileSelection, {
        flush: 'sync',
      })
      current.setSelectedIds(['E'], [...toValue(list.items)])
      return current
    })!
    rows.push(asset('A'))

    await Promise.all(Array.from({ length: 50 }, () => list.loadNew()))

    expect(listedIds(list)).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(selection.isSelected('E')).toBe(true)
    expect(useAssetSelectionStore().lastSelectedIndex).toBe(4)
    expect(requests().slice(2)).toEqual([
      { after: query.after, limit: 4 },
      { after: query.after, limit: 5 },
    ])
    expect(await finishPages(list)).toEqual([
      'A',
      'B',
      'C',
      'D',
      'E',
      'F',
      'G',
      'H',
      'I',
    ])
  })

  it.for([
    { reason: 'an empty page', repeated: [] },
    { reason: 'the same page', repeated: ['C', 'D'] },
    { reason: 'duplicate IDs', repeated: ['C', 'D', 'C', 'D'] },
  ])(
    'does not loop or discard rows when a wider response contains $reason',
    async ({ repeated }) => {
      fetchApiMock
        .mockResolvedValueOnce(response(['C', 'D'], { hasMore: true }))
        .mockResolvedValueOnce(response(repeated, { hasMore: true }))
      const { list } = await openList({ ...nameOrder, after: 'boundary' })

      await expect(list.loadMore()).resolves.toBe(false)
      expect(listedIds(list)).toEqual(['C', 'D'])
      expect(toValue(list.hasMore)).toBe(false)
      expect(toValue(list.isComplete)).toBe(false)
      await expect(list.loadMore()).resolves.toBe(false)
      expect(requests()).toHaveLength(2)
    },
  )

  it('rechecks the boundary when a deletion interrupts a wider request', async () => {
    const rows = ['0', 'B', 'D', 'E'].map(asset)
    const query = anchored(rows, 1)
    const { list } = await openList(query)
    const send = holdResponse()
    const pending = list.loadMore()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    rows.splice(1, 1, asset('A'))

    const deleting = list.invalidate(['B'])
    await Promise.all([deleting, list.loadNew(), list.loadMore()])
    send(response(['B', 'D', 'E']))
    await pending

    expect(listedIds(list)).toEqual(['A', 'D', 'E'])
    expect(toValue(list.isComplete)).toBe(true)
    expect(requests().every(({ after }) => after === query.after)).toBe(true)
    expect(requests().length).toBeLessThanOrEqual(4)
  })

  it.for([1, 2, 3])(
    'stops at a server cap of %i while keeping refreshed rows incomplete',
    async (cap) => {
      vi.setTimerTickMode('manual')
      const rows = ['0', 'B', 'C', 'D', 'E'].map(asset)
      const query = anchored(rows, 1, cap)
      const { list } = await openList(query)
      rows[1] = asset('A')

      await Promise.all(Array.from({ length: 50 }, () => list.loadNew()))
      const grid = await openGrid(list, true)
      await vi.advanceTimersByTimeAsync(60000)

      expect(grid.cells()).toEqual(['A', 'C', 'D'].slice(0, cap))
      expect(toValue(list.hasMore)).toBe(false)
      expect(toValue(list.isComplete)).toBe(false)
      await expect(list.loadMore()).resolves.toBe(false)
      expect(requests().every(({ after }) => after === query.after)).toBe(true)
      expect(requests().length).toBeLessThanOrEqual(4)
    },
  )

  it.for([
    { id: 'A', expected: ['C', 'CC'] },
    { id: 'C', expected: ['CC', 'D'] },
  ])(
    'rechecks a capped window once after invalidating $id',
    async ({ id, expected }) => {
      const rows = ['A', 'B', 'C', 'D', 'E', 'F'].map(asset)
      const query = anchored(rows, 2, 2)
      const { list } = await openList(query)
      expect(await finishPages(list, false)).toEqual(['C', 'D'])
      rows.splice(
        rows.findIndex((row) => row.id === id),
        1,
      )
      rows.push(asset('CC'))
      await list.invalidate([id])

      await Promise.all(Array.from({ length: 10 }, () => list.loadMore()))

      expect(listedIds(list)).toEqual(expected)
      expect(toValue(list.hasMore)).toBe(false)
      expect(toValue(list.isComplete)).toBe(false)
      await expect(list.loadMore()).resolves.toBe(false)
      expect(requests().length).toBeLessThanOrEqual(4)
    },
  )

  it('bounds widening at 500 rows without claiming the end of a longer result', async () => {
    const rows = Array.from({ length: 503 }, (_, i) =>
      asset(String(i).padStart(3, '0')),
    )
    const query = { ...anchored(rows, 1), limit: 1 }
    const { list } = await openList(query)

    await finishPages(list, false)

    expect(listedIds(list)).toEqual(rows.slice(1, 501).map(({ id }) => id))
    expect(toValue(list.hasMore)).toBe(false)
    expect(toValue(list.isComplete)).toBe(false)
    expect(requests().length).toBeLessThanOrEqual(10)
    expect(requests().at(-1)).toEqual({ after: query.after, limit: 500 })
    rows[57] = asset('057a')
    await list.loadNew()
    expect(listedIds(list)[56]).toBe('057a')
    expect(toValue(list.isComplete)).toBe(false)
    expect(requests().length).toBeLessThanOrEqual(11)
  })
})

describe('useAssetsQuery ordinary feed recovery', () => {
  const small = { limit: 2, ids: ['C', 'B', 'A'], newest: 'D' }
  const large = {
    limit: 100,
    ids: Array.from({ length: 103 }, (_, i) => `file-${i}`),
    newest: 'A',
  }

  async function pausedFeed(
    { limit, ids }: typeof small,
    cursors: boolean,
    fail: () => Response,
  ) {
    vi.setTimerTickMode('manual')
    const rows = ids.map((id, i) => dated(id, ids.length - i))
    const server = assetServer(rows, { cursors })
    const { list } = await openList({ limit })
    fetchApiMock.mockClear()
    fetchApiMock.mockImplementation(async () => fail())
    const grid = await openGrid(list, true)
    await grid.scrollToEnd()
    await vi.advanceTimersByTimeAsync(60000)

    expect(grid.loadMore).toHaveBeenCalled()
    expect(grid.loadMore.mock.calls.length).toBeLessThanOrEqual(2)
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    expect(listedIds(list)).toEqual(ids.slice(0, limit))
    expect(toValue(list.hasMore)).toBe(false)
    expect(toValue(list.isComplete)).toBe(false)
    grid.loadMore.mockClear()
    fetchApiMock.mockImplementation(async (url) => server.page(url))
    return { list, grid, rows }
  }

  it.for(
    checkFailures.flatMap((fault) =>
      [small, large].flatMap((feed) =>
        [false, true].flatMap((cursors) =>
          [[], [feed.newest]].map((added) => ({
            ...fault,
            ...feed,
            cursors,
            added,
          })),
        ),
      ),
    ),
  )(
    'case-044 resumes VirtualGrid after two $reason failures, limit=$limit cursors=$cursors added=$added',
    async (scenario) => {
      const { cursors, fail, added, ids } = scenario
      const { list, rows, grid } = await pausedFeed(scenario, cursors, fail)
      await grid.scrollToStart()
      rows.unshift(...added.map((id) => dated(id, ids.length + 1)))

      await list.loadNew()
      await grid.scrollToEnd()
      await vi.advanceTimersByTimeAsync(500)

      expect(listedIds(list)).toEqual([...added, ...ids])
      expect(grid.loadMore).toHaveBeenCalledOnce()
      expect(fetchApiMock).toHaveBeenCalledTimes(4)
      expect(toValue(list.isComplete)).toBe(true)
      expect(toValue(list.hasMore)).toBe(false)
      await grid.scrollToEnd()
      const visible = grid.cells()
      expect(visible).toEqual([...added, ...ids].slice(-visible.length))
    },
  )

  it.for(checkFailures)(
    'keeps paging paused after an interrupted head check with $reason',
    async ({ fail }) => {
      const { list, grid } = await pausedFeed(small, true, fail)
      fetchApiMock
        .mockResolvedValueOnce(
          response(['D'], { hasMore: true, nextCursor: 'continued' }),
        )
        .mockResolvedValueOnce(fail())

      await list.loadNew()
      await vi.advanceTimersByTimeAsync(60000)

      expect(grid.cells()).toEqual(['C', 'B'])
      expect(grid.loadMore).not.toHaveBeenCalled()
      expect(fetchApiMock).toHaveBeenCalledTimes(4)
      expect(toValue(list.hasMore)).toBe(false)
      expect(toValue(list.isComplete)).toBe(false)
    },
  )

  it('leaves automatic paging paused when the head cannot advance', async () => {
    const { list, grid } = await pausedFeed(
      small,
      true,
      () => new Response(null, { status: 500 }),
    )
    fetchApiMock.mockResolvedValueOnce(response([], { hasMore: true }))

    await list.loadNew()
    await vi.advanceTimersByTimeAsync(60000)

    expect(grid.cells()).toEqual(['C', 'B'])
    expect(grid.loadMore).not.toHaveBeenCalled()
    expect(fetchApiMock).toHaveBeenCalledTimes(3)
    expect(toValue(list.hasMore)).toBe(false)
  })

  it('allows one retry if paging fails again after an unchanged head succeeds', async () => {
    const fail = () => new Response(null, { status: 500 })
    const { list, grid } = await pausedFeed(small, true, fail)
    const previous = toValue(list.items)
    fetchApiMock
      .mockResolvedValueOnce(response(small.ids))
      .mockImplementation(async () => fail())

    await list.loadNew()
    await vi.advanceTimersByTimeAsync(60000)

    expect(toValue(list.items)).toBe(previous)
    expect(grid.loadMore).toHaveBeenCalledTimes(2)
    expect(fetchApiMock).toHaveBeenCalledTimes(5)
    expect(toValue(list.hasMore)).toBe(false)
    expect(toValue(list.isComplete)).toBe(false)
  })

  it('discards a late head check when another project opens during recovery', async () => {
    const { list, rows, grid } = await pausedFeed(
      small,
      false,
      () => new Response(null, { status: 500 }),
    )
    const reply = holdResponse()
    const check = list.loadNew()
    await vi.advanceTimersByTimeAsync(0)
    const signal = fetchApiMock.mock.calls.at(-1)?.[1]?.signal
    rows.splice(0, rows.length, dated('M', 3), dated('N', 2), dated('O', 1))
    const resetting = list.invalidate()
    expect(signal?.aborted).toBe(true)
    await Promise.all([resetting, check])
    await vi.advanceTimersByTimeAsync(500)
    expect(grid.cells()).toEqual(['M', 'N', 'O'])
    reply(response(['D', 'C', 'B', 'A']))
    await vi.advanceTimersByTimeAsync(60000)

    expect(grid.cells()).toEqual(['M', 'N', 'O'])
    expect(grid.loadMore).toHaveBeenCalledOnce()
    expect(toValue(list.isComplete)).toBe(true)
  })
})

describe('useAssetsQuery VirtualGrid recovery', () => {
  async function search(visible = true) {
    vi.setTimerTickMode('manual')
    const rows = ['B', 'Z'].map(asset)
    assetServer(rows)
    const { list, scope } = await openList({
      sort: 'name',
      order: 'asc',
      name_contains: '.png',
      limit: 2,
    })
    const grid = await openGrid(list, visible)
    expect(grid.cells()).toEqual(['B', 'Z'])
    fetchApiMock.mockClear()
    rows.unshift(asset('A'))
    return { list, scope, rows, grid }
  }

  it.for(
    checkFailures.flatMap((fault) => [
      { ...fault, reset: 'card', expected: ['A', 'Z'] },
      { ...fault, reset: 'project', expected: ['M', 'N'] },
    ]),
  )(
    'finishes the $reset reload during a retry after $reason before the stale reply',
    async ({ fail, expected }) => {
      const { list, rows, grid } = await search()
      fetchApiMock.mockResolvedValueOnce(fail())
      const reply = holdResponse()
      await list.loadNew()
      await vi.advanceTimersByTimeAsync(2000)
      expect(fetchApiMock).toHaveBeenCalledTimes(2)
      const signal = fetchApiMock.mock.calls[1][1]?.signal
      rows.splice(1, 1)
      const removed = list.invalidate(['B'])
      await vi.advanceTimersByTimeAsync(0)
      rows.splice(0, rows.length, ...expected.map(asset))
      const reload = list.invalidate()
      expect(signal?.aborted).toBe(true)
      const settled = vi.fn()
      void Promise.all([removed, reload]).then(settled)
      await vi.advanceTimersByTimeAsync(0)
      const beforeReply = grid.cells()
      reply(response(['A', 'B', 'Z']))
      await vi.advanceTimersByTimeAsync(5000)

      expect(beforeReply).toEqual(expected)
      expect(grid.cells()).toEqual(expected)
      expect(settled).toHaveBeenCalledOnce()
      expect(toValue(list.isLoading)).toBe(false)
      expect(toValue(list.isComplete)).toBe(true)
      expect(fetchApiMock).toHaveBeenCalledTimes(3)
      rows.unshift(asset('0'))
      await list.loadNew()
      expect(grid.cells()).toEqual(['0', ...expected])
    },
  )

  it.for(
    checkFailures.flatMap((fault) =>
      [true, false].map((visible) => ({ ...fault, visible })),
    ),
  )(
    'stops after the selection deletion and a second $reason with visible=$visible',
    async ({ fail, visible }) => {
      const { list, scope, rows, grid } = await search(visible)
      const selection = scope.run(() => {
        const current = useAssetSelection()
        watch(() => [...toValue(list.items)], current.reconcileSelection)
        current.setSelectedIds(['Z'], [...toValue(list.items)])
        return current
      })!
      fetchApiMock.mockImplementation(async () => fail())
      await list.loadNew()
      await vi.advanceTimersByTimeAsync(1600)
      rows.splice(1, 1)
      await list.invalidate(['B'])
      await vi.advanceTimersByTimeAsync(58400)

      expect(fetchApiMock).toHaveBeenCalledTimes(2)
      expect(grid.loadMore).not.toHaveBeenCalled()
      expect(grid.cells()).toEqual(['Z'])
      expect(toValue(list.hasMore)).toBe(false)
      expect(toValue(list.isComplete)).toBe(false)
      expect(toValue(list.isLoading)).toBe(false)
      assetServer(rows)
      await expect(list.loadMore()).resolves.toBe(true)
      expect(grid.cells()).toEqual(['A', 'Z'])
      expect(selection.isSelected('Z')).toBe(true)
      expect(toValue(list.isComplete)).toBe(true)
      expect(fetchApiMock).toHaveBeenCalledTimes(3)
    },
  )

  it.for([
    {
      event: 'execution_success',
      resume: (list: List) => list.loadNew(),
      pages: 1,
    },
    { event: 'refreshAll', resume: refreshAll, pages: 1 },
    { event: 'reset', resume: (list: List) => list.invalidate(), pages: 2 },
  ])(
    'resumes automatic paging after $event recovers the query',
    async ({ resume, pages }) => {
      const { list, rows, grid } = await search()
      fetchApiMock.mockImplementation(
        async () => new Response(null, { status: 500 }),
      )
      await list.loadNew()
      await vi.advanceTimersByTimeAsync(1600)
      rows.splice(1, 1)
      await list.invalidate(['B'])
      await vi.advanceTimersByTimeAsync(6000)
      expect(grid.loadMore).not.toHaveBeenCalled()
      expect(fetchApiMock).toHaveBeenCalledTimes(2)

      rows.push(...['C', 'D', 'E'].map(asset))
      assetServer(rows)
      await resume(list)
      await vi.advanceTimersByTimeAsync(1000)

      expect(grid.cells()).toEqual(['A', 'C', 'D', 'E', 'Z'])
      expect(grid.loadMore).toHaveBeenCalledTimes(pages)
      expect(toValue(list.isComplete)).toBe(true)
      expect(toValue(list.hasMore)).toBe(false)
    },
  )

  it('bounds page failures on a visible grid after a card reload and accepts a manual page', async () => {
    const { list, rows, grid } = await search()
    rows.splice(1, 1)
    fetchApiMock.mockImplementation(
      async () => new Response(null, { status: 500 }),
    )
    const removed = list.invalidate(['B'])
    await Promise.all([removed, list.invalidate()])
    await vi.advanceTimersByTimeAsync(60000)

    expect(grid.loadMore).toHaveBeenCalledOnce()
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    expect(toValue(list.isComplete)).toBe(false)
    expect(toValue(list.hasMore)).toBe(false)
    assetServer(rows)
    await expect(list.loadMore()).resolves.toBe(true)
    expect(grid.cells()).toEqual(['A', 'Z'])
    expect(toValue(list.isComplete)).toBe(true)
  })

  it('aborts an unfinished retry body on disposal while a deletion is waiting', async () => {
    const { list, scope } = await search()
    fetchApiMock
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockImplementationOnce(async (_, options) =>
        responseWithUnfinishedBody(options?.signal),
      )
    await list.loadNew()
    await vi.advanceTimersByTimeAsync(2000)
    const signal = fetchApiMock.mock.calls[1][1]?.signal
    const settled = vi.fn()
    void list.invalidate(['B']).then(settled)
    await vi.advanceTimersByTimeAsync(0)
    scope.stop()
    expect(signal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(60000)

    expect(settled).toHaveBeenCalledOnce()
    expect(toValue(list.isLoading)).toBe(false)
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    expect(listedIds(list)).toEqual(['Z'])
  })
})

describe('useAssetsQuery interrupted updates', () => {
  it('clears the previous project synchronously during Retry-After even with refreshAll waiting', async () => {
    vi.setTimerTickMode('manual')
    const rows = [asset('old')]
    assetServer(rows)
    const { list } = await openList({ sort: 'name' })
    fetchApiMock.mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { 'Retry-After': '60' } }),
    )
    await list.loadNew()
    const refreshing = refreshAll()
    await vi.advanceTimersByTimeAsync(0)
    rows[0] = asset('current')
    const resetting = list.invalidate()
    const immediate = listedIds(list)

    await vi.advanceTimersByTimeAsync(59999)
    const callsBeforeDeadline = fetchApiMock.mock.calls.length
    await vi.advanceTimersByTimeAsync(1)
    await Promise.all([refreshing, resetting])

    expect(immediate).toEqual([])
    expect(callsBeforeDeadline).toBe(2)
    expect(listedIds(list)).toEqual(['current'])
    expect(fetchApiMock).toHaveBeenCalledTimes(3)
  })

  it('aborts an unfinished reset and settles queued work on disposal', async () => {
    fetchApiMock.mockResolvedValueOnce(response(['first']))
    const { list, scope } = await openList({ sort: 'name' })
    fetchApiMock.mockImplementationOnce(async (_, options) =>
      responseWithUnfinishedBody(options?.signal),
    )
    const settled = vi.fn()
    const reset = list.invalidate()
    await vi.advanceTimersByTimeAsync(0)
    void Promise.all([reset, list.loadNew(), refreshAll()]).then(settled)
    const signal = fetchApiMock.mock.calls.at(-1)?.[1]?.signal

    scope.stop()
    await vi.advanceTimersByTimeAsync(60000)

    expect(signal?.aborted).toBe(true)
    expect(settled).toHaveBeenCalledOnce()
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    expect(console.error).not.toHaveBeenCalled()
  })

  it('keeps a second project switch from publishing the first response', async () => {
    fetchApiMock.mockResolvedValueOnce(response(['old']))
    const { list } = await openList({ sort: 'name' })
    let finish!: (value: Response) => void
    fetchApiMock
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
      .mockResolvedValueOnce(response(['current']))
    const changes: string[][] = []
    const stop = watch(
      () => listedIds(list),
      (ids) => changes.push(ids),
      { flush: 'sync' },
    )
    onTestFinished(stop)
    const first = list.invalidate()
    await vi.advanceTimersByTimeAsync(0)
    const second = list.invalidate()
    finish(response(['obsolete']))
    await Promise.all([first, second])

    expect(changes.flat()).toEqual(['current'])
    expect(listedIds(list)).toEqual(['current'])
  })

  it('releases work waiting for the project reset on disposal', async () => {
    fetchApiMock.mockResolvedValueOnce(response(['old']))
    const { list, scope } = await openList({ sort: 'name' })
    fetchApiMock.mockResolvedValueOnce(
      new Response(null, {
        status: 429,
        headers: { 'Retry-After': '60' },
      }),
    )
    await list.loadNew()
    const settled = vi.fn()
    void Promise.all([list.invalidate(), list.loadNew(), refreshAll()]).then(
      settled,
    )
    await vi.advanceTimersByTimeAsync(1)
    expect(settled).not.toHaveBeenCalled()

    scope.stop()
    await vi.advanceTimersByTimeAsync(0)

    expect(settled).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(60000)
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    expect(listedIds(list)).toEqual([])
  })

  function useTransport() {
    const client = new ComfyApi({
      isCloud: false,
      featureFlagOverride: () => undefined,
      onFreeMemory: () => {},
    })
    client.setAuthProvider({
      ...anonymousApiAuthProvider,
      fetch: fetchWithUnifiedRemint,
    })
    fetchApiMock.mockImplementation(client.fetchApi.bind(client))
  }

  it('preserves transport retries for an ordinary next page', async () => {
    useTransport()
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        response(['one'], { hasMore: true, nextCursor: 'next' }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(response(['two']))
    const { list } = await openList({})
    const loading = list.loadMore()
    await vi.advanceTimersByTimeAsync(10000)

    await expect(loading).resolves.toBe(true)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(listedIds(list)).toEqual(['one', 'two'])
  })

  it.for([
    ...checkFailures.map(({ reason, fail }) => ({
      reason,
      first: fail,
      second: fail,
    })),
    {
      reason: '500 then 503',
      first: () => new Response(null, { status: 500 }),
      second: () => new Response(null, { status: 503 }),
    },
    {
      reason: '503 then broken body',
      first: () => new Response(null, { status: 503 }),
      second: responseWithBrokenBody,
    },
  ])(
    'case-044 shares two page attempts between the grid and transport for $reason',
    async ({ first, second }) => {
      vi.setTimerTickMode('manual')
      useTransport()
      const network = vi.mocked(fetch)
      network.mockResolvedValueOnce(
        response(['C', 'B'], { hasMore: true, nextCursor: 'after-B' }),
      )
      const { list } = await openList({ limit: 2 })
      network.mockClear()
      network
        .mockResolvedValueOnce(first())
        .mockImplementation(async () => second())
      const grid = await openGrid(list, true)
      await vi.advanceTimersByTimeAsync(60000)

      expect(network).toHaveBeenCalledTimes(2)
      expect(grid.cells()).toEqual(['C', 'B'])
      expect(toValue(list.hasMore)).toBe(false)
      network
        .mockResolvedValueOnce(response(['D', 'C', 'B', 'A']))
        .mockResolvedValueOnce(response(['A']))
      await list.loadNew()
      await vi.advanceTimersByTimeAsync(500)

      expect(network).toHaveBeenCalledTimes(4)
      expect(grid.cells()).toEqual(['D', 'C', 'B', 'A'])
      expect(toValue(list.isComplete)).toBe(true)
    },
  )

  it('cancels the page retry delay on the last unsubscribe', async () => {
    vi.setTimerTickMode('manual')
    useTransport()
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        response(['C', 'B'], { hasMore: true, nextCursor: 'after-B' }),
      )
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { 'Retry-After': '4' } }),
      )
    const { list, scope } = await openList({ limit: 2 })
    const loading = list.loadMore()
    await vi.advanceTimersByTimeAsync(100)
    scope.stop()
    await vi.advanceTimersByTimeAsync(60000)

    await expect(loading).resolves.toBe(false)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('does not multiply scheduled retries through the real transport', async () => {
    useTransport()
    vi.mocked(fetch)
      .mockResolvedValueOnce(response(['old']))
      .mockImplementation(async () => new Response(null, { status: 503 }))
    const { list } = await openList({ sort: 'name' })
    const checking = list.loadNew()
    await vi.advanceTimersByTimeAsync(30000)
    await checking

    expect(fetch).toHaveBeenCalledTimes(3)
    expect(listedIds(list)).toEqual(['old'])
  })

  it.for(checkFailures)(
    'retries once through the transport after $reason even if the last match is deleted',
    async ({ fail }) => {
      vi.setTimerTickMode('manual')
      useTransport()
      vi.mocked(fetch)
        .mockResolvedValueOnce(response(['Z']))
        .mockResolvedValueOnce(fail())
        .mockResolvedValueOnce(response(['A']))
      const { list } = await openList({ sort: 'name', name_contains: '.png' })
      const grid = await openGrid(list, true)

      await list.loadNew()
      await vi.advanceTimersByTimeAsync(1600)
      await list.invalidate(['Z'])
      expect(listedIds(list)).toEqual([])
      expect(fetch).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(400)

      expect(listedIds(list)).toEqual(['A'])
      expect(grid.cells()).toEqual(['A'])
      expect(grid.loadMore).not.toHaveBeenCalled()
      expect(toValue(list.isComplete)).toBe(true)
      await vi.advanceTimersByTimeAsync(10000)
      expect(fetch).toHaveBeenCalledTimes(3)
    },
  )
})

describe('useAssetsQuery server-sorted lists', () => {
  async function createSortedList(
    sort: 'created_at' | 'name',
    initialIds: string[],
    {
      order = 'asc',
      name_contains,
      ...options
    }: {
      order?: 'asc' | 'desc'
      name_contains?: string
      hasMore?: boolean
      nextCursor?: string
    } = {},
  ) {
    fetchApiMock.mockResolvedValueOnce(response(initialIds, options))
    const scope = effectScope()
    const list = scope.run(() =>
      useAssetsQuery({ sort, order, name_contains }),
    )!
    onTestFinished(() => scope.stop())
    await vi.waitFor(() => expect(toValue(list.isLoading)).toBe(false))
    fetchApiMock.mockClear()
    return list
  }

  it('checks a name search once more for creations during invalidation', async () => {
    const list = await createSortedList('name', ['Z'], {
      name_contains: '.png',
    })
    let finishPage!: (response: Response) => void
    fetchApiMock
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishPage = resolve
        }),
      )
      .mockResolvedValueOnce(response(['A', 'Z']))

    const invalidating = list.invalidate()
    await vi.waitFor(() => expect(fetchApiMock).toHaveBeenCalledOnce())
    const events = [list.loadNew(), list.loadNew()]
    finishPage(response(['Z']))
    await Promise.all([invalidating, ...events])

    expect(listedIds(list)).toEqual(['A', 'Z'])
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    expect(fetchApiMock.mock.calls[1][0]).toContain('name_contains=.png')
  })

  it('finds an older matching file after a known file in a newest-first search', async () => {
    const list = await createSortedList('created_at', ['Z'], {
      order: 'desc',
      name_contains: '.png',
    })
    fetchApiMock.mockResolvedValueOnce(
      Response.json({
        assets: [
          asset('Z'),
          { ...asset('A'), created_at: '2025-01-01T00:00:00Z' },
        ],
        has_more: false,
        total: 2,
      } satisfies AssetResponse),
    )

    await list.loadNew()

    expect(listedIds(list)).toEqual(['Z', 'A'])
    expect(toValue(list.isComplete)).toBe(true)
    expect(fetchApiMock).toHaveBeenCalledOnce()
    expect(fetchApiMock.mock.calls[0][0]).toContain('name_contains=.png')
  })

  it.for([
    { sort: 'name', order: 'asc', date: '2025-01-01', expected: ['A', 'Z'] },
    { sort: 'name', order: 'desc', date: '2026-08-26', expected: ['Z', 'A'] },
    {
      sort: 'created_at',
      order: 'asc',
      date: '2025-01-01',
      expected: ['A', 'Z'],
    },
  ] as const)(
    'lists A immediately after Z stays newest in $sort $order with A dated $date',
    async ({ sort, order, date, expected }) => {
      const list = await createSortedList(sort, [], { order })
      const rows = [asset('Z')]
      assetServer(rows)
      await list.loadNew()
      expect(listedIds(list)).toEqual(['Z'])

      rows.unshift({ ...asset('A'), created_at: `${date}T00:00:00Z` })
      await list.loadNew()

      expect(listedIds(list)).toEqual(expected)
      expect(toValue(list.isComplete)).toBe(true)
      expect(fetchApiMock).toHaveBeenCalledTimes(2)
    },
  )

  it('checks again once for events arriving during a sorted refresh', async () => {
    const list = await createSortedList('name', ['K', 'Z'])
    let finishRefresh!: (response: Response) => void
    fetchApiMock
      .mockResolvedValueOnce(
        response(['K', 'M'], { hasMore: true, nextCursor: 'after-M' }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRefresh = resolve
          }),
      )
      .mockResolvedValueOnce(
        response(['A', 'K'], { hasMore: true, nextCursor: 'after-K' }),
      )
      .mockResolvedValueOnce(response(['M', 'Z']))

    const first = list.loadNew()
    await vi.waitFor(() => expect(fetchApiMock).toHaveBeenCalledTimes(2))
    const joined = Promise.all([list.loadNew(), list.loadNew()])
    finishRefresh(response(['Z']))
    await joined
    expect(listedIds(list)).toEqual(['A', 'K', 'M', 'Z'])
    await first
    expect(fetchApiMock).toHaveBeenCalledTimes(4)
  })

  it('retries a failed sorted walk without another event and keeps its rows until success', async () => {
    const list = await createSortedList('name', ['M', 'Z'])
    fetchApiMock
      .mockResolvedValueOnce(
        response(['A', 'M'], { hasMore: true, nextCursor: 'after-M' }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(
        response(['A', 'M'], { hasMore: true, nextCursor: 'after-M' }),
      )
      .mockResolvedValueOnce(response(['Z']))

    await list.loadNew()
    await vi.advanceTimersByTimeAsync(1000)
    expect(listedIds(list)).toEqual(['M', 'Z'])
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1500)
    expect(listedIds(list)).toEqual(['A', 'M', 'Z'])
    expect(fetchApiMock).toHaveBeenCalledTimes(4)
  })

  it('respects Retry-After and stops after one automatic retry', async () => {
    const list = await createSortedList('name', ['Z'])
    fetchApiMock.mockImplementation(
      async () =>
        new Response(null, { status: 429, headers: { 'Retry-After': '4' } }),
    )

    await list.loadNew()
    await vi.advanceTimersByTimeAsync(3000)
    expect(fetchApiMock).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(15000)
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    expect(
      fetchApiMock.mock.calls.map(([, options]) => options?.skipStatusRetry),
    ).toEqual([true, true])
    expect(listedIds(list)).toEqual(['Z'])
  })

  it('retains the pending retry across repeated deletions immediately after a failed check', async () => {
    const list = await createSortedList('name', ['kept', 'removed'])
    fetchApiMock
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(response(['added', 'kept']))

    await list.loadNew()
    const invalidated = list.invalidate(['removed'])
    expect(listedIds(list)).toEqual(['kept'])
    await Promise.all([invalidated, list.invalidate(['outside'])])
    await vi.advanceTimersByTimeAsync(2500)

    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    expect(listedIds(list)).toEqual(['added', 'kept'])
  })

  it.for(checkFailures)(
    'retains a pending search retry after $reason when Z is deleted during backoff',
    async ({ fail }) => {
      vi.setTimerTickMode('manual')
      const list = await createSortedList('name', ['M', 'Z'], {
        name_contains: '.png',
      })
      const rows = ['A', 'M', 'Z'].map(asset)
      assetServer(rows)
      fetchApiMock.mockResolvedValueOnce(fail())

      await list.loadNew()
      await vi.advanceTimersByTimeAsync(1600)
      rows.pop()
      await list.invalidate(['Z'])
      expect(listedIds(list)).toEqual(['M'])
      await vi.advanceTimersByTimeAsync(399)
      expect(fetchApiMock).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(1)

      expect(listedIds(list)).toEqual(['A', 'M'])
      await vi.advanceTimersByTimeAsync(10000)
      expect(fetchApiMock).toHaveBeenCalledTimes(2)
      expect(
        fetchApiMock.mock.calls.map(([, options]) => options?.skipStatusRetry),
      ).toEqual([true, true])
    },
  )

  it.for(checkFailures)(
    'does not schedule another retry when overlapping checks fail again after $reason',
    async ({ fail }) => {
      vi.setTimerTickMode('manual')
      const list = await createSortedList('name', ['M', 'Z'])
      fetchApiMock.mockImplementation(async () => fail())
      await list.loadNew()
      await vi.advanceTimersByTimeAsync(1500)
      const waiting = [list.loadNew(), list.loadNew()]
      await vi.advanceTimersByTimeAsync(100)
      const removed = list.invalidate(['Z'])

      await vi.advanceTimersByTimeAsync(15000)
      await Promise.all([...waiting, removed])

      expect(fetchApiMock).toHaveBeenCalledTimes(2)
      expect(listedIds(list)).toEqual(['M'])
    },
  )

  it.for([
    { event: 'creation', update: (list: List) => list.loadNew() },
    { event: 'refresh', update: refreshAll },
  ])(
    'shares a retry with a $event queued before failure and a deletion during retry',
    async ({ update }) => {
      vi.setTimerTickMode('manual')
      const list = await createSortedList('name', ['M', 'Z'])
      const finishFirst = holdResponse()
      const finishRetry = holdResponse()
      fetchApiMock.mockImplementation(
        async () => new Response(null, { status: 503 }),
      )

      const first = list.loadNew()
      await vi.advanceTimersByTimeAsync(0)
      const queued = [update(list), list.loadNew()]
      await vi.advanceTimersByTimeAsync(0)
      finishFirst(new Response(null, { status: 503 }))
      await first
      await vi.advanceTimersByTimeAsync(2000)
      const removed = list.invalidate(['Z'])
      finishRetry(new Response(null, { status: 503 }))
      await vi.advanceTimersByTimeAsync(10000)
      await Promise.all([...queued, removed])

      expect(fetchApiMock).toHaveBeenCalledTimes(2)
      expect(listedIds(list)).toEqual(['M'])
    },
  )

  it.for(checkFailures)(
    'cancels the pending retry after $reason when the project changes',
    async ({ fail }) => {
      const list = await createSortedList('name', ['old'])
      fetchApiMock
        .mockResolvedValueOnce(fail())
        .mockResolvedValueOnce(response(['current']))
      await list.loadNew()
      await vi.advanceTimersByTimeAsync(1600)
      const reset = list.invalidate()
      expect(listedIds(list)).toEqual([])

      await vi.advanceTimersByTimeAsync(10000)
      await reset

      expect(fetchApiMock).toHaveBeenCalledTimes(2)
      expect(listedIds(list)).toEqual(['current'])
    },
  )

  it.for(checkFailures)(
    'cancels the pending retry after $reason when the final consumer leaves',
    async ({ fail }) => {
      assetServer([asset('Z')])
      const { list, scope } = await openList({
        sort: 'name',
        name_contains: '.png',
      })
      fetchApiMock.mockResolvedValueOnce(fail())
      await list.loadNew()
      await vi.advanceTimersByTimeAsync(1600)
      await list.invalidate(['Z'])
      scope.stop()

      await vi.advanceTimersByTimeAsync(10000)

      expect(fetchApiMock).toHaveBeenCalledTimes(2)
    },
  )

  it('keeps the creation when a partial deletion occurs during the automatic retry', async () => {
    const list = await createSortedList('name', ['M', 'Z'])
    fetchApiMock.mockResolvedValueOnce(new Response(null, { status: 503 }))
    const finish = holdResponse()
    await list.loadNew()
    await vi.advanceTimersByTimeAsync(2000)
    const invalidated = list.invalidate(['Z'])
    finish(response(['A', 'M', 'Z']))
    await invalidated
    await vi.advanceTimersByTimeAsync(10000)

    expect(listedIds(list)).toEqual(['A', 'M'])
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
  })

  it('does not retry malformed JSON from a successful sorted request', async () => {
    const list = await createSortedList('name', ['M'])
    fetchApiMock.mockResolvedValueOnce(new Response('{'))

    await list.loadNew()
    await vi.advanceTimersByTimeAsync(10000)

    expect(listedIds(list)).toEqual(['M'])
    expect(fetchApiMock).toHaveBeenCalledOnce()
  })

  it('keeps a shared retry alive until the last consumer leaves', async () => {
    const first = effectScope()
    const second = effectScope()
    onTestFinished(() => first.stop())
    onTestFinished(() => second.stop())
    fetchApiMock
      .mockResolvedValueOnce(response(['Z']))
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(response(['A', 'Z']))
    const query = () => useAssetsQuery({ sort: 'name', order: 'asc' })
    first.run(query)
    const list = second.run(query)!
    await vi.waitFor(() => expect(toValue(list.isLoading)).toBe(false))
    await list.loadNew()
    first.stop()
    await vi.advanceTimersByTimeAsync(2500)

    expect(listedIds(list)).toEqual(['A', 'Z'])
    expect(fetchApiMock).toHaveBeenCalledTimes(3)
  })

  it('retains the page without retrying a transport abort during a sorted walk', async () => {
    const list = await createSortedList('name', ['M', 'Z'], {
      hasMore: true,
      nextCursor: 'after-Z',
    })
    fetchApiMock
      .mockResolvedValueOnce(
        response(['M'], { hasMore: true, nextCursor: 'after-M' }),
      )
      .mockRejectedValueOnce(new DOMException('aborted', 'AbortError'))
      .mockResolvedValueOnce(response(['ZZ']))

    await list.loadNew()
    await vi.advanceTimersByTimeAsync(2500)
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    expect(console.error).not.toHaveBeenCalled()
    await expect(list.loadMore()).resolves.toBe(true)
    expect(fetchApiMock.mock.calls[2][0]).toContain('after=after-Z')
    expect(listedIds(list)).toEqual(['M', 'Z', 'ZZ'])
  })

  it('keeps the oldest first page when a new output sorts on a later page', async () => {
    const list = await createSortedList('created_at', ['oldest'], {
      hasMore: true,
      nextCursor: 'page-2',
    })
    fetchApiMock.mockResolvedValueOnce(
      response(['oldest'], { hasMore: true, nextCursor: 'page-2' }),
    )

    await list.loadNew()

    expect(fetchApiMock).toHaveBeenCalledOnce()
    expect(
      new URL(
        fetchApiMock.mock.calls[0][0],
        'http://localhost',
      ).searchParams.get('limit'),
    ).toBe('1')
    expect(listedIds(list)).toEqual(['oldest'])
    expect(toValue(list.hasMore)).toBe(true)
  })

  it('checks a fully loaded oldest first list and its new tail in one request', async () => {
    const loaded = Array.from({ length: 100 }, (_, i) => `asset-${i}`)
    const list = await createSortedList('created_at', loaded)
    const served = [...loaded, 'new']
    assetServer(served.map(dated))

    await list.loadNew()

    expect(listedIds(list)).toEqual(served)
    expect(fetchApiMock).toHaveBeenCalledOnce()
    expect(fetchApiMock.mock.calls[0][0]).not.toContain('offset=')
  })

  it('can still load more after the check for a new asset fails', async () => {
    const list = await createSortedList('name', ['a'], {
      hasMore: true,
      nextCursor: 'after-a',
    })
    fetchApiMock.mockResolvedValueOnce(
      badRequest('BAD_REQUEST', 'Invalid check'),
    )

    await list.loadNew()

    expect(toValue(list.hasMore)).toBe(true)
  })

  it('waits out a server error before checking for a new asset again', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const list = await createSortedList('name', ['a'])
    fetchApiMock.mockResolvedValueOnce(new Response(null, { status: 500 }))
    await list.loadNew()
    fetchApiMock.mockClear()
    fetchApiMock.mockImplementation(async () => response(['a']))

    const retried = list.loadNew()
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchApiMock).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1500)
    await retried
    expect(fetchApiMock).toHaveBeenCalledOnce()
  })

  it('stops waiting when the list is dropped during a backoff', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    fetchApiMock.mockResolvedValueOnce(response(['a']))
    const scope = effectScope()
    const list = scope.run(() =>
      useAssetsQuery({ sort: 'name', order: 'desc', name_contains: 'dropped' }),
    )!
    await vi.waitFor(() => expect(toValue(list.isLoading)).toBe(false))
    fetchApiMock.mockResolvedValueOnce(new Response(null, { status: 500 }))
    await list.loadNew()
    fetchApiMock.mockImplementation(async () => response(['a']))
    const settled = vi.fn()

    void list.loadNew().then(settled)
    scope.stop()
    await vi.advanceTimersByTimeAsync(2500)

    expect(settled).toHaveBeenCalled()
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
  })

  it.for(['name', 'created_at'] as const)(
    'inserts a tied asset in server order by %s and continues from the refreshed cursor',
    async (sort) => {
      const list = await createSortedList(sort, ['a', 'c'], {
        hasMore: true,
        nextCursor: 'old-page',
      })
      fetchApiMock
        .mockResolvedValueOnce(
          response(['a', 'b'], { hasMore: true, nextCursor: 'after-b' }),
        )
        .mockResolvedValueOnce(
          response(['c'], { hasMore: true, nextCursor: 'refreshed' }),
        )
        .mockResolvedValueOnce(response(['c', 'd']))

      await list.loadNew()

      expect(listedIds(list)).toEqual(['a', 'b', 'c'])
      await expect(list.loadMore()).resolves.toBe(true)
      expect(fetchApiMock.mock.calls[2][0]).toContain('after=refreshed')
      expect(listedIds(list)).toEqual(['a', 'b', 'c', 'd'])
    },
  )

  it('lists an older new file when the newest one is already listed by name', async () => {
    const list = await createSortedList('name', ['a', 'newest'])
    assetServer(['a', 'new', 'newest'].map(asset))

    await list.loadNew()

    expect(listedIds(list)).toEqual(['a', 'new', 'newest'])
  })

  it('checks only the loaded range when a new asset sorts beyond it and keeps the cursor', async () => {
    const list = await createSortedList('name', ['a', 'b'], {
      hasMore: true,
      nextCursor: 'after-b',
    })
    const server = assetServer(['a', 'b', 'c', 'z'].map(asset))

    await list.loadNew()
    await list.loadNew()

    expect(
      fetchApiMock.mock.calls.map(([url]) => {
        const { searchParams } = new URL(url, 'http://localhost')
        return [searchParams.get('limit'), searchParams.get('offset')]
      }),
    ).toEqual([
      ['2', null],
      ['2', null],
    ])
    expect(listedIds(list)).toEqual(['a', 'b'])
    await list.loadMore()
    expect(
      new URL(
        fetchApiMock.mock.calls.at(-1)![0],
        'http://localhost',
      ).searchParams.get('after'),
    ).toBe(server.issued.at(-1))
    expect(listedIds(list)).toEqual(['a', 'b', 'c', 'z'])
  })
})

describe('useAssetsQuery joined pagination', () => {
  const sorted = { sort: 'name', order: 'asc' } as const
  const variants = [true, false].flatMap((cursors) =>
    [sorted, {}].map((query) => ({ cursors, query })),
  )

  function holdPage(
    server: ReturnType<typeof assetServer>,
    timing = 'captured',
  ) {
    let release!: () => void
    const waiting = new Promise<void>((resolve) => {
      release = resolve
    })
    fetchApiMock.mockImplementationOnce(async (url, options) => {
      const captured = timing === 'captured' ? server.page(url) : undefined
      await waiting
      if (timing === 'abort') options?.signal?.throwIfAborted()
      return captured ?? server.page(url)
    })
    return release
  }

  it.for(
    variants.map((variant) => ({
      ...variant,
      expected:
        variant.query === sorted ? ['A', 'M', 'Z'] : ['A', 'M', 'Z', 'ZZ'],
      requests: variant.query === sorted ? 4 : 3,
    })),
  )(
    'retries a queued refresh once after partial invalidations, $query cursors=$cursors',
    async ({ query, cursors, expected, requests }) => {
      const rows = [dated('M', 3), dated('Z', 2), dated('ZZ', 1)]
      const server = assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      const release = holdPage(server)
      const paging = list.loadMore()
      await vi.advanceTimersByTimeAsync(0)
      rows.unshift(dated('A', 4))
      const refreshes = [refreshAll(), refreshAll()]
      await vi.advanceTimersByTimeAsync(0)
      expect(fetchApiMock).toHaveBeenCalledTimes(2)

      const removing = [list.invalidate(['X']), list.invalidate(['Y'])]
      release()
      await Promise.all([paging, ...refreshes, ...removing])

      expect(listedIds(list)).toEqual(expected)
      expect(fetchApiMock).toHaveBeenCalledTimes(requests)
      expect(await finishPages(list)).toEqual(['A', 'M', 'Z', 'ZZ'])
    },
  )

  it('retries a queued refresh after invalidation without bypassing Retry-After', async () => {
    vi.setTimerTickMode('manual')
    const rows = ['M', 'Z'].map(asset)
    assetServer(rows)
    const { list } = await openList(sorted)
    fetchApiMock.mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { 'Retry-After': '5' } }),
    )
    await refreshAll()
    rows.unshift(asset('A'))
    const refreshing = refreshAll()
    await vi.advanceTimersByTimeAsync(0)
    const removing = list.invalidate(['unrelated'])
    await vi.advanceTimersByTimeAsync(4999)
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    await Promise.all([refreshing, removing])

    expect(listedIds(list)).toEqual(['A', 'M', 'Z'])
    expect(fetchApiMock).toHaveBeenCalledTimes(3)
  })

  async function queueInterruptedRefresh() {
    const rows = ['M', 'Z', 'ZZ'].map(asset)
    const server = assetServer(rows)
    const { list, scope } = await openList({ ...sorted, limit: 2 })
    const release = holdPage(server)
    const paging = list.loadMore()
    const refreshing = refreshAll()
    await vi.advanceTimersByTimeAsync(0)
    const removing = list.invalidate(['X'])
    const pending = Promise.all([paging, refreshing, removing])
    return { list, rows, scope, release, pending }
  }

  it('cancels a queued refresh on project reset after a partial invalidation', async () => {
    const { list, rows, release, pending } = await queueInterruptedRefresh()
    rows.splice(0, rows.length, asset('current'))
    const reset = list.invalidate()
    release()
    await Promise.all([pending, reset])

    expect(fetchApiMock).toHaveBeenCalledTimes(3)
    expect(listedIds(list)).toEqual(['current'])
  })

  it('cancels a queued refresh on disposal after a partial invalidation', async () => {
    const { list, scope, release, pending } = await queueInterruptedRefresh()
    scope.stop()
    release()
    await pending

    expect(fetchApiMock).toHaveBeenCalledTimes(2)
    expect(listedIds(list)).toEqual(['M', 'Z'])
  })

  it('does not repeat a shared refresh that started before a partial invalidation', async () => {
    const rows = ['M', 'Z'].map(asset)
    const server = assetServer(rows)
    const { list } = await openList(sorted)
    rows.unshift(asset('A'))
    const release = holdPage(server)
    const refreshes = [refreshAll(), refreshAll()]
    await vi.advanceTimersByTimeAsync(0)
    const removing = list.invalidate(['Z'])
    release()
    await Promise.all([...refreshes, removing])

    expect(listedIds(list)).toEqual(['A', 'M'])
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
  })

  it.for(
    variants.flatMap((variant) =>
      ['captured', 'current', 'abort'].flatMap((timing) =>
        [
          { remove: 'Z', expected: ['M', 'N'] },
          { remove: 'M', expected: ['N', 'Z'] },
        ].map((edit) => ({ ...variant, ...edit, timing })),
      ),
    ),
  )(
    'case-030 keeps the new first page after removing $remove during reset, $query cursors=$cursors response=$timing',
    async ({ query, cursors, timing, remove, expected }) => {
      const rows = [dated('A', 8), dated('B', 6)]
      const server = assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      expect(listedIds(list)).toEqual(['A', 'B'])
      rows.splice(0, 2, dated('M', 8), dated('N', 6), dated('Z', 4))
      const release = holdPage(server, timing)
      const reset = list.invalidate()
      await vi.advanceTimersByTimeAsync(0)
      expect(fetchApiMock).toHaveBeenCalledTimes(2)
      rows.splice(
        rows.findIndex(({ id }) => id === remove),
        1,
      )
      const removing = list.invalidate([remove])
      release()
      await Promise.all([reset, removing])

      expect(listedIds(list)).toEqual(expected)
      expect(toValue(list.hasMore)).toBe(false)
      expect(toValue(list.isComplete)).toBe(true)
      await expect(list.loadMore()).resolves.toBe(false)
      expect(fetchApiMock.mock.calls.length).toBeLessThanOrEqual(3)
      expect(console.error).not.toHaveBeenCalled()
    },
  )

  it.for(variants)(
    'case-030 publishes only the reset and fresh rows when the obsolete first response arrives last, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('B', 6)]
      const server = assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      const changes: [string[], boolean, boolean | undefined][] = []
      const stop = watch(
        () => toValue(list.items),
        () => {
          changes.push([
            listedIds(list),
            toValue(list.hasMore),
            toValue(list.isComplete),
          ])
        },
        { flush: 'sync' },
      )
      onTestFinished(stop)
      rows.splice(0, 2, dated('M', 8), dated('N', 6), dated('Z', 4))
      const release = holdPage(server)
      const reset = list.invalidate()
      await vi.advanceTimersByTimeAsync(0)
      rows.pop()
      const removing = list.invalidate(['Z'])
      await vi.advanceTimersByTimeAsync(0)
      const beforeRelease = listedIds(list)

      release()
      await Promise.all([reset, removing])

      expect(beforeRelease).toEqual(['M', 'N'])
      expect(changes).toEqual([
        [[], false, false],
        [['M', 'N'], false, true],
      ])
      expect(listedIds(list)).toEqual(['M', 'N'])
    },
  )

  it.for(variants)(
    'keeps the initial page through simultaneous deletions before the first response, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6), dated('E', 4), dated('G', 2)]
      const server = assetServer(rows, { cursors })
      const release = holdPage(server)
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      const list = scope.run(() => useAssetsQuery({ ...query, limit: 2 }))!
      rows.splice(1, 2)
      const removing = [list.invalidate(['C']), list.invalidate(['E'])]
      release()
      await Promise.all(removing)

      expect(listedIds(list)).toEqual(['A', 'G'])
      expect(toValue(list.isComplete)).toBe(true)
      expect(fetchApiMock.mock.calls.length).toBeLessThanOrEqual(2)
    },
  )

  function switchOnChange(
    list: List,
    rows: AssetItem[],
    read: () => unknown = () => toValue(list.isComplete),
  ) {
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    let reset: Promise<void> | undefined
    let observed: string[] | undefined
    const changes: string[][] = []
    const stop = watch(
      read,
      () => {
        stop()
        observed = listedIds(list)
        scope.run(() =>
          watch(
            () => toValue(list.items),
            (items) => changes.push(items.map(({ id }) => id)),
            { flush: 'sync' },
          ),
        )
        rows.splice(0, rows.length, dated('M', 8), dated('N', 6))
        reset = list.invalidate()
      },
      { flush: 'sync' },
    )
    onTestFinished(stop)
    return async (expected: string[]) => {
      await reset
      expect(listedIds(list)).toEqual(['M', 'N'])
      expect(observed).toEqual(expected)
      expect(changes).toEqual([[], ['M', 'N']])
      expect(toValue(list.hasMore)).toBe(false)
      expect(toValue(list.isComplete)).toBe(true)
      await expect(list.loadMore()).resolves.toBe(false)
    }
  }

  it.for(variants)(
    'case-031 switches projects from a synchronous isComplete watcher on loadMore, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6), dated('E', 4)]
      assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      const verify = switchOnChange(list, rows)

      await list.loadMore()

      await verify(['A', 'C', 'E'])
    },
  )

  it.for(variants)(
    'case-031 switches again when a new project publishes its first page, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6), dated('E', 4)]
      assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      const verify = switchOnChange(list, rows)
      rows.splice(0, rows.length, dated('B', 8), dated('D', 6))

      await list.invalidate()

      await verify(['B', 'D'])
    },
  )

  it.for(variants)(
    'case-031 switches projects while publishing a rechecked page, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6)]
      assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      rows.splice(1, 1, dated('B', 7))
      await list.invalidate(['C'])
      const verify = switchOnChange(list, rows)

      await list.loadMore()

      await verify(['A', 'B'])
    },
  )

  it.for(variants)(
    'publishes a refreshed range before a synchronous project change, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6), dated('E', 4)]
      assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      const verify = switchOnChange(list, rows, () => toValue(list.hasMore))
      rows.splice(1, 2, dated('B', 7))

      await refreshAll()

      await verify(['A', 'B'])
    },
  )

  it.for(variants)(
    'publishes a deletion before an isComplete watcher changes projects, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6)]
      assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      const verify = switchOnChange(list, rows)
      rows.pop()

      await list.invalidate(['C'])

      await verify(['A'])
    },
  )

  it.for(variants)(
    'keeps a synchronous deletion made as the last row is published, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6), dated('E', 4)]
      assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      let removing: Promise<void> | undefined
      const changes: string[][] = []
      const stop = watch(
        () => toValue(list.isComplete),
        () => {
          stop()
          rows.pop()
          removing = list.invalidate(['E'])
          changes.push(listedIds(list))
        },
        { flush: 'sync' },
      )
      onTestFinished(stop)
      await list.loadMore()
      await removing

      expect(changes).toEqual([['A', 'C']])
      expect(listedIds(list)).toEqual(['A', 'C'])
      expect(await finishPages(list)).toEqual(['A', 'C'])
    },
  )

  it('switches projects during the sorted loadNew publication', async () => {
    const rows = ['A', 'C', 'E'].map(asset)
    assetServer(rows)
    const { list } = await openList({ ...sorted, limit: 2 })
    const verify = switchOnChange(list, rows)
    rows.splice(1, 2, asset('B'))

    await list.loadNew()

    await verify(['A', 'B'])
  })

  it('switches projects when an ordinary loadNew prepends rows', async () => {
    const rows = [dated('C', 6), dated('E', 4)]
    assetServer(rows)
    const { list } = await openList({ limit: 2 })
    const verify = switchOnChange(list, rows, () => listedIds(list).length)
    rows.push(dated('A', 8))

    await list.loadNew()

    await verify(['A', 'C', 'E'])
  })

  it.for(
    [true, false].flatMap((cursors) =>
      ['captured', 'current', 'abort'].map((timing) => ({ cursors, timing })),
    ),
  )(
    'case-026 loads the shifted range while the previous page is pending, cursors=$cursors response=$timing',
    async ({ cursors, timing }) => {
      const rows = ['A', 'C', 'E', 'G'].map(asset)
      const server = assetServer(rows, { cursors, cap: 2 })
      const { list } = await openList({ ...sorted, offset: 1, limit: 2 })
      expect(listedIds(list)).toEqual(['C', 'E'])
      const release = holdPage(server, timing)
      const previous = list.loadMore()
      await vi.advanceTimersByTimeAsync(0)
      rows.shift()
      const invalidating = list.invalidate(['A'])
      rows.push(asset('D'))
      const current = list.loadMore()
      release()
      await Promise.all([previous, invalidating, current])

      expect(listedIds(list)).toEqual(['D', 'E', 'G'])
      await expect(current).resolves.toBe(true)
      expect(toValue(list.hasMore)).toBe(false)
      expect(toValue(list.isComplete)).toBe(true)
      await expect(list.loadMore()).resolves.toBe(false)
      expect(fetchApiMock).toHaveBeenCalledTimes(4)
    },
  )

  it.for(
    [true, false].flatMap((cursors) =>
      [
        { offset: 0, prefix: [] },
        { offset: 1, prefix: ['0'] },
      ].map((scenario) => ({ ...scenario, cursors })),
    ),
  )(
    'case-027 reopens a complete list after deleting C, offset=$offset cursors=$cursors',
    async ({ offset, prefix, cursors }) => {
      const rows = [...prefix, 'A', 'C', 'E'].map(asset)
      const server = assetServer(rows, { cursors, cap: 2 })
      const { list } = await openList({ ...sorted, offset, limit: 2 })
      expect(await finishPages(list)).toEqual(['A', 'C', 'E'])
      expect(toValue(list.hasMore)).toBe(false)
      rows.splice(offset + 1, 1)
      await list.invalidate(['C'])
      expect(listedIds(list)).toEqual(['A', 'E'])
      const state = [toValue(list.hasMore), toValue(list.isComplete)]
      rows.push(asset('B'))

      const advanced = await list.loadMore()

      expect(listedIds(list)).toEqual(['A', 'B', 'E'])
      expect(state).toEqual([true, false])
      expect(advanced).toBe(true)
      expect(toValue(list.hasMore)).toBe(false)
      expect(toValue(list.isComplete)).toBe(true)
      await expect(list.loadMore()).resolves.toBe(false)
      expect(server.pages).toHaveLength(4)
    },
  )

  it.for(variants)(
    'keeps the replacement page shared after older requests finish, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6), dated('E', 4), dated('G', 2)]
      const server = assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      const releaseOld = holdPage(server)
      const previous = list.loadMore()
      await vi.advanceTimersByTimeAsync(0)
      rows.splice(1, 1, dated('D', 5))
      const removing = list.invalidate(['C'])
      const intermediate = list.loadMore()
      const again = list.invalidate(['outside'])
      const releaseNew = holdPage(server)
      const replacement = list.loadMore()
      releaseOld()
      await Promise.all([previous, removing, intermediate, again])
      await vi.advanceTimersByTimeAsync(0)

      const joined = list.loadMore()
      releaseNew()

      expect(await Promise.all([replacement, joined])).toEqual([true, true])
      expect(listedIds(list)).toEqual(['A', 'D', 'E'])
      expect(fetchApiMock).toHaveBeenCalledTimes(3)
      expect(await finishPages(list)).toEqual(['A', 'D', 'E', 'G'])
    },
  )

  it.for(variants)(
    'loads the next project page when a previous project page is pending, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6), dated('E', 4)]
      const server = assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      const release = holdPage(server)
      const previous = list.loadMore()
      await vi.advanceTimersByTimeAsync(0)
      rows.splice(0, rows.length, dated('M', 8), dated('N', 6), dated('Z', 4))
      const reset = list.invalidate()
      expect(listedIds(list)).toEqual([])
      expect(toValue(list.hasMore)).toBe(false)
      expect(toValue(list.isComplete)).toBe(false)
      const current = list.loadMore()
      release()
      await Promise.all([reset, previous, current])

      expect(listedIds(list)).toEqual(['M', 'N', 'Z'])
      await expect(current).resolves.toBe(true)
      expect(toValue(list.isComplete)).toBe(true)
      expect(fetchApiMock).toHaveBeenCalledTimes(4)
    },
  )

  it.for(variants)(
    'rechecks a complete list once after repeated unseen deletions, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6), dated('E', 4)]
      const server = assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      expect(await finishPages(list)).toEqual(['A', 'C', 'E'])
      await Promise.all([list.invalidate(['X']), list.invalidate(['Y'])])
      rows.push(dated('B', 7))

      expect(await finishPages(list)).toEqual(['A', 'B', 'C', 'E'])
      await expect(list.loadMore()).resolves.toBe(false)
      expect(server.pages).toHaveLength(3)
    },
  )

  it.for(variants)(
    'does not block a replacement on a discarded late response, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6), dated('E', 4)]
      const server = assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      const release = holdPage(server)
      const previous = list.loadMore()
      await vi.advanceTimersByTimeAsync(0)
      rows.splice(1, 1, dated('D', 5))
      const removing = list.invalidate(['C'])
      const current = list.loadMore()
      await vi.advanceTimersByTimeAsync(0)
      const beforeRelease = listedIds(list)

      release()
      await Promise.all([previous, removing, current])

      expect(beforeRelease).toEqual(['A', 'D', 'E'])
      expect(listedIds(list)).toEqual(beforeRelease)
      expect(toValue(list.isComplete)).toBe(true)
      expect(fetchApiMock).toHaveBeenCalledTimes(3)
    },
  )

  it.for(variants)(
    'supersedes a page queued behind a scan without advancing twice, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6), dated('E', 4), dated('G', 2)]
      const server = assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      const release = holdPage(server)
      const scanning = refreshAll()
      await vi.advanceTimersByTimeAsync(0)
      const previous = list.loadMore()
      rows.splice(1, 1, dated('D', 5))
      const removing = list.invalidate(['C'])
      const current = list.loadMore()

      release()
      await Promise.all([scanning, removing, previous, current])

      await expect(previous).resolves.toBe(false)
      await expect(current).resolves.toBe(true)
      expect(listedIds(list)).toEqual(['A', 'D', 'E'])
      expect(fetchApiMock).toHaveBeenCalledTimes(3)
      expect(await finishPages(list)).toEqual(['A', 'D', 'E', 'G'])
    },
  )

  it.for(variants)(
    'honors Retry-After while rechecking a completed list, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6)]
      const server = assetServer(rows, { cursors })
      const { list } = await openList({ ...query, limit: 2 })
      rows.splice(1, 1, dated('B', 7))
      await list.invalidate(['C'])
      fetchApiMock.mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { 'Retry-After': '60' } }),
      )

      await expect(list.loadMore()).resolves.toBe(false)
      await list.invalidate(['outside'])
      await vi.advanceTimersByTimeAsync(59999)
      expect(toValue(list.hasMore)).toBe(false)
      expect(toValue(list.isComplete)).toBe(false)
      await expect(list.loadMore()).resolves.toBe(false)
      expect(fetchApiMock).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1)

      expect(await finishPages(list)).toEqual(server.ids(query))
      expect(fetchApiMock).toHaveBeenCalledTimes(3)
    },
  )

  it('stops a recheck that cannot progress without declaring the page complete', async () => {
    assetServer(['A', 'C'].map(asset))
    const { list } = await openList({ ...sorted, limit: 2 })
    await list.invalidate(['C'])
    fetchApiMock.mockResolvedValueOnce(response([], { hasMore: true }))

    await expect(list.loadMore()).resolves.toBe(false)

    expect(listedIds(list)).toEqual(['A'])
    expect(toValue(list.isComplete)).toBe(false)
    expect(toValue(list.hasMore)).toBe(false)
    await expect(list.loadMore()).resolves.toBe(false)
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
  })

  it.for(variants)(
    'settles both page requests on disposal during invalidation, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6), dated('E', 4)]
      assetServer(rows, { cursors })
      const { list, scope } = await openList({ ...query, limit: 2 })
      fetchApiMock.mockImplementationOnce(async (_, options) =>
        responseWithUnfinishedBody(options?.signal),
      )
      const previous = list.loadMore()
      await vi.advanceTimersByTimeAsync(0)
      const removing = list.invalidate(['C'])
      const current = list.loadMore()
      scope.stop()
      await removing

      expect(await Promise.all([previous, current])).toEqual([false, false])
      expect(toValue(list.isLoading)).toBe(false)
      expect(fetchApiMock).toHaveBeenCalledTimes(2)
    },
  )

  it.for([true, false])(
    'case-026 starts a fresh page after the previous result is published but still shared, cursors=%s',
    async (cursors) => {
      const rows = ['A', 'C', 'E', 'G'].map(asset)
      const server = assetServer(rows, { cursors })
      const { list, scope } = await openList({ ...sorted, offset: 1, limit: 2 })
      let replacement: Promise<boolean> | undefined
      scope.run(() =>
        watch(
          () => listedIds(list).length,
          () => {
            queueMicrotask(() => {
              rows.shift()
              void list.invalidate(['A'])
              rows.push(asset('D'))
              replacement = list.loadMore()
            })
          },
          { flush: 'sync', once: true },
        ),
      )

      await list.loadMore()
      await vi.advanceTimersByTimeAsync(0)

      await expect(replacement).resolves.toBe(true)
      expect(listedIds(list)).toEqual(['D', 'E', 'G'])
      expect(server.pages).toHaveLength(3)
    },
  )

  it('reports shared progress to a caller joining a completed page task', async () => {
    const list = await createList('joined-progress', ['newest'], {
      hasMore: true,
      nextCursor: 'page-2',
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
      { flush: 'sync' },
    )
    onTestFinished(stopWatching)

    const firstLoad = list.loadMore()

    await expect(firstLoad).resolves.toBe(true)
    await vi.waitFor(() => expect(joinedLoad).toBeDefined())
    await expect(joinedLoad).resolves.toBe(true)
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
  })

  it.for(variants)(
    'reports the same progress when a synchronous loading watcher joins, $query cursors=$cursors',
    async ({ query, cursors }) => {
      const rows = [dated('A', 8), dated('C', 6), dated('E', 4)]
      const server = assetServer(rows, { cursors })
      const { list, scope } = await openList({ ...query, limit: 2 })
      let joined: Promise<boolean> | undefined
      scope.run(() =>
        watch(
          () => toValue(list.isLoading),
          () => {
            joined = list.loadMore()
          },
          { flush: 'sync', once: true },
        ),
      )

      const first = list.loadMore()

      expect(await Promise.all([first, joined])).toEqual([true, true])
      expect(listedIds(list)).toEqual(['A', 'C', 'E'])
      expect(server.pages).toHaveLength(2)
    },
  )
})

describe('useAssetsQuery loadNew pagination', () => {
  async function startLargeRefresh(cursors: boolean, older: string[] = []) {
    const rows = ['known', ...older].map((id, i) => dated(id, -i))
    assetServer(rows, { cap: 1, cursors })
    const { list } = await openList({})
    const burst = Array.from({ length: 1001 }, (_, i) =>
      dated(`new-${i}`, 1001 - i),
    )
    rows.unshift(...burst)
    fetchApiMock.mockClear()

    await list.loadNew()

    expect(fetchApiMock.mock.calls.length).toBeLessThanOrEqual(1000)
    expect(toValue(list.isComplete)).toBe(false)
    expect(toValue(list.hasMore)).toBe(true)
    fetchApiMock.mockClear()
    return { list, rows, burst }
  }

  it.for([
    { cursors: false, older: ['old'] },
    { cursors: true, older: [] },
  ])(
    'resumes a burst beyond the page limit without losing the middle, cursors=$cursors',
    async ({ cursors, older }) => {
      const { list, rows, burst } = await startLargeRefresh(cursors, older)

      await list.loadNew()

      expect(listedIds(list)).toEqual([...burst.map(({ id }) => id), 'known'])
      expect(fetchApiMock.mock.calls.length).toBeLessThan(1000)
      expect(toValue(list.isComplete)).toBe(older.length === 0)
      expect(toValue(list.hasMore)).toBe(older.length > 0)
      expect(await finishPages(list)).toEqual(rows.map(({ id }) => id))
    },
  )

  it('keeps the middle when another arrival shifts the saved offset between refreshes', async () => {
    const { list, rows } = await startLargeRefresh(false)
    rows.unshift(dated('latest', 1002))

    await list.loadNew()
    await list.loadNew()

    expect(await finishPages(list)).toEqual(rows.map(({ id }) => id))
    expect(toValue(list.hasMore)).toBe(false)
  })

  it('case-004 stays incomplete when an insertion repeats the last offset page of a large refresh', async () => {
    const rows = [dated('A', 0)]
    const server = assetServer(rows, { cap: 1, cursors: false })
    const { list } = await openList({})
    const burst = Array.from({ length: 1001 }, (_, i) =>
      dated(`new-${i}`, 1001 - i),
    )
    rows.unshift(...burst)
    fetchApiMock.mockClear()
    afterServerPage(server, 999, () => rows.unshift(dated('latest', 1002)))

    await list.loadNew()

    expect(fetchApiMock).toHaveBeenCalledTimes(1000)
    expect.soft(toValue(list.isComplete)).toBe(false)
    await list.loadNew()
    await list.loadNew()

    expect(await finishPages(list)).toEqual([
      'latest',
      ...burst.map(({ id }) => id),
      'A',
    ])
    expect(toValue(list.hasMore)).toBe(false)
  })

  it('case-006 stops requesting an invalid continuation of a large refresh', async () => {
    const { list } = await startLargeRefresh(false, ['old'])
    fetchApiMock.mockImplementation(async () => Response.json({ assets: [] }))

    await expect(list.loadMore()).resolves.toBe(false)
    expect.soft(toValue(list.hasMore)).toBe(false)
    await expect(list.loadMore()).resolves.toBe(false)

    expect(fetchApiMock).toHaveBeenCalledOnce()
    expect(toValue(list.hasMore)).toBe(false)
    expect(toValue(list.isComplete)).toBe(false)
  })

  it('case-008 retains skipped rows when an insertion shifts the offset during a head check', async () => {
    const rows = [dated('A', 1)]
    const server = assetServer(rows, { cap: 1, cursors: false })
    const { list } = await openList({})
    rows.unshift(dated('C', 3), dated('B', 2))
    afterServerPage(server, 1, () => rows.unshift(dated('D', 4)))

    await list.loadNew()
    await list.loadNew()
    await list.loadNew()

    expect(await finishPages(list)).toEqual(['D', 'C', 'B', 'A'])
  })

  it('case-010 recovers the old tail on a head check after a malformed continuation', async () => {
    const { list, rows } = await startLargeRefresh(false, ['old'])
    fetchApiMock.mockResolvedValueOnce(Response.json({ assets: [] }))

    await expect(list.loadMore()).resolves.toBe(false)
    expect.soft(toValue(list.hasMore)).toBe(false)
    expect(toValue(list.isComplete)).toBe(false)
    await expect.soft(list.loadMore()).resolves.toBe(false)
    expect.soft(fetchApiMock).toHaveBeenCalledOnce()
    await list.loadNew()
    await list.loadMore()

    expect(listedIds(list)).toEqual(rows.map(({ id }) => id))
    expect(toValue(list.isComplete)).toBe(true)
    expect(toValue(list.hasMore)).toBe(false)
  })

  it.for([
    { scenario: 'case-015', known: 'A', added: ['D', 'C', 'B'], repeatAt: 2 },
    {
      scenario: 'case-016',
      known: 'known',
      added: Array.from({ length: 1001 }, (_, i) => `new-${i}`),
      repeatAt: 1000,
    },
  ])(
    '$scenario recovers the missing rows when page $repeatAt repeats a cursor with a new ID',
    async ({ known, added, repeatAt }) => {
      const rows = [dated(known, 0)]
      const server = assetServer(rows, { cap: 1 })
      const { list } = await openList({ limit: 1 })
      rows.unshift(...added.map((id, i) => dated(id, added.length - i)))
      fetchApiMock.mockClear()
      afterServerPage(server, repeatAt - 1, () => {
        fetchApiMock.mockResolvedValueOnce(
          response([added[repeatAt - 1]], {
            hasMore: true,
            nextCursor: server.issued.at(-1),
          }),
        )
      })

      await list.loadNew()

      expect(fetchApiMock.mock.calls.length).toBeGreaterThanOrEqual(repeatAt)
      expect(fetchApiMock.mock.calls.length).toBeLessThanOrEqual(1000)
      expect.soft(toValue(list.isComplete)).toBe(false)
      await list.loadNew()
      await list.loadNew()

      expect(await finishPages(list)).toEqual([...added, known])
      expect(toValue(list.hasMore)).toBe(false)
    },
  )

  it('case-018 recovers a row skipped by a page that repeats the previous cursor', async () => {
    const rows = [dated('A', 0)]
    const server = assetServer(rows, { cap: 1 })
    const { list } = await openList({ limit: 1 })
    const b = dated('B', 1)
    rows.unshift(dated('D', 3), dated('C', 2), b)
    afterServerPage(server, 1, () => {
      fetchApiMock.mockResolvedValueOnce(
        Response.json({
          assets: [b],
          has_more: true,
          total: 4,
          next_cursor: server.issued.at(-1),
        } satisfies AssetResponse),
      )
    })

    await list.loadNew()
    expect(toValue(list.isComplete)).toBe(false)
    await list.loadNew()
    await list.loadNew()

    expect(await finishPages(list)).toEqual(['D', 'C', 'B', 'A'])
    expect(toValue(list.hasMore)).toBe(false)
  })

  it('case-020 recovers a gap left by a deletion just before the refresh page limit', async () => {
    const rows = [dated('A', 0)]
    const server = assetServer(rows, { cap: 1, cursors: false })
    const { list } = await openList({ limit: 1 })
    const burst = Array.from({ length: 1001 }, (_, i) =>
      dated(`new-${i}`, 1001 - i),
    )
    rows.unshift(...burst)
    afterServerPage(server, 999, () => rows.splice(1, 1))

    await list.loadNew()
    expect(toValue(list.isComplete)).toBe(false)
    await list.loadNew()
    const gapRemains = !listedIds(list).includes('new-999')
    expect.soft(gapRemains && toValue(list.isComplete)).toBe(false)
    await list.loadNew()

    const listed = new Set(listedIds(list))
    expect(rows.filter(({ id }) => !listed.has(id))).toEqual([])
    expect(toValue(list.isComplete)).toBe(true)
    expect(toValue(list.hasMore)).toBe(false)
  })

  it('keeps ordinary offset pages aligned after new rows arrive without a cursor', async () => {
    const rows = [dated('old', 1), dated('known', 2), dated('top', 3)]
    assetServer(rows, { cap: 2, cursors: false })
    const { list } = await openList({ limit: 2 })
    rows.push(dated('new', 4), dated('newer', 5), dated('newest', 6))

    await list.loadNew()

    expect(listedIds(list)).toEqual(['newest', 'newer', 'new', 'top', 'known'])
    expect(await finishPages(list)).toEqual([
      'newest',
      'newer',
      'new',
      'top',
      'known',
      'old',
    ])
  })

  it('checks once more for a creation during the ordinary head request', async () => {
    const list = await createList('concurrent-head', ['a'])
    let finish!: (value: Response) => void
    fetchApiMock
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
      .mockResolvedValueOnce(response(['c', 'b', 'a']))
    const first = list.loadNew()
    await vi.advanceTimersByTimeAsync(0)
    const next = [list.loadNew(), list.loadNew()]
    finish(response(['b', 'a']))
    await Promise.all([first, ...next])

    expect(listedIds(list)).toEqual(['c', 'b', 'a'])
    expect(fetchApiMock).toHaveBeenCalledTimes(3)
  })

  it('prepends multiple pages in newest-to-oldest order', async () => {
    const list = await createList('order', ['known'])
    fetchApiMock
      .mockResolvedValueOnce(
        response(['newest', 'newer'], { hasMore: true, nextCursor: 'page-2' }),
      )
      .mockResolvedValueOnce(
        response(['new'], { hasMore: true, nextCursor: 'page-3' }),
      )
      .mockResolvedValueOnce(response(['newish'], { hasMore: false }))

    await list.loadNew()

    expect(toValue(list.items).map(({ id }) => id)).toEqual([
      'newest',
      'newer',
      'new',
      'newish',
      'known',
    ])
    expect(requestedAfterCursors()).toEqual([null, 'page-2', 'page-3'])
  })

  it('stops at a known id without inserting duplicates from overlapping pages', async () => {
    const list = await createList('known-id', ['known', 'old'])
    fetchApiMock
      .mockResolvedValueOnce(
        response(['new'], { hasMore: true, nextCursor: 'page-2' }),
      )
      .mockResolvedValueOnce(
        response(['new', 'known', 'older-unseen'], {
          hasMore: true,
          nextCursor: 'page-3',
        }),
      )
      .mockRejectedValue(new Error('unexpected page after known id'))

    await list.loadNew()

    expect(fetchApiMock).toHaveBeenCalledTimes(3)
    expect(toValue(list.items).map(({ id }) => id)).toEqual([
      'new',
      'known',
      'old',
    ])
    expect(requestedAfterCursors()).toEqual([null, 'page-2'])
  })

  it.for([
    { initial: ['old'], current: ['new'] },
    { initial: ['old', 'tail'], current: ['new', 'tail'] },
    { initial: ['old'], current: [] },
  ])(
    'refreshes a missing feed head when $initial becomes $current',
    async ({ initial, current }) => {
      const rows = initial.map((id, i) => dated(id, 1 - i))
      assetServer(rows)
      const { list } = await openList({})
      rows.splice(
        0,
        rows.length,
        ...current.map((id) => dated(id, id === 'new' ? 2 : 0)),
      )

      await list.loadNew()

      expect(listedIds(list)).toEqual(current)
      expect(toValue(list.isComplete)).toBe(true)
      expect(fetchApiMock.mock.calls.length).toBeLessThanOrEqual(3)
    },
  )

  it('keeps the previous feed when a replacement recheck stalls and retries on the next change', async () => {
    const list = await createList('replacement', ['old'])
    fetchApiMock
      .mockResolvedValueOnce(response(['new']))
      .mockResolvedValueOnce(response(['new'], { hasMore: true }))
      .mockResolvedValueOnce(response(['new'], { hasMore: true }))

    await list.loadNew()

    expect(listedIds(list)).toEqual(['old'])
    expect(fetchApiMock).toHaveBeenCalledTimes(4)
    fetchApiMock.mockImplementation(async () => response(['new']))
    await list.loadNew()
    expect(listedIds(list)).toEqual(['new'])
  })

  it.for([
    { stale: ['unrelated'], kept: ['D', 'C', 'known'] },
    { stale: ['C'], kept: ['D', 'known'] },
    { stale: ['known'], kept: ['D', 'C'] },
  ])(
    'keeps the stalled preview except for $stale and resumes paging',
    async ({ stale, kept }) => {
      const list = await createList('preview', ['known'])
      fetchApiMock
        .mockResolvedValueOnce(
          response(['D'], { hasMore: true, nextCursor: 'x' }),
        )
        .mockResolvedValueOnce(
          response(['C'], { hasMore: true, nextCursor: 'x' }),
        )
      await list.loadNew()
      expect(listedIds(list)).toEqual(['D', 'C', 'known'])
      expect(toValue(list.hasMore)).toBe(false)

      await list.invalidate(stale)

      expect(listedIds(list)).toEqual(kept)
      expect(toValue(list.isComplete)).toBe(false)
      expect(toValue(list.hasMore)).toBe(true)
      fetchApiMock.mockResolvedValueOnce(response([...kept, 'tail']))
      expect(await finishPages(list)).toEqual([...kept, 'tail'])
      expect(requestedAfterCursors()).toEqual([null, 'x', null])
    },
  )

  it('terminates when the cursor does not advance', async () => {
    const list = await createList('stuck-cursor', ['known'])
    fetchApiMock
      .mockResolvedValueOnce(
        response(['newest'], { hasMore: true, nextCursor: 'stuck' }),
      )
      .mockResolvedValueOnce(
        response(['newer'], { hasMore: true, nextCursor: 'stuck' }),
      )
      .mockRejectedValue(new Error('unexpected extra page'))

    await list.loadNew()

    expect(fetchApiMock).toHaveBeenCalledTimes(3)
    expect(toValue(list.items).map(({ id }) => id)).toEqual([
      'newest',
      'newer',
      'known',
    ])
    expect(requestedAfterCursors()).toEqual([null, 'stuck'])
  })

  it('terminates when cursors cycle', async () => {
    const list = await createList('cycling-cursor', ['known'])
    fetchApiMock
      .mockResolvedValueOnce(
        response(['newest'], { hasMore: true, nextCursor: 'A' }),
      )
      .mockResolvedValueOnce(
        response(['newer'], { hasMore: true, nextCursor: 'B' }),
      )
      .mockResolvedValueOnce(
        response(['new'], { hasMore: true, nextCursor: 'A' }),
      )
      .mockRejectedValue(new Error('unexpected page after cursor cycle'))

    await list.loadNew()

    expect(fetchApiMock).toHaveBeenCalledTimes(4)
    expect(toValue(list.items).map(({ id }) => id)).toEqual([
      'newest',
      'newer',
      'new',
      'known',
    ])
    expect(requestedAfterCursors()).toEqual([null, 'A', 'B'])
  })
})

describe('useAssetsQuery loadMore pagination', () => {
  async function shiftedOffsetFeed() {
    const rows = [dated('C', 3), dated('B', 2), dated('A', 1)]
    const server = assetServer(rows, { cap: 2, cursors: false })
    const { list } = await openList({ limit: 2 })
    expect(listedIds(list)).toEqual(['C', 'B'])
    rows.unshift(dated('E', 5), dated('D', 4))
    return { list, rows, server }
  }

  it('scrolls past a full offset page of duplicates after insertions', async () => {
    const { list } = await shiftedOffsetFeed()

    expect((await finishPages(list)).slice(-3)).toEqual(['C', 'B', 'A'])
    expect(toValue(list.hasMore)).toBe(false)
  })

  it('keeps the tail reachable after a duplicate offset page and a head check', async () => {
    const { list } = await shiftedOffsetFeed()

    await list.loadMore()
    await list.loadNew()

    expect(await finishPages(list)).toEqual(['E', 'D', 'C', 'B', 'A'])
    expect(toValue(list.hasMore)).toBe(false)
  })

  it('stops repeated offset pages without claiming the list is complete', async () => {
    const maxRequests = 1001
    fetchApiMock.mockImplementation(async () =>
      response(['C', 'B'], {
        hasMore: fetchApiMock.mock.calls.length <= maxRequests,
      }),
    )
    const { list } = await openList({ limit: 2 })

    expect(await finishPages(list, false)).toEqual(['C', 'B'])
    expect(toValue(list.hasMore)).toBe(false)
    await expect(list.loadMore()).resolves.toBe(false)
    expect(fetchApiMock.mock.calls.length).toBeLessThanOrEqual(maxRequests)
  })

  it('case-005 reaches the tail when a repeated cursor boundary falls back to a shifted offset', async () => {
    const rows = [dated('B', 2), dated('A', 1)]
    assetServer(rows, { cap: 1, cursors: 'first', overlap: true })
    const { list } = await openList({ limit: 1 })
    expect(listedIds(list)).toEqual(['B'])
    rows.unshift(dated('C', 3))

    await list.loadMore()
    await list.loadNew()
    await list.loadMore()

    expect(listedIds(list)).toEqual(['C', 'B', 'A'])
    expect(toValue(list.isComplete)).toBe(true)
    expect(toValue(list.hasMore)).toBe(false)
  })

  it('case-007 resumes paging after the rows that shifted the offset disappear', async () => {
    const { list, rows, server } = await shiftedOffsetFeed()
    afterServerPage(server, 1, () => rows.splice(0, 2))

    await list.loadMore()
    rows.unshift(dated('G', 7), dated('F', 6))
    await list.loadNew()
    await list.loadMore()

    expect(listedIds(list)).toEqual(['G', 'F', 'C', 'B', 'A'])
    expect(toValue(list.isComplete)).toBe(true)
    expect(toValue(list.hasMore)).toBe(false)
  })

  it('case-009 resumes paging after a duplicate offset page and a stale head', async () => {
    const { list, server } = await shiftedOffsetFeed()
    fetchApiMock
      .mockImplementationOnce(async (url) => server.page(url))
      .mockResolvedValueOnce(response(['C', 'B'], { hasMore: true }))

    await list.loadMore()
    await list.loadNew()
    await list.loadMore()

    expect(listedIds(list)).toEqual(['E', 'D', 'C', 'B', 'A'])
    expect(toValue(list.isComplete)).toBe(true)
    expect(toValue(list.hasMore)).toBe(false)
  })

  it('case-011 keeps server order when insertions shift the offset by two pages', async () => {
    const { list, rows } = await shiftedOffsetFeed()
    rows.unshift(dated('G', 7), dated('F', 6))

    await list.loadMore()
    await list.loadMore()
    await list.loadNew()

    expect(await finishPages(list)).toEqual(['G', 'F', 'E', 'D', 'C', 'B', 'A'])
    expect(toValue(list.hasMore)).toBe(false)
  })

  it('case-012 preserves the order of surviving rows when the new head disappears mid-scan', async () => {
    const { list, rows, server } = await shiftedOffsetFeed()
    afterServerPage(server, 2, () => rows.splice(0, 2))

    await list.loadMore()
    rows.unshift(dated('G', 7), dated('F', 6))
    await list.loadNew()
    await list.loadMore()
    await list.loadNew()

    const survivors = ['C', 'B', 'A']
    expect(listedIds(list).filter((id) => survivors.includes(id))).toEqual(
      survivors,
    )
    expect(toValue(list.isComplete)).toBe(true)
  })

  it('case-013 keeps the tail in order after the disappearing head is invalidated', async () => {
    const { list, rows, server } = await shiftedOffsetFeed()
    afterServerPage(server, 2, () => rows.splice(0, 2))

    await list.loadMore()
    await list.invalidate(['E', 'D'])
    rows.unshift(dated('G', 7), dated('F', 6))
    await list.loadNew()
    await list.loadMore()
    await list.loadNew()

    expect(listedIds(list)).toEqual(['G', 'F', 'C', 'B', 'A'])
    expect(toValue(list.isComplete)).toBe(true)
  })

  it('case-014 preserves order when a repeating cursor falls back to an offset after insertions', async () => {
    const rows = [dated('B', 2), dated('A', 1)]
    assetServer(rows, { cap: 1, cursors: true, overlap: true })
    const { list } = await openList({ limit: 1 })
    rows.unshift(dated('D', 4), dated('C', 3))

    await list.loadMore()
    await list.loadNew()
    await list.loadMore()
    await list.loadNew()

    expect(listedIds(list)).toEqual(['D', 'C', 'B', 'A'])
    expect(toValue(list.isComplete)).toBe(true)
  })

  it('case-017 recovers the skipped row after part of the new head is deleted', async () => {
    const { list, rows, server } = await shiftedOffsetFeed()
    rows.unshift(dated('F', 6))
    afterServerPage(server, 2, () => rows.splice(1, 1))

    await list.loadMore()
    await list.invalidate(['E'])
    rows.unshift(dated('G', 7))
    await list.loadNew()
    await list.loadMore()
    await list.loadNew()

    expect(await finishPages(list)).toEqual(['G', 'F', 'D', 'C', 'B', 'A'])
    expect(toValue(list.hasMore)).toBe(false)
  })

  it('case-019 reaches the original tail after the new head is replaced mid-scan', async () => {
    const { list, rows, server } = await shiftedOffsetFeed()
    afterServerPage(server, 2, () =>
      rows.splice(0, 2, dated('G', 7), dated('F', 6)),
    )

    await list.loadMore()
    await list.loadNew()
    await list.loadMore()
    await list.loadNew()
    await list.loadMore()

    const survivors = ['C', 'B', 'A']
    expect(listedIds(list).filter((id) => survivors.includes(id))).toEqual(
      survivors,
    )
    expect(toValue(list.isComplete)).toBe(true)
    expect(toValue(list.hasMore)).toBe(false)
  })

  it('deduplicates overlapping pages and reports successful progress', async () => {
    const list = await createList('load-more', ['newest', 'overlap'], {
      hasMore: true,
      nextCursor: 'page-2',
    })
    fetchApiMock.mockResolvedValueOnce(
      response(['overlap', 'older'], { hasMore: false }),
    )

    await expect(list.loadMore()).resolves.toBe(true)

    expect(toValue(list.items).map(({ id }) => id)).toEqual([
      'newest',
      'overlap',
      'older',
    ])
  })

  it('stops pagination when a cursor does not advance', async () => {
    const list = await createList('stuck-load-more', ['newest'], {
      hasMore: true,
      nextCursor: 'stuck',
    })
    fetchApiMock.mockResolvedValueOnce(
      response(['older'], { hasMore: true, nextCursor: 'stuck' }),
    )

    await expect(list.loadMore()).resolves.toBe(true)

    expect(toValue(list.hasMore)).toBe(false)
    await expect(list.loadMore()).resolves.toBe(false)
    expect(fetchApiMock).toHaveBeenCalledTimes(2)
  })

  it('stops pagination when cursors cycle across calls', async () => {
    const list = await createList('cycling-load-more', ['newest'], {
      hasMore: true,
      nextCursor: 'A',
    })
    fetchApiMock
      .mockResolvedValueOnce(
        response(['older'], { hasMore: true, nextCursor: 'B' }),
      )
      .mockResolvedValueOnce(
        response(['oldest'], { hasMore: true, nextCursor: 'A' }),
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
      nextCursor: 'page-2',
    })
    fetchApiMock.mockResolvedValueOnce(response(['older'], { hasMore: false }))

    await list.loadMore()

    const requests = fetchApiMock.mock.calls.map(
      ([url]) => new URL(url, 'http://localhost').searchParams,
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
    { runtime: 'local', isCloud: false, expected: null },
  ])(
    'sends capped_total=$expected on $runtime',
    async ({ runtime, isCloud, expected }) => {
      mockIsCloud.mockReturnValue(isCloud)

      await createList(`capped-total-${runtime}`, ['newest'])

      const requestedUrl = new URL(
        fetchApiMock.mock.calls[0][0],
        'http://localhost',
      )
      expect(requestedUrl.searchParams.get('capped_total')).toBe(expected)
    },
  )

  it('keeps loading pages while has_more holds at the capped total', async () => {
    mockIsCloud.mockReturnValue(true)
    const list = await createList('capped-total-paging', ['newest'], {
      hasMore: true,
      nextCursor: 'page-2',
      total: 1,
    })
    fetchApiMock.mockResolvedValueOnce(
      response(['older'], {
        hasMore: true,
        nextCursor: 'page-3',
        total: 1,
      }),
    )

    await expect(list.loadMore()).resolves.toBe(true)

    expect(toValue(list.items).map(({ id }) => id)).toEqual(['newest', 'older'])
    expect(toValue(list.hasMore)).toBe(true)
    expect(requestedAfterCursors()).toEqual(['page-2'])
  })

  it('stays silent and avoids backoff on AbortError', async () => {
    fetchApiMock.mockRejectedValueOnce(
      new DOMException('The selected project changed', 'AbortError'),
    )
    const scope = effectScope()
    const list = scope.run(() =>
      useAssetsQuery({ name_contains: 'project-switch-abort' }),
    )!
    onTestFinished(() => scope.stop())

    await vi.waitFor(() => expect(fetchApiMock).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(toValue(list.isLoading)).toBe(false))

    expect(console.error).not.toHaveBeenCalled()
    expect(toValue(list.hasMore)).toBe(true)
  })
})
