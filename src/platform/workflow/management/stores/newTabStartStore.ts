import { defineStore } from 'pinia'
import { computed, shallowReactive, toRaw, watch } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

/**
 * The tabs that open on the new-tab start screen. A tab is offered the start
 * screen when the user opens a new tab (or a first-time user lands on one),
 * and keeps it until any start action dismisses it or the tab closes. Loading,
 * clearing or templating a workflow never offers it.
 */
export const useNewTabStartStore = defineStore('newTabStart', () => {
  const workflowStore = useWorkflowStore()
  const offered = shallowReactive(new Set<object>())

  watch(
    () => new Set<object>(workflowStore.openWorkflows.map((tab) => toRaw(tab))),
    (open) => {
      for (const tab of offered) if (!open.has(tab)) offered.delete(tab)
    }
  )

  function offer(tab: object | null | undefined): void {
    if (tab) offered.add(toRaw(tab))
  }

  function dismiss(tab: object | null | undefined): void {
    if (tab) offered.delete(toRaw(tab))
  }

  function isOffered(tab: object | null | undefined): boolean {
    return tab != null && offered.has(toRaw(tab))
  }

  return {
    offer,
    dismiss,
    isOffered,
    offeredCount: computed(() => offered.size)
  }
})
