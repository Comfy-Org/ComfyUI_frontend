import { computed, watch } from 'vue'
import type { Ref } from 'vue'

import type {
  NavGroupData,
  NavItemData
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
import { trackSearchQuery } from '@/platform/telemetry/searchQuery/useSearchQueryTracking'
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
  categories: FacetCategory[]
): (NavItemData | NavGroupData)[] {
  const items: (NavItemData | NavGroupData)[] = []
  const groups = new Map<string, NavGroupData>()
  for (const category of categories) {
    const item = virtualNavItem(category.key) ?? {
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
  const extensionSelected = computed(() =>
    isExtensionCategoryKey(input.navItem.value ?? '')
  )
  const filters = computed<Omit<TemplateQuery, 'q'>>((previous) =>
    extensionSelected.value && previous
      ? previous
      : {
          category: input.navItem.value ?? 'all',
          isApp:
            input.type.value === 'all'
              ? undefined
              : input.type.value === 'apps',
          models: input.models.value,
          tags: input.tags.value,
          runsOn: input.runsOn.value,
          sort: serverSort(input.sort.value)
        }
  )
  const locale = computed(() => toCatalogLocale(i18n.global.locale.value))
  const search = computed<string>((previous) =>
    extensionSelected.value && previous !== undefined
      ? previous
      : input.search.value
  )
  const { state, loadMore } = useTemplateQuery(filters, search, locale)

  const page = computed(() => {
    const current = state.value
    if (current.mode === 'browser') return undefined
    return current.status === 'loading' ? current.shown : current.page
  })

  watch(state, (current, previous) => {
    if (
      current.mode === 'server' &&
      current.status === 'ready' &&
      previous?.mode === 'server' &&
      previous.status === 'loading' &&
      current.query.q
    )
      trackSearchQuery('templates', current.query.q, current.page.total)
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
      runsOn: facets?.runs_on.map(({ value }) => value) ?? []
    }
  })

  return { view, navItems, loadMore }
}
