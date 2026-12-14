import { refAutoReset, until } from '@vueuse/core'
import { computed, ref } from 'vue'
import { fromZodError } from 'zod-validation-error'
import type { ListAssetsData } from '@comfyorg/ingest-types'

import { assetResponseSchema } from '@comfyorg/assets-core/schema'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { cappedTotalParams } from '@/platform/assets/utils/cappedTotalParams'
import { api } from '@/scripts/api'
import { getPagedList, usePreemptableQueue } from '@/utils/pagedList'
import type { SharedPagedListState, PagedList } from '@/utils/pagedList'
import { encodeParams } from '@comfyorg/assets-core/query'
import { isAbortError } from '@/utils/typeGuardUtil'

interface QueryOptions {
  onError?: (reason: string, error?: unknown) => void
}

const BASE_PARAMS = {
  include_public: false,
  include_total: false,
  limit: 100,
  sort: 'created_at',
  tags_none: ['missing']
} satisfies ListAssetsData['query']

function assetsQueryInternal(
  params: ListAssetsData['query'] = {},
  options: QueryOptions = {}
): PagedList<AssetItem> {
  const onError = options.onError ?? console.error

  let nextCursor: string | undefined
  const seenCursors = new Set<string | undefined>()
  let loadGeneration = 0
  const morePages = ref(true)
  const backingOff = refAutoReset(false, 2000)
  const hasMore = computed(() => morePages.value && !backingOff.value)
  const items = ref<AssetItem[]>([])

  const { enqueue, preempt, running: isLoading } = usePreemptableQueue()
  let loadMorePromise: Promise<boolean> | undefined
  let invalidationQueue = Promise.resolve()
  let removedDuringLoad = new Set<string>()
  function trackRemovalsDuringLoad() {
    removedDuringLoad = new Set()
    return removedDuringLoad
  }
  async function doLoadMore(signal?: AbortSignal) {
    if (!hasMore.value) return
    const requestedCursor = nextCursor ?? params.after
    if (seenCursors.has(requestedCursor)) return
    const removedIds = trackRemovalsDuringLoad()

    const assetResponse = await doQuery(
      {
        after: requestedCursor
      },
      signal
    )
    if (!assetResponse) return

    const knownIds = new Set(items.value.map(({ id }) => id))
    const newItems = assetResponse.assets.filter(({ id }) => {
      if (knownIds.has(id) || removedIds.has(id)) return false
      knownIds.add(id)
      return true
    })
    seenCursors.add(requestedCursor)
    nextCursor = assetResponse.next_cursor
    morePages.value =
      assetResponse.has_more &&
      nextCursor !== undefined &&
      !seenCursors.has(nextCursor)
    items.value.push(...newItems)
    loadGeneration++
  }

  function loadMore() {
    if (!loadMorePromise) {
      const startingGeneration = loadGeneration
      const operation = enqueue('loadMore', doLoadMore).then(
        () => loadGeneration > startingGeneration
      )
      loadMorePromise = operation.finally(() => {
        loadMorePromise = undefined
      })
    }
    return loadMorePromise
  }

  function loadNew() {
    return enqueue('loadNew', async function (signal: AbortSignal) {
      const removedIds = trackRemovalsDuringLoad()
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
          if (!seenIds.has(asset.id) && !removedIds.has(asset.id)) {
            seenIds.add(asset.id)
            newItems.push(asset)
          }
          return false
        })
        if (reachedKnownId || !has_more || next_cursor === undefined) break
        headCursor = next_cursor
      }
      items.value.splice(
        0,
        0,
        ...newItems.filter(({ id }) => !removedIds.has(id))
      )
    })
  }

  async function applyInvalidation(stale?: string[]) {
    if (stale) {
      const ids = new Set(stale)
      for (const id of ids) removedDuringLoad.add(id)
      items.value = items.value.filter((item) => !ids.has(item.id))
      return
    }
    await preempt(async () => {
      morePages.value = true
      nextCursor = undefined
      seenCursors.clear()
      items.value = []
      await until(backingOff).toBe(false)
      await doLoadMore()
    })
  }

  function invalidate(stale?: string[]) {
    const operation = invalidationQueue.then(() => applyInvalidation(stale))
    invalidationQueue = operation
    return operation
  }

  function handleFetchError(error: unknown, signal?: AbortSignal) {
    if (isAbortError(error)) return
    onError('asset fetch failed', error)
    if (!signal?.aborted) backingOff.value = true
  }

  async function doQuery(
    overrideParams: ListAssetsData['query'],
    signal?: AbortSignal
  ) {
    const query = encodeParams({
      ...BASE_PARAMS,
      ...params,
      ...overrideParams,
      ...cappedTotalParams()
    })
    let resp: Response
    try {
      resp = await api.fetchApi(`/assets?${query}`, { signal })
    } catch (e) {
      handleFetchError(e, signal)
      return
    }
    if (!resp.ok) {
      onError('asset request failed', resp)
      if (resp.status === 429 || resp.status >= 500) backingOff.value = true
      else morePages.value = false
      return
    }

    const jsonresp = await resp
      .json()
      .catch((e) => onError('failed to decode asset json response', e))
    if (!jsonresp) {
      morePages.value = false
      return
    }

    const parseResult = assetResponseSchema.safeParse(jsonresp)
    if (!parseResult.success) {
      onError('Failed to parse asset response', fromZodError(parseResult.error))
      morePages.value = false
      return
    }
    return parseResult.data
  }

  void loadMore()
  return {
    hasMore,
    invalidate,
    isLoading,
    items,
    loadMore,
    loadNew
  }
}

const sharedState: SharedPagedListState<ListAssetsData['query'], AssetItem> = {
  cache: new Map(),
  factory: assetsQueryInternal,
  paramKeyFn: encodeParams,
  itemKeyFn: (item) => item.id
}

export function useAssetsQuery(
  params: ListAssetsData['query']
): PagedList<AssetItem> {
  const list = getPagedList(params, sharedState)
  return {
    hasMore: list.hasMore,
    isLoading: list.isLoading,
    items: list.items,
    loadMore: () => list.loadMore(),
    invalidate: invalidateAll,
    loadNew: loadNewAll
  }
}

export async function invalidateAll(stale?: string[]) {
  await Promise.all(
    [...sharedState.cache.values()].map((e) => e.list.invalidate(stale))
  )
}

export async function loadNewAll() {
  await Promise.all(
    [...sharedState.cache.values()].map((e) => e.list.loadNew())
  )
}
