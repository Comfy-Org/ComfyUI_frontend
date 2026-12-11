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
import { trackCopyOpened } from '@/platform/workspace/projects/projectsTelemetry'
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

async function ensureDestinationSelected(
  projectId: string,
  isDestinationSelected: () => boolean
): Promise<'ready' | 'stayed' | 'failed'> {
  if (!isDestinationSelected()) {
    try {
      const switchOutcome =
        await useProjectSwitchStore().switchToOutcome(projectId)
      if (switchOutcome === 'failed') return 'failed'
      if (switchOutcome === 'stayed') return 'stayed'
      return isDestinationSelected() ? 'ready' : 'stayed'
    } catch (cause) {
      if (isAbortError(cause)) return 'stayed'
      toastOpenError(cause)
      return 'failed'
    }
  }
  await useWorkflowStore().syncWorkflows()
  return isDestinationSelected() ? 'ready' : 'stayed'
}

function toastOpenError(cause: unknown): void {
  const message =
    cause instanceof Error && cause.message
      ? cause.message
      : t('g.unknownError')
  useToast().error(message)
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
    trackCopyOpened('not_found')
    return false
  }

  const expectedProjectId = destination.is_default ? undefined : destination.id
  const isDestinationSelected = () =>
    projectsStore.available && currentProjectId() === expectedProjectId

  try {
    const selectOutcome = await ensureDestinationSelected(
      projectId,
      isDestinationSelected
    )
    if (selectOutcome !== 'ready') {
      trackCopyOpened(selectOutcome)
      return false
    }

    let workflow = findCopiedWorkflow(copied, destination.is_default)
    if (!workflow) {
      const synced = await useWorkflowStore().syncWorkflows()
      if (!isDestinationSelected()) {
        trackCopyOpened('stayed')
        return false
      }
      workflow = findCopiedWorkflow(copied, destination.is_default)
      if (!workflow) {
        useToast().error(t('g.unknownError'))
        trackCopyOpened(synced ? 'not_found' : 'failed')
        return false
      }
    }

    const opened = await useWorkflowService().openWorkflow(workflow, {
      initiator: 'user',
      isCurrent: isDestinationSelected
    })
    if (!isDestinationSelected()) {
      trackCopyOpened('stayed')
      return false
    }
    if (opened && toastId) useToast().dismiss(toastId)
    trackCopyOpened(opened ? 'opened' : 'failed')
    return opened
  } catch (cause) {
    if (!isDestinationSelected() || isAbortError(cause)) {
      trackCopyOpened('stayed')
      return false
    }
    toastOpenError(cause)
    trackCopyOpened('failed')
    return false
  }
}
