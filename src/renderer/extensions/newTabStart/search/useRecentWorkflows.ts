import { computed, onMounted, ref } from 'vue'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

import { byLastEdit } from './recentWorkflows'
import type { RecentWorkflowRow } from './recentWorkflows'

export type RecentRow = RecentWorkflowRow<ComfyWorkflow>

/** Saved workflows and unsaved open tabs, newest edit first, without the active tab. */
export function useRecentWorkflows() {
  const workflowStore = useWorkflowStore()

  const loaded = ref(false)
  onMounted(async () => {
    try {
      await workflowStore.loadWorkflows()
    } finally {
      loaded.value = true
    }
  })

  const rows = computed<RecentRow[]>(() => {
    const active = workflowStore.activeWorkflow
    const open = workflowStore.openWorkflows.filter((tab) => tab !== active)
    const openPaths = new Set(open.map((tab) => tab.path))
    const all = [
      ...workflowStore.persistedWorkflows.filter(
        (w) => w.path !== active?.path
      ),
      ...open.filter((tab) => tab.isTemporary)
    ]
    return byLastEdit(
      all.map((workflow) => ({
        key: workflow.path,
        name: workflow.filename,
        path: workflow.path,
        editedAt: workflow.lastModified,
        open: openPaths.has(workflow.path),
        unsaved: workflow.isTemporary,
        workflow
      }))
    )
  })

  return { rows, loaded }
}
