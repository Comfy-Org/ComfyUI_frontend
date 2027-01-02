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
  overlap?: boolean
  window?: { count: number; limit: number }
}

type RequestKind = 'page' | 'check' | 'retry' | 'refresh'
type Pagination = 'more' | 'complete' | 'recheck' | 'limited' | 'stopped'

interface ListState {
  items: AssetItem[]
  pagination: Pagination
  pendingHead?: {
    head: Position
    additions: AssetItem[]
    preview?: AssetItem[]
  }
  autoLoad?: 'retry' | 'paused' | 'stopped'
}

interface PageRequests {
  version: number
  controller: AbortController
  ready?: Promise<void>
  loading?: Promise<boolean>
}

function anyAborted(...signals: AbortSignal[]) {
  return signals.some((signal) => signal.aborted)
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
  const visibleItems = computed(() => {
    const { items, pendingHead } = state.value
    return pendingHead?.preview ? [...pendingHead.preview, ...items] : items
  })
  const isComplete = computed(() => {
    const { pagination, pendingHead, autoLoad } = state.value
    return pagination === 'complete' && !pendingHead && autoLoad !== 'stopped'
  })
  const backingOff = ref(false)
  const canPage = computed(() => {
    const { pagination, pendingHead, autoLoad } = state.value
    if (autoLoad === 'stopped') return false
    return !!pendingHead || pagination === 'more' || pagination === 'recheck'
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
    if (!requiresRangeCheck) {
      if (!added && position.overlap) return false
      position.overlap = !added
    }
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

  function stopPaging() {
    if (requiresRangeCheck) setPagination('stopped')
    else state.value = { ...state.value, autoLoad: 'stopped' }
    return false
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
    if (limit === 1 && (requiresRangeCheck || page.next_cursor !== undefined))
      return doQuery(pageParams(position, 2), signal, kind)
    return page
  }

  async function doLoadMore(signal: AbortSignal) {
    const first = firstPage
    const blocked = signal.aborted || backingOff.value
    if (blocked || (!first && !canPage.value)) return false
    if (state.value.pendingHead) return prependNew(signal, 'page')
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
    const last = page.assets.at(-1)
    if (
      params.after === undefined &&
      (page.byOffset || page.next_cursor === undefined) &&
      page.has_more &&
      last
    ) {
      if (ids.has(last.id))
        return requiresRangeCheck
          ? refreshRange(signal, 'page')
          : prependNew(signal, 'page')
      const boundary = items.value.at(-1)
      const firstRow = page.assets[0]
      if (!requiresRangeCheck && boundary && !ids.has(firstRow.id)) {
        const order =
          Date.parse(firstRow.created_at) - Date.parse(boundary.created_at)
        if (order > 0) return prependNew(signal, 'page')
        if (order === 0) {
          const check = await doQuery(
            { offset: position.offset - 1, limit: 1 },
            signal,
            'page',
          )
          if (!check || anyAborted(signal) || position !== next) return false
          if (check.assets[0]?.id !== boundary.id)
            return prependNew(signal, 'page')
        }
      }
    }
    const additions = page.assets.filter(({ id }) => {
      if (ids.has(id) || deleted.has(id)) return false
      ids.add(id)
      return true
    })
    const more = advance(position, page, additions.length, limit)
    if (!requiresRangeCheck && page.has_more && !more && !additions.length)
      return stopPaging()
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

  async function prependNew(signal: AbortSignal, kind: 'page' | 'refresh') {
    ordinaryPage = undefined
    const boundary = items.value[0]
    const newest = Date.parse(boundary.created_at)
    const known = new Set(items.value.map(({ id }) => id))
    const additions = new Map<string, AssetItem>()
    let pending = state.value.pendingHead
    const pendingStart = pending?.additions[0]?.id
    const recovering = kind === 'page' && !pending
    let anchor: string | undefined
    let head = start()
    for (let i = 0; i < MAX_PAGES; i++) {
      const limit = i ? pageSize : 10
      const page = await readPage(
        anchor === undefined ? head : { ...head, offset: head.offset - 1 },
        anchor === undefined ? limit : Math.min(MAX_PAGE_SIZE, limit + 1),
        additions,
        signal,
        kind,
      )
      if (!page || signal.aborted) return false
      if (anchor !== undefined) {
        const matches = page.assets[0]?.id === anchor
        anchor = undefined
        if (!matches) {
          if (recovering || i + 1 === MAX_PAGES) return stopPaging()
          additions.clear()
          head = start()
          continue
        }
        if (page.assets.length === 1 && page.has_more && i + 1 < MAX_PAGES)
          continue
      }
      const before = additions.size
      const overlap = page.assets.find((asset) => {
        if (
          known.has(asset.id) ||
          (pending && asset.id === pendingStart) ||
          Date.parse(asset.created_at) < newest
        )
          return true
        additions.set(asset.id, asset)
        return false
      })
      let advanced = true
      if (pending && overlap && overlap.id === pendingStart) {
        for (const asset of pending.additions) additions.set(asset.id, asset)
        head = {
          ...pending.head,
          offset: additions.size,
          seen: new Set(pending.head.seen),
        }
        if (head.after === undefined) anchor = pending.additions.at(-1)?.id
        pending = undefined
      } else if (overlap?.id === boundary.id) {
        break
      } else if (!page.has_more && page.byOffset) {
        return refreshRange(signal, kind)
      } else if (overlap) {
        return stopPaging()
      } else {
        advanced = advance(head, page, additions.size - before)
        if (recovering && head.after === undefined && page.assets.length > 1)
          anchor = page.assets.at(-1)?.id
      }
      if (!advanced || i + 1 === MAX_PAGES) {
        if (!additions.size) return stopPaging()
        const rows = [...additions.values()]
        const hasCursor = advanced && head.after !== undefined
        state.value = {
          ...state.value,
          pendingHead: {
            head: hasCursor ? head : start(),
            additions: hasCursor ? rows : rows.slice(0, before),
            preview: !advanced && additions.size > before ? rows : undefined,
          },
          autoLoad: advanced ? undefined : 'stopped',
        }
        return advanced
      }
    }
    if (!additions.size && kind === 'page' && !pending) return stopPaging()
    if (!additions.size && !state.value.autoLoad && !pending) return false
    if (next) next.offset += additions.size
    state.value = {
      pagination: state.value.pagination,
      items: additions.size
        ? [...additions.values(), ...items.value]
        : items.value,
    }
    return additions.size > 0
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
    while (!anyAborted(active) && retry === generation.retry) {
      const pending = pages
      await pending.ready
      if (active.aborted) return
      if (pending !== pages) continue
      const queuedGeneration = generation[kind]
      await enqueue(
        `${kind}:${queuedGeneration}:${retry}:${pending.version}`,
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
            if (items.value.length) await prependNew(signal, 'refresh')
            else await refreshRange(signal, 'refresh')
            return
          }
          await refreshRange(signal, kind)
        },
      )
      if (pending === pages) return
      if (kind === 'refresh' && generation.refresh !== queuedGeneration) return
    }
  }

  function applyDeletions(previous: ListState, ids?: Set<string>): ListState {
    if (!ids?.size) return previous
    if (previous.pendingHead?.preview) {
      next = undefined
      return {
        items: [...previous.pendingHead.preview, ...previous.items].filter(
          ({ id }) => !ids.has(id),
        ),
        pagination: 'recheck',
      }
    }
    if (previous.pendingHead) previous = { ...previous, pendingHead: undefined }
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
        if (anyAborted(signal)) return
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
    } else {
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
    if (anyAborted(signal, active)) return
    const query = {
      ...BASE_PARAMS,
      ...params,
      ...overrideParams,
      ...cappedTotalParams(),
    }
    const url = `/assets?${encodeParams(query)}`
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
      if (isAbortError(e) || anyAborted(active, signal)) return
      onError('asset fetch failed', e)
      pause()
      return
    }
    if (anyAborted(active)) return
    if (!resp.ok) {
      if (signal.aborted) return
      onError('asset request failed', resp)
      if (resp.status === 429 || resp.status >= 500) pause(resp)
      else if (kind === 'page' && !active.aborted) stopPaging()
      return
    }

    let jsonresp: unknown
    try {
      jsonresp = await awaitWithAbort(resp.json(), active)
    } catch (e) {
      if (isAbortError(e) || anyAborted(active, signal)) return
      onError('failed to decode asset json response', e)
      if (!(e instanceof SyntaxError)) pause()
      else if (kind === 'page' && !active.aborted) stopPaging()
      return
    }
    if (anyAborted(active)) return
    const parseResult = assetResponseSchema.safeParse(jsonresp)
    if (!parseResult.success) {
      if (signal.aborted) return
      onError('Failed to parse asset response', fromZodError(parseResult.error))
      if (kind === 'page' && !active.aborted) stopPaging()
      return
    }
    return { ...parseResult.data, byOffset: query.after === undefined }
  }

  void loadMore()
  return {
    dispose,
    hasMore,
    invalidate,
    isComplete,
    isLoading,
    items: visibleItems,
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
