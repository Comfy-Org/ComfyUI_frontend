import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'

import {
  createTemplateSearchIndex,
  searchTemplates
} from '@comfyorg/shared-frontend-utils/templateSearch'
import { isTemplateVisibleForDistributions } from '@/platform/workflow/templates/composables/useTemplateFiltering'
import { templateDistributions } from '@/platform/workflow/templates/utils/templateDistributions'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { useSystemStatsStore } from '@/stores/systemStatsStore'

import { matchRecentWorkflows } from './recentWorkflows'
import type { RecentRow } from './useRecentWorkflows'
import type { StartScreenTarget } from './startScreenResults'
import {
  NO_RESULTS,
  RECENT_RESULT_ROWS,
  groupStartScreenResults,
  sameTarget
} from './startScreenResults'
import { useSteadyLoading } from './useSteadyLoading'

const LOADING_DELAY_MS = 150
const LOADING_MIN_VISIBLE_MS = 200

/** One query over the templates index and the Workflows sidebar's path match, grouped. */
export function useStartScreenSearch(
  query: Readonly<Ref<string>>,
  {
    recentRows,
    canAskAgent,
    active
  }: {
    recentRows: Readonly<Ref<readonly RecentRow[]>>
    canAskAgent: Readonly<Ref<boolean>>
    active: Readonly<Ref<boolean>>
  }
) {
  const templatesStore = useWorkflowTemplatesStore()
  const systemStatsStore = useSystemStatsStore()

  const isFetchingCatalog = ref(false)
  watch(
    active,
    (isActive) => {
      if (!isActive || templatesStore.isLoaded || isFetchingCatalog.value)
        return
      isFetchingCatalog.value = true
      void templatesStore
        .loadWorkflowTemplates()
        .finally(() => (isFetchingCatalog.value = false))
    },
    { immediate: true }
  )

  const trimmed = computed(() => query.value.trim())
  const isCatalogLoading = isFetchingCatalog
  const isPending = useSteadyLoading(isCatalogLoading, {
    delayMs: LOADING_DELAY_MS,
    minVisibleMs: LOADING_MIN_VISIBLE_MS
  })
  const isShown = computed(
    () => trimmed.value !== '' && (isPending.value || !isCatalogLoading.value)
  )

  const searchIndex = computed(() => {
    const distributions = templateDistributions(
      () => systemStatsStore.systemStats?.system.os
    )
    return createTemplateSearchIndex(
      templatesStore.enhancedTemplates.filter(
        (template) =>
          !template.isApp &&
          isTemplateVisibleForDistributions(template, distributions)
      )
    )
  })

  const results = computed(() => {
    if (!trimmed.value || isCatalogLoading.value) return NO_RESULTS
    return groupStartScreenResults({
      recent: matchRecentWorkflows(
        recentRows.value,
        trimmed.value,
        RECENT_RESULT_ROWS
      ),
      templates: searchTemplates(searchIndex.value, trimmed.value, {
        everyTerm: true
      })
        .map((name) => templatesStore.getTemplateByName(name))
        .filter((template) => template !== undefined),
      canAskAgent: canAskAgent.value
    })
  })

  const activeIndex = ref(0)
  watch(results, () => (activeIndex.value = 0))
  const activeTarget = computed<StartScreenTarget | null>(
    () => results.value.targets.at(activeIndex.value) ?? null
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

  return { results, isPending, isShown, activeTarget, move, highlight }
}
