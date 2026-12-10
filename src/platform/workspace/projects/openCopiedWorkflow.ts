import type { WorkflowResponse } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import {
  getProjectWorkflowMeta,
  projectWorkflowPath
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import type { ToastId } from '@/types/toastId'

function findCopiedWorkflow(copied: WorkflowResponse) {
  const workflowStore = useWorkflowStore()
  return (
    workflowStore.workflows.find(
      (workflow) =>
        getProjectWorkflowMeta(workflow.instanceId)?.id === copied.id
    ) ?? workflowStore.getWorkflowByPath(projectWorkflowPath(copied))
  )
}

function reportAndToastOpenError(cause: unknown): void {
  const refused =
    cause instanceof WorkspaceApiError &&
    cause.status !== undefined &&
    cause.status < 500
  if (!refused) {
    reportError(cause, {
      errorType: 'failure_opening_copied_workflow',
      surface: 'workspace'
    })
  }
  useToast().error(
    cause instanceof Error && cause.message
      ? cause.message
      : t('g.unknownError')
  )
}

/** Switches to the destination project if needed and opens the copied workflow. */
export async function openCopiedWorkflow(
  projectId: string,
  copied: WorkflowResponse,
  toastId?: ToastId
): Promise<boolean> {
  const projectsStore = useProjectsStore()
  if (!projectsStore.available) return false

  try {
    if (projectsStore.selectedProject?.id !== projectId) {
      const switched = await useProjectSwitchStore().switchTo(projectId)
      if (!switched) return false
    } else {
      await useWorkflowStore().syncWorkflows()
    }

    const workflow = findCopiedWorkflow(copied)
    if (!workflow) {
      useToast().error(t('g.unknownError'))
      return false
    }

    const opened = await useWorkflowService().openWorkflow(workflow, {
      initiator: 'user'
    })
    if (opened && toastId) {
      useToast().dismiss(toastId)
    }
    return opened
  } catch (cause) {
    reportAndToastOpenError(cause)
    return false
  }
}
