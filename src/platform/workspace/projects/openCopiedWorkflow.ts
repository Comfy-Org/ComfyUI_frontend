import type { WorkflowResponse } from '@comfyorg/ingest-types'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import {
  getProjectWorkflowMeta,
  projectWorkflowPath
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import type { ToastId } from '@/types/toastId'
import { isAbortError } from '@/utils/typeGuardUtil'

function findCopiedWorkflow(
  copied: WorkflowResponse,
  isDefaultProject: boolean
) {
  const workflowStore = useWorkflowStore()
  if (isDefaultProject) {
    return workflowStore.getWorkflowByPath(projectWorkflowPath(copied))
  }
  return workflowStore.workflows.find(
    (workflow) => getProjectWorkflowMeta(workflow.instanceId)?.id === copied.id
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

  const destination = projectsStore.projects.find(({ id }) => id === projectId)
  if (!destination) {
    useToast().error(t('projects.errors.notFound'))
    return false
  }

  const expectedProjectId = destination.is_default ? undefined : destination.id
  const isDestinationSelected = () =>
    projectsStore.available && currentProjectId() === expectedProjectId

  try {
    if (!isDestinationSelected()) {
      const switched = await useProjectSwitchStore().switchTo(projectId)
      if (!switched) return false
    } else {
      await useWorkflowStore().syncWorkflows()
    }

    if (!isDestinationSelected()) return false

    const workflow = findCopiedWorkflow(copied, destination.is_default)
    if (!workflow) {
      useToast().error(t('g.unknownError'))
      return false
    }

    const opened = await useWorkflowService().openWorkflow(workflow, {
      initiator: 'user',
      isCurrent: isDestinationSelected
    })
    if (!isDestinationSelected()) return false
    if (opened && toastId) {
      useToast().dismiss(toastId)
    }
    return opened
  } catch (cause) {
    if (!isDestinationSelected() || isAbortError(cause)) return false
    useToast().error(
      cause instanceof Error && cause.message
        ? cause.message
        : t('g.unknownError')
    )
    return false
  }
}
