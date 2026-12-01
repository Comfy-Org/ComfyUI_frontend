import { computed, onMounted } from 'vue'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

import { SAMPLE_RECENTS } from './prototype/prototypeFixtures'
import { usePrototypeStates } from './prototype/prototypeStates'
import { pickRecentWorkflows } from './recentWorkflows'

const RECENTS_LIMIT = 5

export interface RecentRow {
  key: string
  name: string
  editedAt: number
  workflow: ComfyWorkflow | null
}

export function useBlankCanvasRecents() {
  const workflowStore = useWorkflowStore()
  const { user } = usePrototypeStates()

  onMounted(() => void workflowStore.loadWorkflows())

  const recents = computed<RecentRow[]>(() => {
    if (user.value === 'new') return []
    if (user.value === 'returning') {
      const now = Date.now()
      return SAMPLE_RECENTS.map((sample) => ({
        key: `sample:${sample.name}`,
        name: sample.name,
        editedAt: now - sample.editedAgo,
        workflow: null
      }))
    }
    return pickRecentWorkflows(workflowStore.persistedWorkflows, {
      limit: RECENTS_LIMIT,
      excludePath: workflowStore.activeWorkflow?.path
    }).map((workflow) => ({
      key: workflow.path,
      name: workflow.filename,
      editedAt: workflow.lastModified,
      workflow
    }))
  })

  return { recents }
}
