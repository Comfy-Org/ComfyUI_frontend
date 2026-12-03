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
  const { user, version } = usePrototypeStates()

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
    // Version B also lists workflows open in other tabs, unsaved ones too,
    // so picking one switches to its tab.
    const active = workflowStore.activeWorkflow
    const open =
      version.value === 'b'
        ? workflowStore.openWorkflows.filter((w) => w !== active)
        : []
    const openPaths = new Set(open.map((w) => w.path))
    const all = [
      ...workflowStore.persistedWorkflows,
      ...open.filter((w) => w.isTemporary)
    ]
    return pickRecentWorkflows(all, {
      limit: all.length,
      excludePath: active?.path
    }).map((workflow) => ({
      key: workflow.path,
      name: workflow.filename,
      path: workflow.path,
      editedAt: workflow.lastModified,
      open: openPaths.has(workflow.path),
      workflow
    }))
  })

  const recents = computed(() => saved.value.slice(0, RECENTS_LIMIT))

  return { saved, recents }
}
