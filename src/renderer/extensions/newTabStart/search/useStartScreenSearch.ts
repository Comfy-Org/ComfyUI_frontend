import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import {
  createTemplateSearchIndex,
  searchTemplates,
} from '@comfyorg/shared-frontend-utils/templateSearch'
import { uniqBy } from 'es-toolkit'
import {
  computed,
  effectScope,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue'
import type { Ref } from 'vue'

import { i18n } from '@/i18n'
import { useCatalogTemplateSource } from '@/platform/workflow/templates/composables/useCatalogTemplateSource'
import { isTemplateVisibleForDistributions } from '@/platform/workflow/templates/composables/useTemplateFiltering'
import { useTemplateQuery } from '@/platform/workflow/templates/composables/useTemplateQuery'
import type { TemplateQuery } from '@/platform/workflow/templates/composables/useTemplateQuery'
import { toCatalogLocale } from '@/platform/workflow/templates/repositories/catalogTemplateSource'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { toCatalogTemplateInfo } from '@/platform/workflow/templates/utils/catalogTemplateInfo'
import { templateDistributions } from '@/platform/workflow/templates/utils/templateDistributions'
import {
  CURATED_TEMPLATE_IDS,
  FALLBACK_TEMPLATE_IDS,
  resolveCuratedTemplates,
} from '@/renderer/extensions/firstRunTour/gettingStarted/tutorialCards'
import { useSystemStatsStore } from '@/stores/systemStatsStore'

import { matchRecentWorkflows } from './recentWorkflows'
import type { RecentRow } from './recentWorkflows'
import type { StartScreenTarget } from './startScreenResults'
import {
  NO_RESULTS,
  RECENT_RESULT_ROWS,
  groupStartScreenResults,
  sameTarget,
} from './startScreenResults'

const LOADING_DELAY_MS = 150
const LOADING_MIN_VISIBLE_MS = 200
const POPULAR_ROWS = 15
const CATALOG_SEARCH_FILTERS: Omit<TemplateQuery, 'q'> = {
  category: 'all',
  isApp: false,
  models: [],
  tags: [],
  runsOn: [],
  sort: 'relevance',
}

/** A loading flag that skips quick loads and, once shown, stays up long enough not to flash. */
export function useSteadyLoading(
  isLoading: Readonly<Ref<boolean>>,
  { delayMs, minVisibleMs }: { delayMs: number; minVisibleMs: number },
): Readonly<Ref<boolean>> {
  const shown = ref(false)
  let shownAt = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  function schedule(callback: () => void, ms: number): void {
    clearTimeout(timer)
    timer = setTimeout(callback, ms)
  }

  watch(
    isLoading,
    (loading) => {
      if (loading) {
        if (shown.value) return clearTimeout(timer)
        schedule(() => {
          shown.value = true
          shownAt = Date.now()
        }, delayMs)
        return
      }
      if (!shown.value) return clearTimeout(timer)
      const remaining = minVisibleMs - (Date.now() - shownAt)
      schedule(() => (shown.value = false), Math.max(remaining, 0))
    },
    { immediate: true },
  )
  onScopeDispose(() => clearTimeout(timer))

  return shown
}

/** One query over the templates index and the Workflows sidebar's path match, grouped. */
export function useStartScreenSearch(
  query: Readonly<Ref<string>>,
  {
    recentRows,
    canAskAgent,
    active,
  }: {
    recentRows: Readonly<Ref<readonly RecentRow[]>>
    canAskAgent: Readonly<Ref<boolean>>
    active: Readonly<Ref<boolean>>
  },
) {
  const templatesStore = useWorkflowTemplatesStore()
  const systemStatsStore = useSystemStatsStore()

  const catalogSource = useCatalogTemplateSource()

  const trimmed = computed(() => query.value.trim())
  const locale = computed(() => i18n.global.locale.value)

  const queryScope = effectScope()
  const templateQuery = shallowRef<ReturnType<typeof useTemplateQuery>>()
  function startTemplateQuery(): void {
    templateQuery.value ??= queryScope.run(() =>
      useTemplateQuery(
        ref(CATALOG_SEARCH_FILTERS),
        query,
        computed(() => toCatalogLocale(locale.value)),
        computed(() => !active.value || trimmed.value === ''),
      ),
    )
  }

  const isFetchingCatalog = ref(false)
  let popularLocale: string | undefined

  async function fetchCatalog(): Promise<void> {
    const requestedLocale = locale.value
    isFetchingCatalog.value = true
    try {
      if (!templatesStore.isLoaded) await templatesStore.loadWorkflowTemplates()
      await templatesStore.resolveTemplatesByName([
        ...CURATED_TEMPLATE_IDS,
        ...FALLBACK_TEMPLATE_IDS,
      ])
      await templatesStore.resolvePopularTemplates(POPULAR_ROWS)
      if (catalogSource.source() === 'catalog') popularLocale = requestedLocale
      startTemplateQuery()
    } finally {
      isFetchingCatalog.value = false
    }
  }

  watch(
    [active, locale],
    () => {
      if (!active.value || isFetchingCatalog.value) return
      const needsPopular = () =>
        catalogSource.source() === 'catalog' && popularLocale !== locale.value
      if (!templatesStore.isLoaded || needsPopular()) void fetchCatalog()
      else startTemplateQuery()
    },
    { immediate: true },
  )

  const searchState = computed(() => templateQuery.value?.state.value)
  watch(searchState, (state, previous) => {
    if (state?.mode === 'server' && state.status === 'ready')
      templatesStore.rememberCatalogTemplates(
        state.page.items,
        state.page.snapshotIds,
      )
    if (state?.mode === 'browser' && previous?.mode === 'server')
      void templatesStore.loadStaticTemplates()
  })

  const catalogAnswer = computed(() => {
    const state = searchState.value
    return state?.mode === 'server' &&
      state.status === 'ready' &&
      state.query.q === trimmed.value
      ? state.page
      : undefined
  })
  const isAwaitingAnswer = computed(
    () =>
      templatesStore.loadingStaticTemplates ||
      (searchState.value?.mode === 'server' && !catalogAnswer.value),
  )

  const isSlowFetch = useSteadyLoading(isFetchingCatalog, {
    delayMs: LOADING_DELAY_MS,
    minVisibleMs: LOADING_MIN_VISIBLE_MS,
  })
  const isPending: Readonly<Ref<boolean>> = computed(
    () => isSlowFetch.value || (trimmed.value !== '' && isAwaitingAnswer.value),
  )
  const isShown = computed(
    () => trimmed.value !== '' && (isPending.value || !isFetchingCatalog.value),
  )

  const openable = computed(() => {
    const distributions = templateDistributions(
      () => systemStatsStore.systemStats?.system.os,
    )
    const canOpen = (template: TemplateInfo) =>
      !template.isApp &&
      isTemplateVisibleForDistributions(template, distributions)
    return {
      canOpen,
      templates: templatesStore.enhancedTemplates.filter(canOpen),
    }
  })

  const popular = computed<TemplateInfo[]>(() =>
    resolveCuratedTemplates(
      {
        getTemplateByName: (name) => {
          const template = templatesStore.getTemplateByName(name)
          return template && openable.value.canOpen(template)
            ? template
            : undefined
        },
        enhancedTemplates: [
          ...templatesStore.catalogTemplateList.filter(openable.value.canOpen),
          ...openable.value.templates,
        ],
      },
      POPULAR_ROWS,
    ),
  )

  const searchIndex = computed(() =>
    createTemplateSearchIndex(openable.value.templates),
  )

  const matchedTemplates = computed<TemplateInfo[]>(() => {
    const catalogMatches = (catalogAnswer.value?.items ?? [])
      .map(toCatalogTemplateInfo)
      .filter(openable.value.canOpen)
    const localMatches = searchTemplates(searchIndex.value, trimmed.value, {
      everyTerm: true,
    })
      .map((name) => templatesStore.getTemplateByName(name))
      .filter((template) => template !== undefined)
    return uniqBy([...catalogMatches, ...localMatches], ({ name }) => name)
  })

  const results = computed(() => {
    if (!trimmed.value || isFetchingCatalog.value || isAwaitingAnswer.value)
      return NO_RESULTS
    return groupStartScreenResults({
      recent: matchRecentWorkflows(
        recentRows.value,
        trimmed.value,
        RECENT_RESULT_ROWS,
      ),
      templates: matchedTemplates.value,
      canAskAgent: canAskAgent.value,
    })
  })

  const activeIndex = ref(0)
  watch(results, () => (activeIndex.value = 0))
  const activeTarget = computed<StartScreenTarget | null>(
    () => results.value.targets.at(activeIndex.value) ?? null,
  )

  function move(step: 1 | -1): void {
    const count = results.value.targets.length
    if (count === 0) return
    activeIndex.value = (activeIndex.value + step + count) % count
  }

  function highlight(target: StartScreenTarget): void {
    const index = results.value.targets.findIndex((t) => sameTarget(target, t))
    if (index >= 0) activeIndex.value = index
  }

  return {
    popular,
    results,
    isPending,
    isShown,
    activeTarget,
    move,
    highlight,
  }
}
