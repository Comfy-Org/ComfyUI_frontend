import type { DraftEvictionPolicy } from '@/platform/workflow/persistence/base/draftCacheV2'
import type { WorkflowStore } from '@/platform/workflow/management/stores/workflowStoreTypes'

/**
 * Which drafts may be dropped when storage is full: a draft is redundant when
 * its workflow is loaded, saved and unmodified, and a draft for an open tab is
 * kept even when old.
 */
export function createDraftEvictionPolicy(
  workflowStore: Pick<WorkflowStore, 'getWorkflowByPath' | 'isOpen'>
): DraftEvictionPolicy {
  return {
    matchesSaved: (path) => {
      const workflow = workflowStore.getWorkflowByPath(path)
      return (
        !!workflow &&
        workflow.isLoaded &&
        workflow.isPersisted &&
        !workflow.isTemporary &&
        !workflow.isModified
      )
    },
    isOpen: (path) => {
      const workflow = workflowStore.getWorkflowByPath(path)
      return !!workflow && workflowStore.isOpen(workflow)
    }
  }
}
