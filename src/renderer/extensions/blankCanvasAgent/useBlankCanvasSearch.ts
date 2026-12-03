import { computed, onMounted, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { createTemplateSearchIndex } from '@comfyorg/shared-frontend-utils/templateSearch'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import {
  isTemplateVisibleForDistributions,
  templateDistributions
} from '@/platform/workflow/templates/composables/useTemplateFiltering'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { useSystemStatsStore } from '@/stores/systemStatsStore'

import { matchSavedWorkflows } from './recentWorkflows'
import { useSteadyLoading } from './useSteadyLoading'
import { matchTemplates } from './templateMatch'

export const LOADING_DELAY_MS = 150
const TOTAL_RESULTS = 5
const LOADING_MIN_VISIBLE_MS = 200

/** One of the user's own saved workflows. `workflow` is null for prototype sample rows. */
export interface SavedWorkflowRow {
  key: string
  name: string
  editedAt: number
  path?: string
  workflow: ComfyWorkflow | null
  /** Already open in another tab; picking it switches there. */
  open?: boolean
}

/** Something Enter or a click can act on: a row in the results list. */
export type BlankCanvasTarget =
  | { kind: 'agent' }
  | { kind: 'seeAll' }
  | { kind: 'template'; template: TemplateInfo }
  | { kind: 'saved'; row: SavedWorkflowRow }

export interface BlankCanvasResultList {
  workflows: TemplateInfo[]
  recent: SavedWorkflowRow[]
  targets: BlankCanvasTarget[]
  enterDefault: BlankCanvasTarget | null
}

/** Mar's results menu: Recent, Workflows, then See all and the agent, always last. */
export function buildResultList({
  templates,
  strong,
  saved,
  canAskAgent,
  canSeeAll = true
}: {
  templates: TemplateInfo[]
  strong: boolean
  saved: SavedWorkflowRow[]
  canAskAgent: boolean
  /** Version B's menu has no See all results row. */
  canSeeAll?: boolean
}): BlankCanvasResultList {
  // Sections run Recent, then Workflows in match order. A strong match is
  // preselected in its own section; otherwise the first row is.
  // Five rows in all: up to two of the user's own, templates fill the rest.
  const workflows = templates.slice(
    0,
    Math.max(0, TOTAL_RESULTS - saved.length)
  )

  const asTemplate = (template: TemplateInfo): BlankCanvasTarget => ({
    kind: 'template',
    template
  })
  const resultRows: BlankCanvasTarget[] = [
    ...saved.map((row): BlankCanvasTarget => ({ kind: 'saved', row })),
    ...workflows.map(asTemplate)
  ]
  const agent: BlankCanvasTarget[] = canAskAgent ? [{ kind: 'agent' }] : []
  const seeAll: BlankCanvasTarget[] = canSeeAll ? [{ kind: 'seeAll' }] : []
  const targets: BlankCanvasTarget[] = [...resultRows, ...seeAll, ...agent]
  const topTemplate = strong ? workflows.at(0) : undefined
  return {
    workflows,
    recent: saved,
    targets,
    enterDefault: topTemplate
      ? asTemplate(topTemplate)
      : (resultRows.at(0) ?? agent.at(0) ?? seeAll.at(0) ?? null)
  }
}

export function sameTarget(
  a: BlankCanvasTarget | null,
  b: BlankCanvasTarget
): boolean {
  if (!a || a.kind !== b.kind) return false
  if (a.kind === 'template' && b.kind === 'template')
    return a.template.name === b.template.name
  if (a.kind === 'saved' && b.kind === 'saved') return a.row.key === b.row.key
  return true
}

const PENDING_LIST: BlankCanvasResultList = {
  workflows: [],
  recent: [],
  targets: [],
  enterDefault: null
}

/** DES-1383 prototype: the live search behind the blank canvas prompt. */
export function useBlankCanvasSearch(
  query: Ref<string>,
  canAskAgent: Readonly<Ref<boolean>>,
  savedWorkflows: Readonly<Ref<readonly SavedWorkflowRow[]>>,
  canSeeAll: Readonly<Ref<boolean>> = ref(true)
) {
  const templatesStore = useWorkflowTemplatesStore()
  const systemStatsStore = useSystemStatsStore()

  onMounted(() => {
    if (!templatesStore.isLoaded) void templatesStore.loadWorkflowTemplates()
  })

  const isCatalogLoading = computed(() => !templatesStore.isLoaded)
  const isPending = useSteadyLoading(isCatalogLoading, {
    delayMs: LOADING_DELAY_MS,
    minVisibleMs: LOADING_MIN_VISIBLE_MS
  })
  const isListShown = computed(
    () =>
      query.value.trim().length > 0 &&
      (isPending.value || !isCatalogLoading.value)
  )

  const searchIndex = computed(() => {
    const distributions = templateDistributions(
      () => systemStatsStore.systemStats?.system.os
    )
    return createTemplateSearchIndex(
      // Apps are left out: they cannot open as a tab on Cloud or Desktop.
      templatesStore.enhancedTemplates.filter(
        (template) =>
          !template.isApp &&
          isTemplateVisibleForDistributions(template, distributions)
      )
    )
  })

  const result = computed(() =>
    matchTemplates(
      searchIndex.value,
      (name) => templatesStore.getTemplateByName(name),
      query.value
    )
  )

  const list = computed(() =>
    isPending.value || isCatalogLoading.value
      ? PENDING_LIST
      : buildResultList({
          templates: result.value.matches.map(({ template }) => template),
          strong: result.value.strong,
          saved: matchSavedWorkflows(savedWorkflows.value, query.value),
          canAskAgent: canAskAgent.value,
          canSeeAll: canSeeAll.value
        })
  )
  const targets = computed(() => list.value.targets)

  const activeIndex = ref<number | null>(null)
  watch(query, () => (activeIndex.value = null))
  const activeTarget = computed(() =>
    activeIndex.value === null
      ? null
      : (targets.value.at(activeIndex.value) ?? null)
  )
  const enterTarget = computed(
    () => activeTarget.value ?? list.value.enterDefault
  )

  function moveActive(step: 1 | -1): void {
    const count = targets.value.length
    if (count === 0) return
    const current =
      activeIndex.value ??
      targets.value.findIndex((target) =>
        sameTarget(list.value.enterDefault, target)
      )
    activeIndex.value = (Math.max(current, 0) + step + count) % count
  }

  function highlight(target: BlankCanvasTarget): void {
    const index = targets.value.findIndex((t) => sameTarget(target, t))
    if (index >= 0) activeIndex.value = index
  }

  return {
    matches: computed(() => result.value.matches),
    list,
    isPending,
    isListShown,
    enterTarget,
    moveActive,
    highlight
  }
}
