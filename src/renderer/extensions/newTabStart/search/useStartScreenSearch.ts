import { computed, onScopeDispose, ref, watch } from 'vue'
import type { Ref } from 'vue'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import {
  createTemplateSearchIndex,
  searchTemplates,
} from '@comfyorg/shared-frontend-utils/templateSearch'
import { isTemplateVisibleForDistributions } from '@/platform/workflow/templates/composables/useTemplateFiltering'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { templateDistributions } from '@/platform/workflow/templates/utils/templateDistributions'
import { resolveCuratedTemplates } from '@/renderer/extensions/firstRunTour/gettingStarted/tutorialCards'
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
    { immediate: true },
  )

  const trimmed = computed(() => query.value.trim())
  const isPending = useSteadyLoading(isFetchingCatalog, {
    delayMs: LOADING_DELAY_MS,
    minVisibleMs: LOADING_MIN_VISIBLE_MS,
  })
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
        enhancedTemplates: openable.value.templates,
      },
      POPULAR_ROWS,
    ),
  )

  const searchIndex = computed(() =>
    createTemplateSearchIndex(openable.value.templates),
  )

  const results = computed(() => {
    if (!trimmed.value || isFetchingCatalog.value) return NO_RESULTS
    return groupStartScreenResults({
      recent: matchRecentWorkflows(
        recentRows.value,
        trimmed.value,
        RECENT_RESULT_ROWS,
      ),
      templates: searchTemplates(searchIndex.value, trimmed.value, {
        everyTerm: true,
      })
        .map((name) => templatesStore.getTemplateByName(name))
        .filter((template) => template !== undefined),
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
