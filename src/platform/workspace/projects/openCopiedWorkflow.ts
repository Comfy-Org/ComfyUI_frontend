import type { WorkflowResponse } from '@comfyorg/ingest-types'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { trackCopyOpened } from '@/platform/workspace/projects/projectsTelemetry'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import {
  getProjectWorkflowMeta,
  projectWorkflowPath,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import type { ToastId } from '@/types/toastId'
import { isAbortError } from '@/utils/typeGuardUtil'

function findCopiedWorkflow(
  copied: WorkflowResponse,
  isDefaultProject: boolean,
) {
  const workflowStore = useWorkflowStore()
  if (isDefaultProject) {
    return workflowStore.getWorkflowByPath(projectWorkflowPath(copied))
  }
  return workflowStore.workflows.find(
    (workflow) => getProjectWorkflowMeta(workflow.instanceId)?.id === copied.id,
  )
}

type DestinationSelection =
  | { outcome: 'ready'; synced?: boolean }
  | { outcome: 'stayed' | 'failed' }

async function ensureDestinationSelected(
  projectId: string,
  isDestinationSelected: () => boolean,
): Promise<DestinationSelection> {
  if (!isDestinationSelected()) {
    try {
      const switchOutcome =
        await useProjectSwitchStore().switchToOutcome(projectId)
      if (switchOutcome !== 'switched') return { outcome: switchOutcome }
      return { outcome: isDestinationSelected() ? 'ready' : 'stayed' }
    } catch (cause) {
      if (isAbortError(cause)) return { outcome: 'stayed' }
      toastOpenError(cause)
      return { outcome: 'failed' }
    }
  }
  const synced = await useWorkflowStore().syncWorkflowsResult()
  return isDestinationSelected()
    ? { outcome: 'ready', synced }
    : { outcome: 'stayed' }
}

function toastOpenError(cause: unknown): void {
  const message =
    cause instanceof Error && cause.message
      ? cause.message
      : t('g.unknownError')
  useToast().error(message)
}

async function locateCopiedWorkflow(
  copied: WorkflowResponse,
  isDefaultProject: boolean,
  isDestinationSelected: () => boolean,
  alreadySynced?: boolean,
): Promise<
  | {
      kind: 'found'
      workflow: NonNullable<ReturnType<typeof findCopiedWorkflow>>
    }
  | { kind: 'missing'; outcome: 'stayed' | 'not_found' | 'failed' }
> {
  const cached = findCopiedWorkflow(copied, isDefaultProject)
  if (cached) return { kind: 'found', workflow: cached }

  if (alreadySynced !== undefined) {
    useToast().error(t('g.unknownError'))
    return { kind: 'missing', outcome: alreadySynced ? 'not_found' : 'failed' }
  }

  const synced = await useWorkflowStore().syncWorkflowsResult()
  if (!isDestinationSelected()) return { kind: 'missing', outcome: 'stayed' }

  const refreshed = findCopiedWorkflow(copied, isDefaultProject)
  if (refreshed) return { kind: 'found', workflow: refreshed }

  useToast().error(t('g.unknownError'))
  return { kind: 'missing', outcome: synced ? 'not_found' : 'failed' }
}

/** Switches to the destination project if needed and opens the copied workflow. */
export async function openCopiedWorkflow(
  projectId: string,
  copied: WorkflowResponse,
  toastId?: ToastId,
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
    const selection = await ensureDestinationSelected(
      projectId,
      isDestinationSelected,
    )
    if (selection.outcome !== 'ready') {
      trackCopyOpened(selection.outcome)
      return false
    }

    const located = await locateCopiedWorkflow(
      copied,
      destination.is_default,
      isDestinationSelected,
      selection.synced,
    )
    if (located.kind === 'missing') {
      trackCopyOpened(located.outcome)
      return false
    }

    const opened = await useWorkflowService().openWorkflow(located.workflow, {
      initiator: 'user',
      isCurrent: isDestinationSelected,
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
