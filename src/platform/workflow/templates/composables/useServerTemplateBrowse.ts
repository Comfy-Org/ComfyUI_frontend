import { debounce } from 'es-toolkit/compat'
import { isEqual } from 'es-toolkit'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import type {
  NavGroupData,
  NavItemData,
} from '@comfyorg/design-system/lib/navigation/types'
import type { TemplateTypeFilter } from '@comfyorg/api-client/templateTypes'
import type { TemplateSortMode } from '@comfyorg/shared-frontend-utils/templateFilters'
import { i18n } from '@/i18n'
import { useTemplateQuery } from '@/platform/workflow/templates/composables/useTemplateQuery'
import type { TemplateQuery } from '@/platform/workflow/templates/composables/useTemplateQuery'
import { toCatalogLocale } from '@/platform/workflow/templates/repositories/catalogTemplateSource'
import type { CatalogTemplatesPage } from '@/platform/workflow/templates/repositories/catalogTemplateSource'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { toCatalogTemplateInfo } from '@/platform/workflow/templates/utils/catalogTemplateInfo'
import { virtualNavItem } from '@/platform/workflow/templates/utils/virtualNavItems'
import { getCategoryIcon } from '@/utils/categoryUtil'
import { isExtensionCategoryKey } from '@comfyorg/shared-frontend-utils/templateCategories'

type FacetCategory = NonNullable<
  CatalogTemplatesPage['facets']
>['categories'][number]

function serverSort(sort: TemplateSortMode): TemplateQuery['sort'] {
  if (sort === 'model-size-low-to-high') return 'size'
  if (sort === 'vram-low-to-high') return 'default'
  return sort
}

function navFromFacets(
  categories: FacetCategory[],
): (NavItemData | NavGroupData)[] {
  const items: (NavItemData | NavGroupData)[] = []
  const groups = new Map<string, NavGroupData>()
  for (const category of categories) {
    const item = virtualNavItem(category.key) ?? {
      id: category.key,
      label: category.title ?? category.key,
      icon: category.icon ?? getCategoryIcon(category.type ?? 'default'),
    }
    if (!category.group) {
      items.push(item)
      continue
    }
    const group: NavGroupData = groups.get(category.group.key) ?? {
      title: category.group.title,
      items: [],
    }
    if (!groups.has(category.group.key)) {
      groups.set(category.group.key, group)
      items.push(group)
    }
    group.items.push(item)
  }
  return items
}

const TELEMETRY_SETTLE_MS = 500

export interface CatalogAnswer {
  q: string
  models: string[]
  tags: string[]
  runsOn: string[]
  sort: TemplateSortMode
  total: number
  scopeTotal: number
  searchChanged: boolean
}

interface ListedValues {
  scope: { category: string; isApp?: boolean }
  models: string[]
  tags: string[]
}

/** The Templates dialog's cards, sidebar and filter menus from the catalog, or undefined when the session uses the static list. */
export function useServerTemplateBrowse(
  input: {
    navItem: Ref<string | null>
    type: Ref<TemplateTypeFilter>
    search: Ref<string>
    models: Ref<string[]>
    tags: Ref<string[]>
    runsOn: Ref<string[]>
    sort: Ref<TemplateSortMode>
  },
  telemetry: {
    onAnswer?: (answer: CatalogAnswer) => void
    onUnansweredFallback?: (pending: { searchChanged: boolean }) => void
  } = {},
) {
  const store = useWorkflowTemplatesStore()
  const extensionSelected = computed(() =>
    isExtensionCategoryKey(input.navItem.value ?? ''),
  )
  const scope = computed(() => ({
    category: input.navItem.value ?? 'all',
    isApp: input.type.value === 'all' ? undefined : input.type.value === 'apps',
  }))
  const listed = shallowRef<ListedValues>()

  function inScope(selected: string[], key: 'models' | 'tags') {
    const known = listed.value
    if (!known || !isEqual(known.scope, scope.value)) return selected
    return selected.filter((value) => known[key].includes(value))
  }

  const filters = computed<Omit<TemplateQuery, 'q'>>(() => ({
    ...scope.value,
    models: inScope(input.models.value, 'models'),
    tags: inScope(input.tags.value, 'tags'),
    runsOn: input.runsOn.value,
    sort: serverSort(input.sort.value),
  }))
  const locale = computed(() => toCatalogLocale(i18n.global.locale.value))
  const { state, loadMore } = useTemplateQuery(
    filters,
    input.search,
    locale,
    extensionSelected,
  )

  const page = computed(() => {
    const current = state.value
    if (current.mode === 'browser') return undefined
    return current.status === 'loading' ? current.shown : current.page
  })

  watch(state, (current) => {
    if (current.mode !== 'server' || current.status !== 'ready') return
    const facets = current.page.facets
    if (!facets) return
    listed.value = {
      scope: { category: current.query.category, isApp: current.query.isApp },
      models: facets.models.map(({ value }) => value),
      tags: facets.tags.map(({ value }) => value),
    }
  })

  watch(page, (shown) => {
    if (!shown) return
    store.rememberCatalogTemplates(shown.items, shown.snapshotIds)
    if (shown.logoUrls) store.setCatalogLogoUrls(shown.logoUrls)
  })

  const currentQuery = computed<TemplateQuery>(() => ({
    ...filters.value,
    q: input.search.value.trim(),
  }))
  const telemetryInputs = computed(() => ({
    q: input.search.value.trim(),
    models: input.models.value,
    tags: input.tags.value,
    runsOn: input.runsOn.value,
    sort: input.sort.value,
  }))
  let unreported: { searchChanged: boolean } | undefined
  let settled = false
  const settle = debounce(() => {
    settled = true
    reportIfAnswered()
  }, TELEMETRY_SETTLE_MS)

  function reportIfAnswered() {
    const current = state.value
    if (!settled || !unreported) return
    if (current.mode !== 'server' || current.status !== 'ready') return
    if (!isEqual(current.query, currentQuery.value)) return
    const { searchChanged } = unreported
    unreported = undefined
    settled = false
    telemetry.onAnswer?.({
      ...telemetryInputs.value,
      total: current.page.total,
      scopeTotal: current.page.scopeTotal ?? current.page.total,
      searchChanged,
    })
  }

  watch(telemetryInputs, (next, previous) => {
    if (isEqual(next, previous)) return
    unreported = {
      searchChanged:
        unreported?.searchChanged === true || next.q !== previous.q,
    }
    settled = false
    settle()
  })
  watch(state, reportIfAnswered)
  onScopeDispose(() => settle.cancel())

  watch(
    () => state.value.mode,
    (mode) => {
      if (mode !== 'browser') return
      void store.loadStaticTemplates()
      const pending = settled ? unreported : undefined
      unreported = undefined
      if (pending) telemetry.onUnansweredFallback?.(pending)
    },
  )

  const fellBack = computed(
    () => state.value.mode === 'browser' && state.value.reason !== 'flag_off',
  )

  const navItems = computed(() => {
    if (state.value.mode === 'browser') return undefined
    const categories = page.value?.facets?.categories ?? []
    const extensions = store.extensionNavGroup
    return [...navFromFacets(categories), ...(extensions ? [extensions] : [])]
  })

  const view = computed(() => {
    const current = state.value
    if (current.mode === 'browser' || extensionSelected.value) return undefined
    const shown = page.value
    const facets = shown?.facets
    return {
      firstLoad: current.status === 'loading' && !shown,
      refreshing: current.status === 'loading' && !!shown,
      loadingMore: current.status === 'loading_more',
      hasMore: current.status !== 'loading' && !!shown?.nextCursor,
      templates: (shown?.items ?? []).map(toCatalogTemplateInfo),
      total: shown?.total ?? 0,
      scopeTotal: shown?.scopeTotal ?? shown?.total ?? 0,
      models: facets?.models.map(({ value }) => value) ?? [],
      tags: facets?.tags.map(({ value }) => value) ?? [],
      runsOn: facets?.runs_on.map(({ value }) => value) ?? [],
    }
  })

  return { view, navItems, loadMore, fellBack }
}
