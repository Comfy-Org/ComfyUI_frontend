import {
  awaitWithAbort,
  combineAbortSignals,
} from '@comfyorg/api-client/abortSignal'
import { fetchWithRetry } from '@comfyorg/api-client/fetchWithRetry'
import {
  DEFAULT_RETRY_POLICY,
  parseRetryAfterMs,
} from '@comfyorg/api-client/retryPolicy'
import { encodeParams } from '@comfyorg/assets-core/query'
import { assetResponseSchema } from '@comfyorg/assets-core/schema'
import type { AssetItem, AssetResponse } from '@comfyorg/assets-core/schema'
import type { ListAssetsData } from '@comfyorg/ingest-types'
import { until } from '@vueuse/core'
import { computed, onScopeDispose, ref } from 'vue'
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
  dispose: () => void
  refresh: () => Promise<void>
}

const MAX_PAGE_SIZE = 500
const MAX_PAGES = 1000

const BASE_PARAMS = {
  include_public: false,
  include_total: false,
  limit: 100,
  sort: 'created_at',
  tags_none: ['missing'],
} satisfies ListAssetsData['query']

const BACKOFF_MS = 2000
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1
const PAGE_RETRY_POLICY = { ...DEFAULT_RETRY_POLICY, maxAttempts: 2 }

type Position = {
  after?: string
  offset: number
  seen: Set<string>
  window?: { count: number; limit: number }
}

type RequestKind = 'page' | 'check' | 'retry' | 'refresh'
type Pagination = 'more' | 'complete' | 'recheck' | 'limited' | 'stopped'

interface ListState {
  items: AssetItem[]
  pagination: Pagination
  autoLoad?: 'retry' | 'paused'
}

interface PageRequests {
  version: number
  controller: AbortController
  ready?: Promise<void>
  loading?: Promise<boolean>
}

function pageParams({ after, offset }: Position, limit: number) {
  return {
    after,
    offset: after !== undefined ? undefined : offset || undefined,
    limit,
  }
}

function assetsQueryInternal(
  params: ListAssetsData['query'] = {},
  options: QueryOptions = {},
): AssetsList {
  const onError = options.onError ?? console.error
  const pageSize = Math.min(params.limit ?? BASE_PARAMS.limit, MAX_PAGE_SIZE)
  const requiresRangeCheck =
    params.sort !== undefined ||
    params.order !== undefined ||
    params.after !== undefined ||
    params.offset !== undefined
  const state = ref<ListState>({ items: [], pagination: 'more' })
  const items = computed(() => state.value.items)
  const isComplete = computed(() => state.value.pagination === 'complete')
  const backingOff = ref(false)
  const canPage = computed(() => {
    const { pagination } = state.value
    return pagination === 'more' || pagination === 'recheck'
  })
  const hasMore = computed(
    () =>
      canPage.value && state.value.autoLoad !== 'paused' && !backingOff.value,
  )

  const { enqueue, running: isLoading } = usePreemptableQueue()
  let project = new AbortController()
  let firstPage = true
  let pages: PageRequests = { version: 0, controller: new AbortController() }
  let ordinaryPage: AbortController | undefined
  let deletedDuringPage: Set<string> | undefined
  const generation = { refresh: 0, check: 0, retry: 0 }
  let retryProject: AbortSignal | undefined
  let backoffTimer: ReturnType<typeof setTimeout> | undefined
  let next: Position | undefined = start()
  let removed = 0

  function start(): Position {
    return { after: params.after, offset: params.offset ?? 0, seen: new Set() }
  }

  function missingContinuation(page: AssetResponse) {
    return (
      params.after !== undefined &&
      page.has_more &&
      page.next_cursor === undefined
    )
  }

  function advance(
    position: Position,
    page: AssetResponse,
    added: number,
    limit = page.assets.length,
  ) {
    if (missingContinuation(page)) {
      if (
        !page.assets.length ||
        limit >= MAX_PAGE_SIZE ||
        (position.window && added <= position.window.count)
      )
        return false
      position.window = {
        count: added,
        limit: Math.max(limit, page.assets.length),
      }
      return true
    }
    position.window = undefined
    if (position.after !== undefined) position.seen.add(position.after)
    position.after = page.next_cursor
    position.offset += added
    if (!page.has_more || !page.assets.length) return false
    return position.after !== undefined
      ? !position.seen.has(position.after)
      : params.after === undefined && added > 0
  }

  function publish(
    position: Position,
    page: AssetResponse,
    more: boolean,
    rows: AssetItem[],
    deleted?: Set<string>,
  ) {
    next = position
    removed = 0
    let pagination: Pagination = page.has_more ? 'stopped' : 'complete'
    if (more) pagination = 'more'
    else if (missingContinuation(page)) pagination = 'limited'
    state.value = applyDeletions({ items: rows, pagination }, deleted)
  }

  function setPagination(pagination: Pagination) {
    state.value = { ...state.value, pagination }
  }

  async function readPage(
    position: Position,
    limit: number,
    listed: Pick<Set<string>, 'has'>,
    signal: AbortSignal,
    kind: RequestKind,
  ) {
    const page = await doQuery(pageParams(position, limit), signal, kind)
    if (
      !page?.has_more ||
      page.assets.length !== 1 ||
      !listed.has(page.assets[0].id)
    )
      return page
    if (
      params.after === undefined &&
      position.after !== undefined &&
      (page.next_cursor === position.after || page.next_cursor === undefined)
    )
      return doQuery({ offset: position.offset, limit }, signal, kind)
    if (limit === 1) return doQuery(pageParams(position, 2), signal, kind)
    return page
  }

  async function doLoadMore(signal: AbortSignal) {
    const first = firstPage
    if ((!first && !canPage.value) || signal.aborted || backingOff.value)
      return false
    const active = project.signal
    if (!next) return refreshRange(signal, 'page')
    const position = next
    const window = position.window
    const limit = window ? Math.min(MAX_PAGE_SIZE, 2 * window.limit) : pageSize
    const prefix = window?.count
      ? items.value.slice(0, -window.count)
      : undefined
    const ids = new Set((prefix ?? items.value).map(({ id }) => id))
    const deleted = new Set<string>()
    deletedDuringPage = deleted
    const page = await readPage(position, limit, ids, signal, 'page')
    deletedDuringPage = undefined
    if (active.aborted || position !== next) return false
    firstPage = false
    if (!page) {
      if (first && backingOff.value) setPagination('more')
      return false
    }

    if (window && !page.assets.length && page.has_more) {
      setPagination('limited')
      return false
    }
    const additions = page.assets.filter(({ id }) => {
      if (ids.has(id) || deleted.has(id)) return false
      ids.add(id)
      return true
    })
    const more = advance(position, page, additions.length, limit)
    publish(position, page, more, [...(prefix ?? items.value), ...additions])
    return !window || more || additions.length > window.count
  }

  async function enqueuePage(requests: PageRequests) {
    const active = project.signal
    if (requests.ready) await requests.ready
    if (active.aborted || requests !== pages) return false
    let advanced = false
    await enqueue(`loadMore:${requests.version}`, async () => {
      if (active.aborted || requests !== pages) return
      if (!requiresRangeCheck && next && !firstPage)
        ordinaryPage = new AbortController()
      try {
        advanced = await doLoadMore(requests.controller.signal)
      } finally {
        ordinaryPage = undefined
      }
    })
    return advanced
  }

  function loadMore() {
    const requests = pages
    if (requests.loading) return requests.loading
    if (backingOff.value) return Promise.resolve(false)
    let startRequest!: () => void
    requests.loading = new Promise<boolean>((resolve) => {
      startRequest = () => resolve(enqueuePage(requests))
    }).finally(() => {
      requests.loading = undefined
    })
    ordinaryPage?.abort()
    startRequest()
    return requests.loading
  }

  async function prependNew(signal: AbortSignal) {
    const known = new Set(items.value.map(({ id }) => id))
    const additions = new Map<string, AssetItem>()
    const head = start()
    let reachedKnownOrEnd = false
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await readPage(
        head,
        i ? pageSize : 10,
        additions,
        signal,
        'refresh',
      )
      if (!page || signal.aborted) return
      const before = additions.size
      const overlaps = page.assets.some((asset) => {
        if (known.has(asset.id)) return true
        additions.set(asset.id, asset)
        return false
      })
      reachedKnownOrEnd = overlaps || !page.has_more
      if (reachedKnownOrEnd || !advance(head, page, additions.size - before))
        break
    }
    const autoLoad = reachedKnownOrEnd ? undefined : state.value.autoLoad
    if (!additions.size && autoLoad === state.value.autoLoad) return
    if (next) next.offset += additions.size
    state.value = {
      pagination: state.value.pagination,
      autoLoad,
      items: additions.size
        ? [...additions.values(), ...items.value]
        : items.value,
    }
  }

  async function refreshRange(signal: AbortSignal, kind: RequestKind) {
    const position = start()
    const previous = items.value
    const extend =
      isComplete.value ||
      state.value.pagination === 'recheck' ||
      kind === 'page'
    const last = requiresRangeCheck && !extend ? previous.at(-1) : undefined
    const ids = new Set(last ? previous.map(({ id }) => id) : [])
    const refreshed = new Map<string, AssetItem>()
    const windowIds: string[] = []
    const depth =
      previous.length + (requiresRangeCheck && kind !== 'page' ? removed : 0)
    let target = extend ? depth + pageSize : depth || pageSize
    let inserted = 0

    for (let i = 0; i < MAX_PAGES; i++) {
      const remaining = target - refreshed.size
      const limit = Math.min(
        MAX_PAGE_SIZE,
        (position.window?.limit ?? 0) + remaining,
      )
      const page = await readPage(position, limit, refreshed, signal, kind)
      if (!page || signal.aborted) return false
      if (page.assets.length || !page.has_more) {
        for (const id of windowIds) {
          refreshed.delete(id)
          if (last && !ids.has(id)) inserted--
        }
        windowIds.length = 0
      }
      const missing = missingContinuation(page)
      const before = refreshed.size
      for (const asset of page.assets) {
        if (!refreshed.has(asset.id)) {
          if (last && !ids.has(asset.id)) inserted++
          if (missing) windowIds.push(asset.id)
        }
        refreshed.set(asset.id, asset)
      }
      const more = advance(position, page, refreshed.size - before, limit)
      if (page.has_more && !more && !(missing && refreshed.size)) break
      if (last && refreshed.size >= target && !refreshed.has(last.id)) {
        const extra = target === depth ? Math.min(inserted, pageSize) : pageSize
        target = depth + extra
      }
      if (more && refreshed.size < target) continue

      publish(position, page, more, [...refreshed.values()], deletedDuringPage)
      return true
    }
    if (kind === 'page') setPagination('stopped')
    return false
  }

  async function update(kind: 'refresh' | 'check') {
    const active = project.signal
    const retry = generation.retry
    while (!active.aborted && retry === generation.retry) {
      const pending = pages
      await pending.ready
      if (active.aborted) return
      if (pending !== pages) continue
      await enqueue(
        `${kind}:${generation[kind]}:${retry}:${pending.version}`,
        async () => {
          if (retry !== generation.retry || active.aborted || pending !== pages)
            return
          const signal = pending.controller.signal
          await awaitWithAbort(until(backingOff).toBe(false), signal)
          if (signal.aborted) return
          const retrying = retryProject === active
          if (retrying) {
            retryProject = undefined
            generation.retry++
          }
          generation[kind]++
          if (kind === 'refresh' || retrying) {
            deletedDuringPage = new Set()
            try {
              await refreshRange(active, retrying ? 'retry' : 'refresh')
            } finally {
              deletedDuringPage = undefined
            }
            return
          }
          if (!requiresRangeCheck) {
            if (items.value.length) return prependNew(signal)
            await refreshRange(signal, 'refresh')
            return
          }
          await refreshRange(signal, kind)
        },
      )
      if (pending === pages || kind === 'refresh') return
    }
  }

  function applyDeletions(previous: ListState, ids?: Set<string>): ListState {
    if (!ids?.size) return previous
    const recheck =
      previous.pagination === 'complete' || previous.pagination === 'limited'
    if (requiresRangeCheck || recheck) next = undefined
    const kept = previous.items.filter(({ id }) => !ids.has(id))
    if (previous.items.length === kept.length)
      return recheck ? { ...previous, pagination: 'recheck' } : previous
    removed += previous.items.length - kept.length
    if (next) {
      if (next.after === undefined || previous.items.at(-1) !== kept.at(-1)) {
        ordinaryPage?.abort()
        next = start()
      }
      next.offset = (params.offset ?? 0) + kept.length
    }
    return {
      ...previous,
      items: kept,
      pagination: recheck ? 'recheck' : previous.pagination,
    }
  }

  function invalidate(stale?: string[]) {
    const ids = stale && new Set(stale)
    const previous = project
    const pending = pages
    if (!ids) {
      retryProject = undefined
      project = new AbortController()
    }
    const active = project.signal
    const first = !ids || firstPage
    const version = pending.version + 1
    const controller = new AbortController()
    const { signal } = controller
    const ready = (pending.ready ?? Promise.resolve()).then(() => {
      if (signal.aborted) return
      return enqueue(`invalidate:${version}`, async () => {
        if (signal.aborted) return
        if (!first) {
          state.value = applyDeletions(state.value, ids)
          return
        }
        await awaitWithAbort(until(backingOff).toBe(false), signal)
        if (!signal.aborted) await doLoadMore(signal)
      })
    })
    pages = { version, controller, ready }
    if (first) {
      firstPage = true
      next = start()
      removed = 0
      pending.controller.abort()
      if (!ids) previous.abort()
      if (active.aborted || signal.aborted) return ready
      if (
        state.value.items.length ||
        state.value.pagination !== 'stopped' ||
        state.value.autoLoad
      )
        state.value = { items: [], pagination: 'stopped' }
    } else if (ids) {
      for (const id of ids) deletedDuringPage?.add(id)
      state.value = applyDeletions(state.value, ids)
      pending.controller.abort()
    }
    return ready
  }

  function backOff(kind: RequestKind, response?: Response) {
    const active = project.signal
    if (kind === 'check') retryProject = active
    const retryAfter = parseRetryAfterMs(response?.headers.get('Retry-After'))
    const delay = Math.min(
      MAX_TIMER_DELAY_MS,
      Math.max(BACKOFF_MS, retryAfter ?? 0),
    )
    clearTimeout(backoffTimer)
    backoffTimer = setTimeout(() => {
      backingOff.value = false
      if (retryProject === project.signal) void update('check')
    }, delay)
    backingOff.value = true
    if (!active.aborted && kind !== 'refresh') {
      state.value = {
        ...state.value,
        autoLoad: kind === 'page' && !state.value.autoLoad ? 'retry' : 'paused',
      }
    }
  }

  function dispose() {
    project.abort()
    pages.controller.abort()
    retryProject = undefined
    clearTimeout(backoffTimer)
    backingOff.value = false
  }

  async function doQuery(
    overrideParams: ListAssetsData['query'],
    signal: AbortSignal,
    kind: RequestKind,
  ) {
    const active =
      kind === 'page' && ordinaryPage
        ? combineAbortSignals([project.signal, ordinaryPage.signal])
        : signal
    if (signal.aborted || active.aborted) return
    const query = encodeParams({
      ...BASE_PARAMS,
      ...params,
      ...overrideParams,
      ...cappedTotalParams(),
    })
    const url = `/assets?${query}`
    let attempts = 0
    function send() {
      attempts++
      return api.fetchApi(url, { signal, skipStatusRetry: kind !== 'refresh' })
    }
    function pause(response?: Response) {
      backOff(attempts > 1 ? 'retry' : kind, response)
    }
    let resp: Response
    try {
      const request =
        kind === 'page' && !state.value.autoLoad
          ? fetchWithRetry(
              url,
              { signal },
              { policy: PAGE_RETRY_POLICY, fetchImpl: send },
            )
          : send()
      resp = await awaitWithAbort(request, signal.aborted ? signal : active)
    } catch (e) {
      if (isAbortError(e) || active.aborted || signal.aborted) return
      onError('asset fetch failed', e)
      pause()
      return
    }
    if (active.aborted) return
    if (!resp.ok) {
      if (signal.aborted) return
      onError('asset request failed', resp)
      if (resp.status === 429 || resp.status >= 500) pause(resp)
      else if (kind === 'page' && !active.aborted) setPagination('stopped')
      return
    }

    let jsonresp: unknown
    try {
      jsonresp = await awaitWithAbort(resp.json(), active)
    } catch (e) {
      if (isAbortError(e) || active.aborted || signal.aborted) return
      onError('failed to decode asset json response', e)
      if (!(e instanceof SyntaxError)) pause()
      else if (kind === 'page' && !active.aborted) setPagination('stopped')
      return
    }
    if (active.aborted) return
    const parseResult = assetResponseSchema.safeParse(jsonresp)
    if (!parseResult.success) {
      if (signal.aborted) return
      onError('Failed to parse asset response', fromZodError(parseResult.error))
      if (kind === 'page' && !active.aborted) setPagination('stopped')
      return
    }
    return parseResult.data
  }

  void loadMore()
  return {
    dispose,
    hasMore,
    invalidate,
    isComplete,
    isLoading,
    items,
    loadMore,
    loadNew: () => update('check'),
    refresh: () => update('refresh'),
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
  const entry = sharedState.cache.get(sharedState.paramKeyFn(params))
  onScopeDispose(() => {
    if (entry?.refCount === 0) entry.list.dispose()
  })
  return {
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
