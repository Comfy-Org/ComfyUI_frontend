import { computed, onMounted } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

import { SAMPLE_RECENTS } from './prototype/prototypeFixtures'
import { usePrototypeStates } from './prototype/prototypeStates'
import { pickRecentWorkflows } from './recentWorkflows'
import type { SavedWorkflowRow } from './useBlankCanvasSearch'

const RECENTS_LIMIT = 5

/** The user's saved workflows, newest edit first, from the same /userdata sync as the Workflows sidebar. */
export function useSavedWorkflows() {
  const workflowStore = useWorkflowStore()
  const { user } = usePrototypeStates()

  onMounted(() => void workflowStore.loadWorkflows())

  const saved = computed<SavedWorkflowRow[]>(() => {
    if (user.value === 'new') return []
    if (user.value === 'returning') {
      const now = Date.now()
      return SAMPLE_RECENTS.map((sample) => ({
        key: `sample:${sample.name}`,
        name: sample.name,
        path: `workflows/${sample.folder ? `${sample.folder}/` : ''}${sample.name}.json`,
        editedAt: now - sample.editedAgo,
        workflow: null
      }))
    }
    const all = workflowStore.persistedWorkflows
    return pickRecentWorkflows(all, {
      limit: all.length,
      excludePath: workflowStore.activeWorkflow?.path
    }).map((workflow) => ({
      key: workflow.path,
      name: workflow.filename,
      path: workflow.path,
      editedAt: workflow.lastModified,
      workflow
    }))
  })

  const recents = computed(() => saved.value.slice(0, RECENTS_LIMIT))

  return { saved, recents }
}
