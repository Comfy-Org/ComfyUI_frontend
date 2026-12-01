import { refDebounced } from '@vueuse/core'
import { computed, onMounted, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { createTemplateSearchIndex } from '@comfyorg/shared-frontend-utils/templateSearch'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import {
  isTemplateVisibleForDistributions,
  templateDistributions
} from '@/platform/workflow/templates/composables/useTemplateFiltering'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { useSystemStatsStore } from '@/stores/systemStatsStore'

import { matchTemplates } from './templateMatch'

const SEARCH_DEBOUNCE_MS = 200

/** Something Enter or a click can act on: a row in the results list. */
export type BlankCanvasTarget =
  | { kind: 'agent' }
  | { kind: 'seeAll' }
  | { kind: 'template'; template: TemplateInfo }

export interface BlankCanvasResultList {
  topHit: TemplateInfo | null
  workflows: TemplateInfo[]
  apps: TemplateInfo[]
  agent: 'first' | 'last' | null
  targets: BlankCanvasTarget[]
}

/** The M3 results list: top hit, Workflows, Apps, See all, and the agent row. */
export function buildResultList(
  templates: TemplateInfo[],
  { strong, canAskAgent }: { strong: boolean; canAskAgent: boolean }
): BlankCanvasResultList {
  const topHit = strong ? (templates.at(0) ?? null) : null
  const rest = topHit ? templates.slice(1) : templates
  const workflows = rest.filter((template) => !template.isApp)
  const apps = rest.filter((template) => template.isApp)
  const agent = canAskAgent ? (topHit ? 'last' : 'first') : null

  const asTarget = (template: TemplateInfo): BlankCanvasTarget => ({
    kind: 'template',
    template
  })
  const targets: BlankCanvasTarget[] = [
    ...(agent === 'first' ? [{ kind: 'agent' } as const] : []),
    ...(topHit ? [asTarget(topHit)] : []),
    ...workflows.map(asTarget),
    ...apps.map(asTarget),
    { kind: 'seeAll' },
    ...(agent === 'last' ? [{ kind: 'agent' } as const] : [])
  ]
  return { topHit, workflows, apps, agent, targets }
}

export function sameTarget(
  a: BlankCanvasTarget | null,
  b: BlankCanvasTarget
): boolean {
  if (!a || a.kind !== b.kind) return false
  if (a.kind !== 'template' || b.kind !== 'template') return true
  return a.template.name === b.template.name
}

/** DES-1383 prototype: template search and keyboard focus for the blank canvas prompt. */
export function useBlankCanvasSearch(
  query: Ref<string>,
  canAskAgent: Readonly<Ref<boolean>>
) {
  const templatesStore = useWorkflowTemplatesStore()
  const systemStatsStore = useSystemStatsStore()

  onMounted(() => {
    if (!templatesStore.isLoaded) void templatesStore.loadWorkflowTemplates()
  })

  const debouncedQuery = refDebounced(query, SEARCH_DEBOUNCE_MS)
  const isSearching = computed(
    () => query.value.trim() !== debouncedQuery.value.trim()
  )

  const searchIndex = computed(() => {
    const distributions = templateDistributions(
      systemStatsStore.systemStats?.system.os
    )
    return createTemplateSearchIndex(
      templatesStore.enhancedTemplates.filter((template) =>
        isTemplateVisibleForDistributions(template, distributions)
      )
    )
  })

  const result = computed(() =>
    matchTemplates(
      searchIndex.value,
      (name) => templatesStore.getTemplateByName(name),
      debouncedQuery.value
    )
  )

  const list = computed(() =>
    buildResultList(
      result.value.matches.map(({ template }) => template),
      { strong: result.value.strong, canAskAgent: canAskAgent.value }
    )
  )
  const targets = computed(() => list.value.targets)

  const activeIndex = ref<number | null>(null)
  watch(debouncedQuery, () => (activeIndex.value = null))
  const activeTarget = computed(() =>
    activeIndex.value === null
      ? null
      : (targets.value.at(activeIndex.value) ?? null)
  )

  function moveActive(step: 1 | -1): void {
    const count = targets.value.length
    if (count === 0) return
    const current = activeIndex.value ?? 0
    activeIndex.value = (current + step + count) % count
  }

  const enterTarget = computed(
    () => activeTarget.value ?? targets.value.at(0) ?? null
  )

  return {
    matches: computed(() => result.value.matches),
    list,
    isSearching,
    enterTarget,
    moveActive
  }
}
