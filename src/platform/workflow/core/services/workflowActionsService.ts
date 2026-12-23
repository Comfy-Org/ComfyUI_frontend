import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import { t } from '@/i18n'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { downloadBlob } from '@/scripts/utils'
import { useDialogService } from '@/services/dialogService'
import { isGraphLoadFailurePresented } from '@/services/graphLoadFailure'
import { appendJsonExt } from '@/utils/formatUtil'

export interface WorkflowOpenResult {
  success: boolean
  error?: string
  errorPresentation?: 'handled'
}

export function useWorkflowActionsService() {
  const workflowStore = useWorkflowStore()
  const workflowService = useWorkflowService()
  const settingStore = useSettingStore()
  const dialogService = useDialogService()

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
      let filename = defaultFilename

      if (settingStore.get('Comfy.PromptFilename')) {
        const input = await dialogService.prompt({
          title: t('workflowService.exportWorkflow'),
          message: t('workflowService.enterFilenamePrompt'),
          defaultValue: filename,
        })
        if (!input) return { success: false, cancelled: true }
        filename = appendJsonExt(input)
      }

      const json = JSON.stringify(workflow, null, 2)
      const blob = new Blob([json], { type: 'application/json' })
      downloadBlob(filename, blob)

      return { success: true }
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error ? error.message : 'Failed to export workflow',
      }
    }
  }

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
