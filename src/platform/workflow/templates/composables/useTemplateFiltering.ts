import { watchDebounced } from '@vueuse/core'
import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'

import {
  createTemplateSearchIndex,
  searchTemplates
} from '@comfyorg/shared-frontend-utils/templateSearch'
import {
  RUNS_ON_COMFYUI,
  RUNS_ON_EXTERNAL_API,
  filterByAnySelected,
  filterByRunsOn,
  isTemplateVisibleForDistributions,
  largestUsage,
  sortTemplates
} from '@comfyorg/shared-frontend-utils/templateFilters'
import type {
  TemplateBrowseSort,
  TemplateSortMode
} from '@comfyorg/shared-frontend-utils/templateFilters'
import { TEMPLATES_DEFAULT_SORT } from '@/platform/settings/constants/templates'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useTelemetry } from '@comfyorg/telemetry'
import {
  trackSearchQuery,
  useSearchQueryTracking
} from '@/platform/telemetry/searchQuery/useSearchQueryTracking'
import { TemplateIncludeOnDistributionEnum } from '@comfyorg/api-client/templateTypes'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useSystemStatsStore } from '@/stores/systemStatsStore'
import { useTemplateRankingStore } from '@/platform/workflow/templates/stores/templateRankingStore'
import { debounce } from 'es-toolkit/compat'
import type { CatalogAnswer } from '@/platform/workflow/templates/composables/useServerTemplateBrowse'

export type LocalTelemetryMode = 'send' | 'skip' | 'hold'

const SEARCH_DEFAULT_SORT: TemplateSortMode = 'popular'

export { isTemplateVisibleForDistributions }

/** The distributions whose templates this build can open. */
export function templateDistributions(
  readOs: () => string | undefined
): TemplateIncludeOnDistributionEnum[] {
  switch (__DISTRIBUTION__) {
    case 'cloud':
      return [TemplateIncludeOnDistributionEnum.Cloud]
    case 'localhost':
      return [TemplateIncludeOnDistributionEnum.Local]
    case 'desktop':
    default:
      if (readOs() === 'darwin') {
        return [
          TemplateIncludeOnDistributionEnum.Desktop,
          TemplateIncludeOnDistributionEnum.Mac
        ]
      }
      return [
        TemplateIncludeOnDistributionEnum.Desktop,
        TemplateIncludeOnDistributionEnum.Windows
      ]
  }
}
export function useTemplateFiltering<T extends TemplateInfo>(
  templates: Ref<T[]> | T[],
  options: { telemetryMode?: () => LocalTelemetryMode } = {}
) {
  const settingStore = useSettingStore()
  const systemStatsStore = useSystemStatsStore()
  const rankingStore = useTemplateRankingStore()

  const searchQuery = ref('')
  const selectedModels = ref<string[]>(
    settingStore.get('Comfy.Templates.SelectedModels')
  )
  const selectedUseCases = ref<string[]>(
    settingStore.get('Comfy.Templates.SelectedUseCases')
  )
  const selectedRunsOn = ref<string[]>(
    settingStore.get('Comfy.Templates.SelectedRunsOn')
  )
  const sortBy = ref<TemplateBrowseSort>(
    settingStore.get('Comfy.Templates.SortBy')
  )

  const templatesArray = computed(() => {
    const templateData = 'value' in templates ? templates.value : templates
    return Array.isArray(templateData) ? templateData : []
  })

  const distributions = computed(() =>
    templateDistributions(() => systemStatsStore.systemStats?.system.os)
  )

  const visibleTemplates = computed(() => {
    return templatesArray.value.filter((t) =>
      isTemplateVisibleForDistributions(t, distributions.value)
    )
  })

  const searchIndex = computed(() =>
    createTemplateSearchIndex(visibleTemplates.value)
  )

  const availableModels = computed(() => {
    const modelSet = new Set<string>()
    visibleTemplates.value.forEach((template) => {
      if (Array.isArray(template.models)) {
        template.models.forEach((model) => modelSet.add(model))
      }
    })
    return Array.from(modelSet).sort()
  })

  const availableUseCases = computed(() => {
    const tagSet = new Set<string>()
    visibleTemplates.value.forEach((template) => {
      if (template.tags && Array.isArray(template.tags)) {
        template.tags.forEach((tag) => tagSet.add(tag))
      }
    })
    return Array.from(tagSet).sort()
  })

  const availableRunsOn = computed(() => [
    RUNS_ON_COMFYUI,
    RUNS_ON_EXTERNAL_API
  ])

  const activeModels = computed(() =>
    selectedModels.value.filter((model) =>
      availableModels.value.includes(model)
    )
  )

  const activeUseCases = computed(() =>
    selectedUseCases.value.filter((useCase) =>
      availableUseCases.value.includes(useCase)
    )
  )

  const inactiveModels = computed(() =>
    selectedModels.value.filter(
      (model) => !availableModels.value.includes(model)
    )
  )

  const inactiveUseCases = computed(() =>
    selectedUseCases.value.filter(
      (useCase) => !availableUseCases.value.includes(useCase)
    )
  )

  const hasActiveQuery = computed(() => searchQuery.value.trim().length > 0)
  const searchSort = ref<TemplateSortMode>(SEARCH_DEFAULT_SORT)
  watch(hasActiveQuery, (searching) => {
    if (searching) searchSort.value = SEARCH_DEFAULT_SORT
  })
  const categorySort = ref<TemplateBrowseSort | null>(null)
  const activeSort = computed(() =>
    hasActiveQuery.value
      ? searchSort.value
      : (categorySort.value ?? sortBy.value)
  )

  const sortSelection = computed<TemplateSortMode>({
    get: () => activeSort.value,
    set: (value) => {
      if (value === 'relevance' || hasActiveQuery.value) {
        searchSort.value = value
        return
      }
      categorySort.value = null
      sortBy.value = value
    }
  })

  const filteredBySearch = computed(() => {
    if (!hasActiveQuery.value) {
      return visibleTemplates.value
    }

    const templatesByName = new Map(
      visibleTemplates.value.map((template) => [template.name, template])
    )
    return searchTemplates(searchIndex.value, searchQuery.value)
      .map((name) => templatesByName.get(name))
      .filter((template): template is T => template !== undefined)
  })

  const filteredByModels = computed(() =>
    filterByAnySelected(
      filteredBySearch.value,
      activeModels.value,
      (template) => template.models
    )
  )

  const filteredByUseCases = computed(() =>
    filterByAnySelected(
      filteredByModels.value,
      activeUseCases.value,
      (template) => template.tags
    )
  )

  const filteredByRunsOn = computed(() =>
    filterByRunsOn(filteredByUseCases.value, selectedRunsOn.value)
  )

  watch(
    filteredByRunsOn,
    (templates) => {
      rankingStore.largestUsageScore = largestUsage(templates)
    },
    { immediate: true }
  )

  const sortedTemplates = computed(() =>
    sortTemplates(filteredByRunsOn.value, activeSort.value, (template) =>
      rankingStore.computeDefaultScore(
        template.date,
        template.searchRank,
        template.usage
      )
    )
  )

  const filteredTemplates = computed(() => sortedTemplates.value)

  const resetFilters = () => {
    searchQuery.value = ''
    selectedModels.value = []
    selectedUseCases.value = []
    selectedRunsOn.value = []
    sortBy.value = TEMPLATES_DEFAULT_SORT
    searchSort.value = SEARCH_DEFAULT_SORT
  }

  const removeModelFilter = (model: string) => {
    selectedModels.value = selectedModels.value.filter((m) => m !== model)
  }

  const removeUseCaseFilter = (tag: string) => {
    selectedUseCases.value = selectedUseCases.value.filter((t) => t !== tag)
  }

  const removeRunsOnFilter = (runsOn: string) => {
    selectedRunsOn.value = selectedRunsOn.value.filter((r) => r !== runsOn)
  }

  const filteredCount = computed(() => filteredTemplates.value.length)
  const totalCount = computed(() => visibleTemplates.value.length)
  const telemetryMode = options.telemetryMode ?? (() => 'send')
  const held = { search: false, filters: false }

  function sendsNow(event: keyof typeof held) {
    const mode = telemetryMode()
    if (mode === 'hold') held[event] = true
    return mode === 'send'
  }

  useSearchQueryTracking('templates', searchQuery, filteredTemplates, () =>
    sendsNow('search')
  )

  interface FilterInputs {
    q: string
    models: string[]
    tags: string[]
    runsOn: string[]
    sort: TemplateSortMode
  }

  interface FilterEvent extends FilterInputs {
    filtered: number
    total: number
  }

  function isActive(filters: FilterInputs) {
    return (
      filters.q.trim() !== '' ||
      filters.models.length > 0 ||
      filters.tags.length > 0 ||
      filters.runsOn.length > 0 ||
      filters.sort !== TEMPLATES_DEFAULT_SORT
    )
  }

  function trackFilterChange(filters: FilterEvent) {
    useTelemetry()?.trackTemplateFilterChanged({
      search_query: filters.q || undefined,
      selected_models: filters.models,
      selected_use_cases: filters.tags,
      selected_runs_on: filters.runsOn,
      sort_by: filters.sort,
      filtered_count: filters.filtered,
      total_count: filters.total
    })
  }

  function currentInputs(): FilterInputs {
    return {
      q: searchQuery.value,
      models: selectedModels.value,
      tags: selectedUseCases.value,
      runsOn: selectedRunsOn.value,
      sort: activeSort.value
    }
  }

  function currentFilters(): FilterEvent {
    return {
      ...currentInputs(),
      filtered: filteredCount.value,
      total: totalCount.value
    }
  }

  const debouncedTrackFilterChange = debounce(() => {
    if (sendsNow('filters')) trackFilterChange(currentFilters())
  }, 500)

  /** Reports a catalog answer with the inputs that produced it and its own counts. */
  function reportCatalogAnswer(answer: CatalogAnswer) {
    if (answer.searchChanged)
      trackSearchQuery('templates', answer.q, answer.total)
    const filters = {
      ...answer,
      filtered: answer.total,
      total: answer.scopeTotal
    }
    if (isActive(filters)) trackFilterChange(filters)
  }

  /** Holds inputs the catalog never answered until the local list can count them. */
  function holdUnanswered(pending: { searchChanged: boolean }) {
    held.search ||= pending.searchChanged
    held.filters = true
  }

  /** Sends the held inputs with the local counts. */
  function flushHeld() {
    const { search, filters } = held
    held.search = false
    held.filters = false
    if (search)
      trackSearchQuery('templates', searchQuery.value, filteredCount.value)
    if (filters && isActive(currentInputs()))
      trackFilterChange(currentFilters())
  }

  watch(
    [searchQuery, selectedModels, selectedUseCases, selectedRunsOn, activeSort],
    () => {
      if (isActive(currentInputs())) debouncedTrackFilterChange()
    },
    { deep: true }
  )

  watchDebounced(
    selectedModels,
    (newValue) => {
      void settingStore.set('Comfy.Templates.SelectedModels', newValue)
    },
    { debounce: 500, deep: true }
  )

  watchDebounced(
    selectedUseCases,
    (newValue) => {
      void settingStore.set('Comfy.Templates.SelectedUseCases', newValue)
    },
    { debounce: 500, deep: true }
  )

  watchDebounced(
    selectedRunsOn,
    (newValue) => {
      void settingStore.set('Comfy.Templates.SelectedRunsOn', newValue)
    },
    { debounce: 500, deep: true }
  )

  watchDebounced(
    sortBy,
    (newValue) => {
      void settingStore.set('Comfy.Templates.SortBy', newValue)
    },
    { debounce: 500 }
  )

  return {
    searchQuery,
    selectedModels,
    selectedUseCases,
    selectedRunsOn,
    sortBy,
    sortSelection,
    categorySort,
    hasActiveQuery,
    activeModels,
    activeUseCases,
    inactiveModels,
    inactiveUseCases,
    filteredTemplates,
    availableModels,
    availableUseCases,
    availableRunsOn,
    filteredCount,
    totalCount,
    resetFilters,
    removeModelFilter,
    removeUseCaseFilter,
    removeRunsOnFilter,
    reportCatalogAnswer,
    holdUnanswered,
    flushHeld
  }
}
