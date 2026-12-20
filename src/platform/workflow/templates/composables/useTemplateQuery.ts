import { refDebounced } from '@vueuse/core'
import { isEqual } from 'es-toolkit'
import {
  computed,
  onScopeDispose,
  ref,
  shallowReadonly,
  shallowRef,
  watch,
} from 'vue'
import type { Ref } from 'vue'

import { useSystemStatsStore } from '@/stores/systemStatsStore'
import { useCatalogTemplateSource } from '@/platform/workflow/templates/composables/useCatalogTemplateSource'
import {
  catalogDistribution,
  fetchCatalogTemplatePage,
  isSendableSearch,
} from '@/platform/workflow/templates/repositories/catalogTemplateSource'
import type {
  CatalogFetchFailure,
  CatalogLocale,
  CatalogTemplateQuery,
  CatalogTemplatesPage,
} from '@/platform/workflow/templates/repositories/catalogTemplateSource'

const SEARCH_DEBOUNCE_MS = 250
const PAGE_SIZE = 24
const MAX_PAGES_WITHOUT_NEW_TEMPLATES = 5

export interface TemplateQuery {
  q: string
  category: string
  isApp?: boolean
  models: string[]
  tags: string[]
  runsOn: string[]
  sort: NonNullable<CatalogTemplateQuery['sort']>
}

export interface TemplatePage {
  snapshotIds?: Readonly<Record<string, string>>
  items: CatalogTemplatesPage['items']
  total: number
  scopeTotal?: number
  nextCursor?: string
  facets?: CatalogTemplatesPage['facets']
  logoUrls?: CatalogTemplatesPage['logoUrls']
}

type FallbackReason =
  | 'flag_off'
  | 'fallback_elsewhere'
  | Exclude<CatalogFetchFailure['reason'], 'aborted'>
  | 'empty'

export type TemplateQueryState =
  | {
      mode: 'server'
      status: 'loading'
      query: TemplateQuery
      shown?: TemplatePage
    }
  | {
      mode: 'server'
      status: 'ready'
      query: TemplateQuery
      page: TemplatePage
    }
  | {
      mode: 'server'
      status: 'loading_more'
      query: TemplateQuery
      page: TemplatePage
    }
  | {
      mode: 'browser'
      reason: FallbackReason
      httpStatus?: number
      retryAfterMs?: number
    }

export type TemplateQueryEvent =
  | { type: 'query'; query: TemplateQuery }
  | { type: 'answer'; query: TemplateQuery; page: CatalogTemplatesPage }
  | { type: 'unsendable'; query: TemplateQuery; sameScope: boolean }
  | { type: 'load_more' }
  | { type: 'more_answer'; query: TemplateQuery; page: CatalogTemplatesPage }
  | {
      type: 'failed'
      reason: Exclude<FallbackReason, 'flag_off' | 'fallback_elsewhere'>
      httpStatus?: number
      retryAfterMs?: number
    }

function isUnfiltered(query: TemplateQuery): boolean {
  return (
    !query.q.trim() &&
    (query.category === 'all' || query.category === 'popular') &&
    query.isApp === undefined &&
    query.models.length === 0 &&
    query.tags.length === 0 &&
    query.runsOn.length === 0
  )
}

function shownPage(state: TemplateQueryState): TemplatePage | undefined {
  if (state.mode === 'browser') return undefined
  return state.status === 'loading' ? state.shown : state.page
}

function emptyPage(
  state: TemplateQueryState,
  keepScope: boolean,
): TemplatePage {
  const scope = keepScope ? shownPage(state) : undefined
  return { ...scope, items: [], total: 0, nextCursor: undefined }
}

function snapshotIdsOf(
  answer: CatalogTemplatesPage,
): Readonly<Record<string, string>> {
  const snapshotId = answer.snapshot_id
  if (!snapshotId) return {}
  return Object.fromEntries(answer.items.map(({ name }) => [name, snapshotId]))
}

function toPage(answer: CatalogTemplatesPage): TemplatePage {
  return {
    snapshotIds: snapshotIdsOf(answer),
    items: answer.items,
    total: answer.total,
    scopeTotal: answer.scope_total,
    nextCursor: answer.next_cursor,
    facets: answer.facets,
    logoUrls: answer.logoUrls,
  }
}

/** The next query state for one event. Browser mode is final for the page session. */
export function nextTemplateQueryState(
  state: TemplateQueryState,
  event: TemplateQueryEvent,
): TemplateQueryState {
  if (state.mode === 'browser') return state
  switch (event.type) {
    case 'query':
      return {
        mode: 'server',
        status: 'loading',
        query: event.query,
        shown: shownPage(state),
      }
    case 'answer':
      if (state.status !== 'loading' || event.query !== state.query)
        return state
      if (event.page.items.length === 0 && isUnfiltered(event.query))
        return { mode: 'browser', reason: 'empty' }
      return {
        mode: 'server',
        status: 'ready',
        query: state.query,
        page: toPage(event.page),
      }
    case 'unsendable':
      return {
        mode: 'server',
        status: 'ready',
        query: event.query,
        page: emptyPage(state, event.sameScope),
      }
    case 'load_more':
      return state.status === 'ready' && state.page.nextCursor
        ? { ...state, status: 'loading_more' }
        : state
    case 'more_answer': {
      if (state.status !== 'loading_more' || event.query !== state.query)
        return state
      const shownNames = new Set(state.page.items.map(({ name }) => name))
      const added = event.page.items.filter(({ name }) => !shownNames.has(name))
      return {
        mode: 'server',
        status: 'ready',
        query: state.query,
        page: {
          ...state.page,
          snapshotIds: {
            ...snapshotIdsOf({ ...event.page, items: added }),
            ...state.page.snapshotIds,
          },
          items: [...state.page.items, ...added],
          nextCursor: event.page.next_cursor,
        },
      }
    }
    case 'failed':
      return {
        mode: 'browser',
        reason: event.reason,
        httpStatus: event.httpStatus,
        retryAfterMs: event.retryAfterMs,
      }
  }
}

function endpointQuery(
  query: TemplateQuery,
  distribution: CatalogTemplateQuery['distribution'],
  cursor?: string,
): CatalogTemplateQuery {
  const q = query.q.trim() || undefined
  return {
    distribution,
    q,
    category: query.category,
    is_app: query.isApp,
    model: query.models,
    tag: query.tags,
    runs_on: query.runsOn,
    sort: query.sort === 'relevance' && !q ? 'default' : query.sort,
    limit: PAGE_SIZE,
    cursor,
  }
}

/** Server query state for the Templates dialog. A failure moves the page session to the static list until the catalog recovers. */
export function useTemplateQuery(
  filters: Ref<Omit<TemplateQuery, 'q'>>,
  searchText: Ref<string>,
  locale: Ref<CatalogLocale>,
  paused: Ref<boolean> = ref(false),
) {
  const source = useCatalogTemplateSource()
  const state = shallowRef<TemplateQueryState>(
    source.resumeCatalog()
      ? {
          mode: 'server',
          status: 'loading',
          query: { ...filters.value, q: '' },
        }
      : { mode: 'browser', reason: 'flag_off' },
  )
  const debouncedSearch = refDebounced(searchText, SEARCH_DEBOUNCE_MS)
  const query = computed<TemplateQuery>(() => ({
    ...filters.value,
    q: debouncedSearch.value.trim(),
  }))
  const distribution = computed(() =>
    catalogDistribution(() => useSystemStatsStore().systemStats?.system.os),
  )
  let controller: AbortController | undefined

  function dispatch(event: TemplateQueryEvent) {
    const before = state.value
    state.value = nextTemplateQueryState(before, event)
    if (before.mode === 'server' && state.value.mode === 'browser') {
      controller?.abort()
      source.fallBackToStatic({
        reason: state.value.reason,
        status: state.value.httpStatus,
        retryAfterMs: state.value.retryAfterMs,
      })
    }
  }

  async function request(
    target: TemplateQuery,
    cursor: string | undefined,
    toEvent: (page: CatalogTemplatesPage) => TemplateQueryEvent,
  ) {
    controller?.abort()
    const current = new AbortController()
    controller = current
    const result = await fetchCatalogTemplatePage(
      endpointQuery(target, distribution.value, cursor),
      locale.value,
      current.signal,
    )
    if (current.signal.aborted) return
    if (result.ok) dispatch(toEvent(result.value))
    else if (result.failure.reason !== 'aborted') {
      const http = result.failure.reason === 'http' ? result.failure : undefined
      dispatch({
        type: 'failed',
        reason: result.failure.reason,
        httpStatus: http?.status,
        retryAfterMs: http?.retryAfterMs,
      })
    }
  }

  let lastRequest:
    | {
        query: TemplateQuery
        locale: CatalogLocale
        distribution: CatalogTemplateQuery['distribution']
      }
    | undefined
  let shownScope: ReturnType<typeof scopeOf> | undefined

  function scopeOf(target: TemplateQuery) {
    return {
      category: target.category,
      isApp: target.isApp,
      locale: locale.value,
    }
  }

  function followFallbackElsewhere() {
    if (state.value.mode === 'browser') return
    controller?.abort()
    state.value = { mode: 'browser', reason: 'fallback_elsewhere' }
  }

  function resumeServerMode() {
    if (state.value.mode !== 'browser') return
    lastRequest = undefined
    shownScope = undefined
    state.value = { mode: 'server', status: 'loading', query: query.value }
    runQuery(query.value)
  }

  function runQuery(target: TemplateQuery) {
    if (paused.value) return
    if (state.value.mode === 'browser') {
      if (!source.resumeCatalog()) return
      state.value = { mode: 'server', status: 'loading', query: target }
      lastRequest = undefined
    }
    if (source.source() !== 'catalog') {
      followFallbackElsewhere()
      return
    }
    const next = {
      query: target,
      locale: locale.value,
      distribution: distribution.value,
    }
    if (isEqual(next, lastRequest)) return
    lastRequest = next
    pagesWithoutNewTemplates = 0
    if (!isSendableSearch(target.q)) {
      controller?.abort()
      const sameScope = isEqual(scopeOf(target), shownScope)
      if (!sameScope) shownScope = undefined
      dispatch({ type: 'unsendable', query: target, sameScope })
      return
    }
    dispatch({ type: 'query', query: target })
    const scope = scopeOf(target)
    void request(target, undefined, (page) => {
      shownScope = scope
      return { type: 'answer', query: target, page }
    })
  }

  let pagesWithoutNewTemplates = 0

  function continuePastRepeats(
    before: TemplatePage,
    query: TemplateQuery,
    sentCursor: string | undefined,
  ) {
    const after = state.value
    if (after.mode !== 'server' || after.status !== 'ready') return
    if (after.query !== query) return
    if (after.page.items.length > before.items.length) {
      pagesWithoutNewTemplates = 0
      return
    }
    if (!after.page.nextCursor) return
    pagesWithoutNewTemplates += 1
    if (
      after.page.nextCursor === sentCursor ||
      pagesWithoutNewTemplates >= MAX_PAGES_WITHOUT_NEW_TEMPLATES
    ) {
      pagesWithoutNewTemplates = 0
      return
    }
    loadMore()
  }

  function loadMore() {
    const before = state.value
    if (paused.value || before.mode !== 'server' || before.status !== 'ready')
      return
    dispatch({ type: 'load_more' })
    if (state.value === before) return
    const sentCursor = before.page.nextCursor
    void request(before.query, sentCursor, (page) => ({
      type: 'more_answer',
      query: before.query,
      page,
    })).then(() => continuePastRepeats(before.page, before.query, sentCursor))
  }

  watch([query, locale, distribution], () => runQuery(query.value), {
    immediate: true,
  })
  watch(
    () => source.source(),
    (current) => {
      if (current === 'catalog') resumeServerMode()
      else followFallbackElsewhere()
    },
  )
  watch(paused, (isPaused) => {
    if (isPaused) {
      controller?.abort()
      lastRequest = undefined
      return
    }
    runQuery(query.value)
  })
  onScopeDispose(() => controller?.abort())

  return { state: shallowReadonly(state), loadMore }
}
