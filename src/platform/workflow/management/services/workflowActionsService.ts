/**
 * Shared workflow actions service
 * Provides reusable workflow operations that can be used by both
 * job menu and media asset actions
 */

import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import { useWorkflowDownload } from '@/platform/workflow/management/composables/useWorkflowDownload'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { isGraphLoadFailurePresented } from '@/services/graphLoadFailure'

/** Outcome of opening a workflow; `handled` means the loader already showed the failure. */
export interface WorkflowOpenResult {
  success: boolean
  error?: string
  errorPresentation?: 'handled'
}

/**
 * Provides shared workflow actions
 * These operations are used by multiple contexts (jobs, assets)
 * to avoid code duplication while maintaining flexibility
 */
export function useWorkflowActionsService() {
  const workflowStore = useWorkflowStore()
  const workflowService = useWorkflowService()
  const { downloadJson } = useWorkflowDownload()

  /**
   * Export workflow as JSON file with optional filename prompt
   *
   * @param workflow The workflow data to export
   * @param defaultFilename Default filename to use
   * @returns Result of the export operation
   *
   * @example
   * const result = await exportWorkflowAction(workflow, 'MyWorkflow.json')
   * if (result.success) {
   *   toast.success('Exported!')
   * }
   */
  const exportWorkflowAction = async (
    workflow: ComfyWorkflowJSON | null,
    defaultFilename: string,
  ): Promise<{
    success: boolean
    cancelled?: boolean
    error?: string
  }> => {
    if (!workflow) {
      return { success: false, error: 'No workflow data available' }
    }

    try {
      const downloaded = await downloadJson(workflow, defaultFilename)
      return downloaded
        ? { success: true }
        : { success: false, cancelled: true }
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error ? error.message : 'Failed to export workflow',
      }
    }
  }

  /**
   * Open workflow in new tab
   * Creates a temporary workflow and opens it via the workflow service
   *
   * @param workflow The workflow data to open
   * @param filename Filename for the temporary workflow
   * @returns Result of the open operation
   *
   * @example
   * const result = await openWorkflowAction(workflow, 'Job 123.json')
   * if (!result.success) {
   *   toast.error(result.error)
   * }
   */
  const openWorkflowAction = async (
    workflow: ComfyWorkflowJSON | null,
    filename: string,
  ): Promise<WorkflowOpenResult> => {
    if (!workflow) {
      return { success: false, error: 'No workflow data available' }
    }

    try {
      const temp = workflowStore.createTemporary(filename, workflow)
      const opened = await workflowService.openWorkflow(temp, {
        initiator: 'user',
        opening: 'brought_in',
      })
      if (opened) return { success: true }
      return { success: false, errorPresentation: 'handled' }
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error ? error.message : 'Failed to open workflow',
        errorPresentation: isGraphLoadFailurePresented(error)
          ? 'handled'
          : undefined,
      }
    }
  }

  return {
    exportWorkflowAction,
    openWorkflowAction,
  }
}
