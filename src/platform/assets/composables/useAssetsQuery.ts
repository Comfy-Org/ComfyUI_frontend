import { encodeParams } from '@comfyorg/assets-core/query'
import { assetResponseSchema } from '@comfyorg/assets-core/schema'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { ListAssetsData } from '@comfyorg/ingest-types'
import { refAutoReset, until } from '@vueuse/core'
import { computed, ref } from 'vue'
import { fromZodError } from 'zod-validation-error'

import { cappedTotalParams } from '@/platform/assets/utils/cappedTotalParams'
import { api } from '@/scripts/api'
import { getPagedList, usePreemptableQueue } from '@/utils/pagedList'
import type { SharedPagedListState, PagedList } from '@/utils/pagedList'
import { isAbortError } from '@/utils/typeGuardUtil'

interface QueryOptions {
  onError?: (reason: string, error?: unknown) => void
}

interface AssetsList extends PagedList<AssetItem> {
  refresh: () => Promise<void>
}

const MAX_PAGE_SIZE = 500

const BASE_PARAMS = {
  include_public: false,
  include_total: false,
  limit: 100,
  sort: 'created_at',
  tags_none: ['missing'],
} satisfies ListAssetsData['query']

const BACKOFF_MS = 2000

function assetsQueryInternal(
  params: ListAssetsData['query'] = {},
  options: QueryOptions = {},
): AssetsList {
  const onError = options.onError ?? console.error

  const sort = params.sort ?? BASE_PARAMS.sort
  const order = params.order ?? 'desc'
  const isByDate = sort === 'created_at'
  const isNewestFirst = isByDate && order === 'desc'
  let newestCheckedId: string | undefined
  let nextCursor: string | undefined
  const seenCursors = new Set<string | undefined>()
  let loadGeneration = 0
  const morePages = ref(true)
  const isComplete = ref(false)
  const hasError = ref(false)
  const backingOff = refAutoReset(false, BACKOFF_MS)
  const hasMore = computed(() => morePages.value && !backingOff.value)
  const items = ref<AssetItem[]>([])

  const { enqueue, preempt, running: isLoading } = usePreemptableQueue()
  let loadMorePromise: Promise<boolean> | undefined
  let updateQueue = Promise.resolve()
  let pendingRefresh: Promise<void> | undefined
  async function doLoadMore(signal?: AbortSignal) {
    if (!hasMore.value) return
    const requestedCursor = nextCursor ?? params.after
    if (seenCursors.has(requestedCursor)) return

    const assetResponse = await doQuery(
      {
        after: requestedCursor,
      },
      signal,
    )
    if (!assetResponse) return

    const knownIds = new Set(items.value.map(({ id }) => id))
    const newItems = assetResponse.assets.filter(({ id }) => {
      if (knownIds.has(id)) return false
      knownIds.add(id)
      return true
    })
    seenCursors.add(requestedCursor)
    nextCursor = assetResponse.next_cursor
    morePages.value =
      assetResponse.has_more &&
      nextCursor !== undefined &&
      !seenCursors.has(nextCursor)
    isComplete.value = !assetResponse.has_more
    items.value.push(...newItems)
    loadGeneration++
  }

  function loadMore() {
    if (!loadMorePromise) {
      const startingGeneration = loadGeneration
      const operation = enqueue('loadMore', doLoadMore).then(
        () => loadGeneration > startingGeneration,
      )
      loadMorePromise = operation.finally(() => {
        loadMorePromise = undefined
      })
    }
    return loadMorePromise
  }

  function loadNew() {
    if (!isNewestFirst) return enqueue('loadNew', refreshIfNew)
    return enqueue('loadNew', async function (signal: AbortSignal) {
      const knownIds = new Set(items.value.map((item) => item.id))
      const seenIds = new Set(knownIds)
      const newItems: AssetItem[] = []
      let headCursor: string | undefined
      const seenHeadCursors = new Set<string | undefined>()
      for (;;) {
        if (seenHeadCursors.has(headCursor)) break
        seenHeadCursors.add(headCursor)

        const query = headCursor
          ? { after: headCursor }
          : { after: headCursor, limit: 10 }
        const assetResponse = await doQuery(query, signal)
        if (!assetResponse) return

        const { assets, has_more, next_cursor } = assetResponse
        const reachedKnownId = assets.some((asset) => {
          if (knownIds.has(asset.id)) return true
          if (!seenIds.has(asset.id)) {
            seenIds.add(asset.id)
            newItems.push(asset)
          }
          return false
        })
        if (reachedKnownId || !has_more || next_cursor === undefined) break
        headCursor = next_cursor
      }
      items.value.splice(0, 0, ...newItems)
    })
  }

  async function doRefresh(signal: AbortSignal): Promise<boolean> {
    const hadMorePages = morePages.value
    const pageSize = params.limit ?? BASE_PARAMS.limit
    const loadedCount =
      Math.max(items.value.length, 1) + (hadMorePages ? 0 : pageSize)
    const refreshed = new Map<string, AssetItem>()
    const walkedCursors = new Set<string | undefined>()
    let cursor = params.after
    let reachedEnd = false
    let hasUnlistedAssets = true

    while (!reachedEnd && refreshed.size < loadedCount) {
      const remaining = loadedCount - refreshed.size
      const assetResponse = await doQuery(
        {
          after: cursor,
          limit: Math.min(MAX_PAGE_SIZE, Math.max(pageSize, remaining)),
        },
        signal,
      )
      if (!assetResponse) {
        morePages.value = hadMorePages
        return false
      }
      for (const asset of assetResponse.assets) refreshed.set(asset.id, asset)
      walkedCursors.add(cursor)
      cursor = assetResponse.next_cursor
      hasUnlistedAssets = assetResponse.has_more
      reachedEnd =
        !hasUnlistedAssets || cursor === undefined || walkedCursors.has(cursor)
    }

    items.value = [...refreshed.values()]
    nextCursor = cursor
    seenCursors.clear()
    for (const walked of walkedCursors) seenCursors.add(walked)
    morePages.value = !reachedEnd
    isComplete.value = !hasUnlistedAssets
    return true
  }

  async function refreshIfNew(signal: AbortSignal) {
    await until(backingOff).toBe(false, { timeout: BACKOFF_MS })
    if (signal.aborted) return
    const hadMorePages = morePages.value
    if (isByDate && hadMorePages) return
    const newest = await doQuery(
      { after: undefined, limit: 1, sort: 'created_at', order: 'desc' },
      signal,
    )
    if (!newest) {
      morePages.value = hadMorePages
      return
    }
    const newestId = newest.assets.at(0)?.id
    if (!newestId || newestId === newestCheckedId) return
    const isListed = isByDate && items.value.some(({ id }) => id === newestId)
    if (isListed || (await doRefresh(signal))) newestCheckedId = newestId
  }

  function removeStale(stale: string[]) {
    const ids = new Set(stale)
    items.value = items.value.filter((item) => !ids.has(item.id))
  }

  async function applyInvalidation(stale?: string[]) {
    if (stale) {
      await preempt(() => Promise.resolve())
      removeStale(stale)
      return
    }
    await preempt(async () => {
      morePages.value = true
      isComplete.value = false
      hasError.value = false
      nextCursor = undefined
      seenCursors.clear()
      items.value = []
      await until(backingOff).toBe(false)
      await doLoadMore()
    })
  }

  function enqueueUpdate(update: () => Promise<void>) {
    const operation = updateQueue.then(update)
    updateQueue = operation
    return operation
  }

  function invalidate(stale?: string[]) {
    if (stale) removeStale(stale)
    return enqueueUpdate(() => applyInvalidation(stale))
  }

  function refresh() {
    pendingRefresh ??= enqueueUpdate(async () => {
      await until(backingOff).toBe(false)
      pendingRefresh = undefined
      await enqueue('refresh', async (signal) => {
        await doRefresh(signal)
      })
    })
    return pendingRefresh
  }

  function handleFetchError(error: unknown, signal?: AbortSignal) {
    if (isAbortError(error)) return
    hasError.value = true
    onError('asset fetch failed', error)
    if (!signal?.aborted) backingOff.value = true
  }

  async function doQuery(
    overrideParams: ListAssetsData['query'],
    signal?: AbortSignal,
  ) {
    const query = encodeParams({
      ...BASE_PARAMS,
      ...params,
      ...overrideParams,
      ...cappedTotalParams(),
    })
    let resp: Response
    try {
      resp = await api.fetchApi(`/assets?${query}`, { signal })
    } catch (e) {
      handleFetchError(e, signal)
      return
    }
    if (!resp.ok) {
      hasError.value = true
      onError('asset request failed', resp)
      if (resp.status === 429 || resp.status >= 500) backingOff.value = true
      else morePages.value = false
      return
    }

    let jsonresp: unknown
    try {
      jsonresp = await resp.json()
    } catch (e) {
      if (isAbortError(e)) return
      onError('failed to decode asset json response', e)
    }
    if (!jsonresp) {
      hasError.value = true
      morePages.value = false
      return
    }

    const parseResult = assetResponseSchema.safeParse(jsonresp)
    if (!parseResult.success) {
      hasError.value = true
      onError('Failed to parse asset response', fromZodError(parseResult.error))
      morePages.value = false
      return
    }
    hasError.value = false
    return parseResult.data
  }

  void loadMore()
  return {
    hasError,
    hasMore,
    invalidate,
    isComplete,
    isLoading,
    items,
    loadMore,
    loadNew,
    refresh,
  }
}

const sharedState: SharedPagedListState<
  ListAssetsData['query'],
  AssetItem,
  AssetsList
> = {
  cache: new Map(),
  factory: assetsQueryInternal,
  paramKeyFn: encodeParams,
  itemKeyFn: (item) => item.id,
}

export function useAssetsQuery(
  params: ListAssetsData['query'],
): PagedList<AssetItem> {
  const list = getPagedList(params, sharedState)
  return {
    hasError: list.hasError,
    hasMore: list.hasMore,
    isComplete: list.isComplete,
    isLoading: list.isLoading,
    items: list.items,
    loadMore: () => list.loadMore(),
    invalidate: invalidateAll,
    loadNew: loadNewAll,
  }
}

export async function invalidateAll(stale?: string[]) {
  await Promise.all(
    [...sharedState.cache.values()].map((e) => e.list.invalidate(stale)),
  )
}

export async function loadNewAll() {
  await Promise.all(
    [...sharedState.cache.values()].map((e) => e.list.loadNew()),
  )
}

export async function refreshAll() {
  await Promise.all(
    [...sharedState.cache.values()].map((e) => e.list.refresh()),
  )
}
