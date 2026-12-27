import { isEqual } from 'es-toolkit/compat'

import type { WorkflowStore } from '@/platform/workflow/management/stores/workflowStoreTypes'
import type { DraftEvictionPolicy } from '@/platform/workflow/persistence/base/draftCacheV2'
import { readOpenPaths } from '@/platform/workflow/persistence/base/storageIO'
import { getWorkflowPersistenceScope } from '@/platform/workflow/persistence/base/storageKeys'
import { useWorkflowTabState } from '@/platform/workflow/persistence/composables/useWorkflowTabState'

/** A draft is redundant only when its stored content equals the loaded, unmodified saved file. */
export function createDraftEvictionPolicy(
  workflowStore: Pick<WorkflowStore, 'getWorkflowByPath' | 'isOpen'>,
  getStoredOpenPaths: () => readonly string[] = () => [
    ...(useWorkflowTabState().getOpenPaths()?.paths ?? []),
    ...(readOpenPaths(null, getWorkflowPersistenceScope())?.paths ?? []),
  ],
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
      try {
        return isEqual(saved, JSON.parse(data))
      } catch {
        return false
      }
    },
    isOpen: (path) => {
      const workflow = workflowStore.getWorkflowByPath(path)
      if (workflow && workflowStore.isOpen(workflow)) return true
      return getStoredOpenPaths().includes(path)
    },
  }
}
