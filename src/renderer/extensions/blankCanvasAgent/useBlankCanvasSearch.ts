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

/** Something Enter or a click can act on: the agent row or a template card. */
export type BlankCanvasTarget =
  | { kind: 'agent' }
  | { kind: 'template'; template: TemplateInfo }

/**
 * The agent row and the templates in the order they show, so arrow keys and
 * Enter follow what the user sees. A strong match leads; otherwise the agent
 * row does.
 */
export function orderTargets(
  templates: TemplateInfo[],
  { strong, canAskAgent }: { strong: boolean; canAskAgent: boolean }
): BlankCanvasTarget[] {
  const cards = templates.map((template): BlankCanvasTarget => ({
    kind: 'template',
    template
  }))
  if (!canAskAgent) return cards
  const agent: BlankCanvasTarget = { kind: 'agent' }
  if (strong) return [...cards.slice(0, 1), agent, ...cards.slice(1)]
  return [agent, ...cards]
}

/**
 * The next template card left or right of `current`, skipping the agent row.
 * Stays put at either end. Null when no template card is picked, so the key
 * moves the text cursor instead.
 */
export function stepAcross(
  targets: BlankCanvasTarget[],
  current: number | null,
  step: 1 | -1
): number | null {
  if (current === null || targets.at(current)?.kind !== 'template') return null
  for (
    let index = current + step;
    index >= 0 && index < targets.length;
    index += step
  ) {
    if (targets.at(index)?.kind === 'template') return index
  }
  return current
}

export function sameTarget(
  a: BlankCanvasTarget | null,
  b: BlankCanvasTarget
): boolean {
  if (!a || a.kind !== b.kind) return false
  return (
    a.kind === 'agent' ||
    (b.kind === 'template' && a.template.name === b.template.name)
  )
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

  const targets = computed(() =>
    orderTargets(
      result.value.matches.map(({ template }) => template),
      { strong: result.value.strong, canAskAgent: canAskAgent.value }
    )
  )

  const activeIndex = ref<number | null>(null)
  watch(debouncedQuery, () => (activeIndex.value = null))
  const activeTarget = computed(() =>
    activeIndex.value === null
      ? null
      : (targets.value.at(activeIndex.value) ?? null)
  )

  /** Up and down walk every option. The first one already shows as picked. */
  function moveActive(step: 1 | -1): void {
    const count = targets.value.length
    if (count === 0) return
    const current = activeIndex.value ?? 0
    activeIndex.value = (current + step + count) % count
  }

  /**
   * Left and right move between template cards once one is picked, and leave
   * the text cursor alone otherwise. Returns whether the key was used.
   */
  function moveAcross(step: 1 | -1): boolean {
    const next = stepAcross(targets.value, activeIndex.value, step)
    if (next === null) return false
    activeIndex.value = next
    return true
  }

  /** What Enter does with no arrow-key choice: the first target shown. */
  const enterTarget = computed(
    () => activeTarget.value ?? targets.value.at(0) ?? null
  )

  return {
    matches: computed(() => result.value.matches),
    strong: computed(() => result.value.strong),
    isSearching,
    activeTarget,
    enterTarget,
    moveActive,
    moveAcross
  }
}
