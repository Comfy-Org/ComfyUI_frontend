import { computed, onMounted, ref, watch } from 'vue'
import type { Ref } from 'vue'

import {
  createTemplateSearchIndex,
  searchTemplates
} from '@comfyorg/shared-frontend-utils/templateSearch'
import {
  isTemplateVisibleForDistributions,
  templateDistributions
} from '@/platform/workflow/templates/composables/useTemplateFiltering'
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

/**
 * One query over the existing search services: the templates library's
 * index and the Workflows sidebar's path match. Results are grouped into
 * Recent and Templates, with one highlighted row that Enter acts on.
 */
export function useStartScreenSearch(
  query: Readonly<Ref<string>>,
  {
    recentRows,
    canAskAgent
  }: {
    recentRows: Readonly<Ref<readonly RecentRow[]>>
    canAskAgent: Readonly<Ref<boolean>>
  }
) {
  const templatesStore = useWorkflowTemplatesStore()
  const systemStatsStore = useSystemStatsStore()

  onMounted(() => {
    if (!templatesStore.isLoaded) void templatesStore.loadWorkflowTemplates()
  })

  const trimmed = computed(() => query.value.trim())
  const isCatalogLoading = computed(() => !templatesStore.isLoaded)
  const isPending = useSteadyLoading(isCatalogLoading, {
    delayMs: LOADING_DELAY_MS,
    minVisibleMs: LOADING_MIN_VISIBLE_MS
  })
  /** Results appear on the first keystroke; an empty query shows nothing. */
  const isShown = computed(
    () => trimmed.value !== '' && (isPending.value || !isCatalogLoading.value)
  )

  const searchIndex = computed(() => {
    const distributions = templateDistributions(
      () => systemStatsStore.systemStats?.system.os
    )
    return createTemplateSearchIndex(
      // Apps cannot open as a tab, so they are left out.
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
      templates: searchTemplates(searchIndex.value, trimmed.value)
        .map((name) => templatesStore.getTemplateByName(name))
        .filter((template) => template !== undefined),
      canAskAgent: canAskAgent.value
    })
  })

  const activeIndex = ref(0)
  watch(trimmed, () => (activeIndex.value = 0))
  const activeTarget = computed<StartScreenTarget | null>(
    () => results.value.targets.at(activeIndex.value) ?? null
  )

  function move(step: 1 | -1): void {
    const count = results.value.targets.length
    if (count === 0) return
    activeIndex.value = (activeIndex.value + step + count) % count
  }

  /** Moves the one highlight to a row, so hover and the keyboard agree. */
  function highlight(target: StartScreenTarget): void {
    const index = results.value.targets.findIndex((t) => sameTarget(target, t))
    if (index >= 0) activeIndex.value = index
  }

  return { results, isPending, isShown, activeTarget, move, highlight }
}
