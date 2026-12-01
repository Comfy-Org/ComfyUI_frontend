import { computed, watch } from 'vue'
import type { Ref } from 'vue'

import type {
  NavGroupData,
  NavItemData
} from '@comfyorg/design-system/lib/navigation/types'
import type { TemplateTypeFilter } from '@comfyorg/api-client/templateTypes'
import type { TemplateSortMode } from '@comfyorg/shared-frontend-utils/templateFilters'
import { i18n, st } from '@/i18n'
import { useTemplateQuery } from '@/platform/workflow/templates/composables/useTemplateQuery'
import type { TemplateQuery } from '@/platform/workflow/templates/composables/useTemplateQuery'
import { toCatalogLocale } from '@/platform/workflow/templates/repositories/catalogTemplateSource'
import type { CatalogTemplatesPage } from '@/platform/workflow/templates/repositories/catalogTemplateSource'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { toCatalogTemplateInfo } from '@/platform/workflow/templates/utils/catalogTemplateInfo'
import { getCategoryIcon } from '@/utils/categoryUtil'

type FacetCategory = NonNullable<
  CatalogTemplatesPage['facets']
>['categories'][number]

const SERVER_SORT: Record<TemplateSortMode, TemplateQuery['sort']> = {
  recommended: 'recommended',
  popular: 'popular',
  alphabetical: 'alphabetical',
  newest: 'newest',
  'model-size-low-to-high': 'size',
  'vram-low-to-high': 'default',
  relevance: 'relevance'
}

const IS_APP: Record<TemplateTypeFilter, boolean | undefined> = {
  all: undefined,
  apps: true,
  nodeGraph: false
}

function virtualItem(key: string): NavItemData | undefined {
  if (key === 'all')
    return {
      id: key,
      label: st('templateWorkflows.category.All', 'All Templates'),
      icon: getCategoryIcon('all')
    }
  if (key === 'popular')
    return {
      id: key,
      label: st('templateWorkflows.category.Popular', 'Popular'),
      icon: 'icon-[lucide--flame]'
    }
  if (key === 'partner-nodes')
    return {
      id: key,
      label: st('templateWorkflows.category.Partner Nodes', 'Partner Nodes'),
      icon: 'icon-[lucide--handshake]'
    }
  return undefined
}

function navFromFacets(
  categories: FacetCategory[]
): (NavItemData | NavGroupData)[] {
  const items: (NavItemData | NavGroupData)[] = []
  const groups = new Map<string, NavGroupData>()
  for (const category of categories) {
    const item = virtualItem(category.key) ?? {
      id: category.key,
      label: category.title ?? category.key,
      icon: category.icon ?? getCategoryIcon(category.type ?? 'default')
    }
    if (!category.group) {
      items.push(item)
      continue
    }
    const group: NavGroupData = groups.get(category.group.key) ?? {
      title: category.group.title,
      items: []
    }
    if (!groups.has(category.group.key)) {
      groups.set(category.group.key, group)
      items.push(group)
    }
    group.items.push(item)
  }
  return items
}

/** The Templates dialog's cards, sidebar and filter menus from the catalog, or undefined when the session uses the static list. */
export function useServerTemplateBrowse(input: {
  navItem: Ref<string | null>
  type: Ref<TemplateTypeFilter>
  search: Ref<string>
  models: Ref<string[]>
  tags: Ref<string[]>
  runsOn: Ref<string[]>
  sort: Ref<TemplateSortMode>
}) {
  const store = useWorkflowTemplatesStore()
  const filters = computed<Omit<TemplateQuery, 'q'>>(() => ({
    category: input.navItem.value ?? 'all',
    isApp: IS_APP[input.type.value],
    models: input.models.value,
    tags: input.tags.value,
    runsOn: input.runsOn.value,
    sort: SERVER_SORT[input.sort.value]
  }))
  const locale = computed(() => toCatalogLocale(i18n.global.locale.value))
  const { state, loadMore } = useTemplateQuery(filters, input.search, locale)

  const page = computed(() => {
    const current = state.value
    if (current.mode === 'browser') return undefined
    return current.status === 'loading' ? current.shown : current.page
  })

  watch(page, (shown) => {
    if (!shown) return
    store.rememberCatalogTemplates(shown.items)
    if (shown.logoUrls) store.setCatalogLogoUrls(shown.logoUrls)
  })

  watch(
    () => state.value.mode,
    (mode) => {
      if (mode === 'browser') void store.loadStaticTemplates()
    }
  )

  const view = computed(() => {
    const current = state.value
    if (current.mode === 'browser') return undefined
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
      navItems: facets ? navFromFacets(facets.categories) : [],
      models: facets?.models.map(({ value }) => value) ?? [],
      tags: facets?.tags.map(({ value }) => value) ?? [],
      runsOn: facets?.runs_on.map(({ value }) => value) ?? []
    }
  })

  return { view, loadMore }
}
