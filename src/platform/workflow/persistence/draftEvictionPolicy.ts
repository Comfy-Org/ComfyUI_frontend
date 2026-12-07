import type { DraftEvictionPolicy } from '@/platform/workflow/persistence/base/draftCacheV2'
import { useWorkflowTabState } from '@/platform/workflow/persistence/composables/useWorkflowTabState'
import type { WorkflowStore } from '@/platform/workflow/management/stores/workflowStoreTypes'
import { ChangeTracker } from '@/scripts/changeTracker'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

/** A draft is redundant only when its stored content equals the loaded, unmodified saved file. */
export function createDraftEvictionPolicy(
  workflowStore: Pick<WorkflowStore, 'getWorkflowByPath' | 'isOpen'>,
  getStoredOpenPaths: () => readonly string[] = () =>
    useWorkflowTabState().getOpenPaths()?.paths ?? []
): DraftEvictionPolicy {
  return {
    matchesSaved: (path, data) => {
      const workflow = workflowStore.getWorkflowByPath(path)
      const saved = workflow?.initialState
      if (
        !workflow ||
        !saved ||
        !workflow.isPersisted ||
        workflow.isTemporary ||
        workflow.isModified
      )
        return false
      let draft: ComfyWorkflowJSON | null
      try {
        draft = JSON.parse(data)
      } catch {
        return false
      }
      return (
        draft !== null &&
        Array.isArray(draft.nodes) &&
        ChangeTracker.graphEqual(saved, draft)
      )
    },
    isOpen: (path) => {
      const workflow = workflowStore.getWorkflowByPath(path)
      if (workflow && workflowStore.isOpen(workflow)) return true
      return getStoredOpenPaths().includes(path)
    }
  }
}
