import { reportError } from '@comfyorg/telemetry/reportError'
import type { ProjectSwitchOutcome } from '@comfyorg/telemetry/types'
import { until } from '@vueuse/core'
import { useRouter } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { isCloud } from '@/platform/distribution/types'
import {
  clearPreservedQuery,
  getPreservedQueryParam,
  hydratePreservedQuery,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { SyncWorkflowsOutcome } from '@/platform/workflow/management/stores/workflowStoreTypes'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import { getProjectWorkflowMeta } from '@/platform/workspace/projects/projectWorkflowRegistry'
import { isAbortError } from '@/utils/typeGuardUtil'

const PROJECT_NAMESPACE = PRESERVED_QUERY_NAMESPACES.PROJECT
const WORKFLOW_ID_NAMESPACE = PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID

interface ProjectLink {
  readonly rawProject: unknown
  readonly rawWorkflowId: unknown
  readonly projectId: string | undefined
  readonly hasWorkflowId: boolean
  readonly workflowId: string | undefined
}

interface InitialStashes {
  readonly hadProjectStash: boolean
  readonly workflowId: string | undefined
}

function readParam(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function paramIdentity(value: unknown): unknown {
  if (value === null || value === '') return ','
  if (!Array.isArray(value)) return value
  if (value.length === 1) return paramIdentity(value[0])
  return value.map((entry: unknown) => entry ?? '').join(',')
}

function isSameLink(
  expected: ProjectLink,
  current: ProjectLink | null,
): boolean {
  return (
    current !== null &&
    paramIdentity(expected.rawProject) === paramIdentity(current.rawProject) &&
    paramIdentity(expected.rawWorkflowId) ===
      paramIdentity(current.rawWorkflowId)
  )
}

function buildLink(rawProject: unknown, rawWorkflowId: unknown): ProjectLink {
  return {
    rawProject,
    rawWorkflowId,
    projectId: readParam(rawProject),
    hasWorkflowId: rawWorkflowId !== undefined,
    workflowId: readParam(rawWorkflowId),
  }
}

function readStashedProjectLink(): ProjectLink | null {
  hydratePreservedQuery(PROJECT_NAMESPACE)
  const stashedProject = getPreservedQueryParam(PROJECT_NAMESPACE, 'project')
  if (stashedProject === undefined) return null
  const stashedWorkflowId = getPreservedQueryParam(
    PROJECT_NAMESPACE,
    'workflowId',
  )
  return buildLink(stashedProject, stashedWorkflowId)
}

function ownsWorkflowIdStash(
  link: ProjectLink,
  initialWorkflowIdStash: string | undefined,
  stashedWorkflowId: string,
): boolean {
  return link.hasWorkflowId
    ? paramIdentity(stashedWorkflowId) === paramIdentity(link.rawWorkflowId)
    : stashedWorkflowId === initialWorkflowIdStash
}

function hasMatchingStashes(
  link: ProjectLink,
  initialStashes: InitialStashes,
): boolean {
  const stashedProject = readStashedProjectLink()
  if (stashedProject === null) {
    if (initialStashes.hadProjectStash) return false
  } else if (!isSameLink(link, stashedProject)) {
    return false
  }
  const stashedWorkflowId = getPreservedQueryParam(
    WORKFLOW_ID_NAMESPACE,
    'workflowId',
  )
  if (stashedWorkflowId === undefined) return true
  return ownsWorkflowIdStash(link, initialStashes.workflowId, stashedWorkflowId)
}

function clearOwnedStashes(
  link: ProjectLink,
  initialStashes: InitialStashes,
  clearWorkflowId: boolean,
) {
  const stashedProject = readStashedProjectLink()
  if (stashedProject !== null && isSameLink(link, stashedProject)) {
    clearPreservedQuery(PROJECT_NAMESPACE)
  }
  if (!clearWorkflowId) return
  const stashedWorkflowId = getPreservedQueryParam(
    WORKFLOW_ID_NAMESPACE,
    'workflowId',
  )
  if (
    stashedWorkflowId !== undefined &&
    ownsWorkflowIdStash(link, initialStashes.workflowId, stashedWorkflowId)
  ) {
    clearPreservedQuery(WORKFLOW_ID_NAMESPACE)
  }
}

/** Switches to the project named by `?project=` and opens `?workflowId=` from that project's list. */
export function useProjectWorkflowUrlLoader() {
  const router = useRouter()
  const projectsStore = useProjectsStore()
  const projectSwitchStore = useProjectSwitchStore()
  const workflowStore = useWorkflowStore()
  const toast = useToast()

  async function clearOwnedLink(
    link: ProjectLink,
    initialStashes: InitialStashes,
    clearWorkflowId: boolean,
  ) {
    if (!hasMatchingStashes(link, initialStashes)) return
    const query = { ...router.currentRoute.value.query }
    const routeMatches =
      'project' in query &&
      isSameLink(link, buildLink(query.project, query.workflowId))
    if (routeMatches) {
      delete query.project
      if (clearWorkflowId && link.hasWorkflowId) delete query.workflowId
      try {
        await router.replace({ query })
      } catch (cause) {
        reportError(cause, {
          surface: 'graph',
          errorType: 'error_clearing_project_workflow_link',
        })
      }
    }
    clearOwnedStashes(link, initialStashes, clearWorkflowId)
  }

  function readLinkParams(): ProjectLink | null {
    const query = router.currentRoute.value.query
    if ('project' in query) {
      return buildLink(query.project, query.workflowId)
    }
    if ('workflowId' in query) return null
    return readStashedProjectLink()
  }

  function findProjectWorkflow(projectId: string, workflowId: string) {
    return workflowStore.workflows.find((workflow) => {
      const meta = getProjectWorkflowMeta(workflow.instanceId)
      return meta?.id === workflowId && meta.projectId === projectId
    })
  }

  async function syncProjectList(): Promise<SyncWorkflowsOutcome> {
    const outcome = await workflowStore.syncWorkflowsOutcome()
    if (outcome === 'superseded' && workflowStore.isSyncLoading) {
      await until(() => workflowStore.isSyncLoading).toBe(false)
    }
    return outcome
  }

  function toastWorkflowNotFound(outcome: SyncWorkflowsOutcome): void {
    if (outcome === 'reported') return
    toast.error(
      t(
        outcome === 'failed'
          ? 'toastMessages.linkedWorkflowLoadFailed'
          : 'toastMessages.linkedWorkflowNotOpened',
      ),
    )
  }

  async function openProjectWorkflow(
    projectId: string,
    workflowId: string,
    isCurrent: () => boolean,
  ): Promise<void> {
    let workflow = findProjectWorkflow(projectId, workflowId)
    if (!workflow) {
      const outcome = await syncProjectList()
      if (!isCurrent()) return
      workflow = findProjectWorkflow(projectId, workflowId)
      if (!workflow) {
        toastWorkflowNotFound(outcome)
        return
      }
    }
    try {
      const opened = await useWorkflowService().openWorkflow(workflow, {
        initiator: 'user',
        isCurrent,
        presentsFailure: true,
      })
      if (!opened && isCurrent()) {
        toast.error(t('toastMessages.linkedWorkflowLoadFailed'))
      }
    } catch (cause) {
      if (isCurrent() && !isAbortError(cause)) {
        reportError(cause, {
          surface: 'graph',
          errorType: 'error_opening_project_workflow_link',
        })
        toast.error(t('toastMessages.linkedWorkflowLoadFailed'))
      }
    }
  }

  const isProjectsAvailable = () => projectsStore.available

  async function ensureProjectsAvailable(): Promise<
    'ready' | 'not_available' | 'failed' | 'superseded'
  > {
    if (isProjectsAvailable()) return 'ready'
    const result = await projectsStore.load()
    if (result === 'not_available' || result === 'superseded') return result
    return isProjectsAvailable() ? 'ready' : 'failed'
  }

  async function ensureProjectSelected(
    projectId: string,
    isDestinationSelected: () => boolean,
  ): Promise<ProjectSwitchOutcome> {
    if (isDestinationSelected()) return 'switched'
    if (projectSwitchStore.isSwitching) return 'failed'
    try {
      const outcome = await projectSwitchStore.switchToOutcome(projectId)
      if (outcome !== 'switched') return outcome
      return isDestinationSelected() ? 'switched' : 'failed'
    } catch (cause) {
      if (isAbortError(cause)) return 'stayed'
      reportError(cause, {
        surface: 'graph',
        errorType: 'error_opening_project_workflow_link',
      })
      return 'failed'
    }
  }

  async function openInNonDefaultProject(
    projectId: string,
    link: ProjectLink,
    initialStashes: InitialStashes,
    isDestinationSelected: () => boolean,
    isStillCurrent: () => boolean,
  ): Promise<'handled' | 'superseded'> {
    if (!link.hasWorkflowId) {
      await clearOwnedLink(link, initialStashes, true)
      return 'handled'
    }
    if (!link.workflowId) {
      await clearOwnedLink(link, initialStashes, true)
      toast.error(t('toastMessages.linkedWorkflowNotOpened'))
      return 'handled'
    }
    const isCurrent = () => isDestinationSelected() && isStillCurrent()
    await openProjectWorkflow(projectId, link.workflowId, isCurrent)
    if (!isStillCurrent()) return 'superseded'
    await clearOwnedLink(link, initialStashes, true)
    return 'handled'
  }

  async function switchAndOpenProject(
    destination: { id: string; is_default: boolean },
    link: ProjectLink,
    initialStashes: InitialStashes,
    isStillCurrent: () => boolean,
  ): Promise<'handled' | 'not_handled' | 'superseded'> {
    const expectedProjectId = destination.is_default
      ? undefined
      : destination.id
    const isDestinationSelected = () =>
      isProjectsAvailable() && currentProjectId() === expectedProjectId

    const switchOutcome = await ensureProjectSelected(
      destination.id,
      isDestinationSelected,
    )
    if (!isStillCurrent()) return 'superseded'
    if (switchOutcome !== 'switched') {
      await clearOwnedLink(link, initialStashes, true)
      if (switchOutcome === 'failed') toast.error(t('projects.errors.unknown'))
      return 'handled'
    }

    if (destination.is_default) {
      await clearOwnedLink(link, initialStashes, false)
      return 'not_handled'
    }

    return openInNonDefaultProject(
      destination.id,
      link,
      initialStashes,
      isDestinationSelected,
      isStillCurrent,
    )
  }

  async function loadProjectWorkflowFromUrl(): Promise<
    'handled' | 'not_handled' | 'superseded'
  > {
    if (!isCloud) return 'not_handled'
    const link = readLinkParams()
    if (!link) return 'not_handled'
    const initialStashes: InitialStashes = {
      hadProjectStash: readStashedProjectLink() !== null,
      workflowId: getPreservedQueryParam(WORKFLOW_ID_NAMESPACE, 'workflowId'),
    }
    const isStillCurrent = () =>
      isSameLink(link, readLinkParams()) &&
      hasMatchingStashes(link, initialStashes)

    const availability = await ensureProjectsAvailable()
    if (!isStillCurrent() || availability === 'superseded') return 'superseded'
    if (availability === 'not_available') {
      await clearOwnedLink(link, initialStashes, false)
      return 'not_handled'
    }
    if (availability === 'failed') {
      await clearOwnedLink(link, initialStashes, true)
      toast.error(t('projects.errors.unknown'))
      return 'handled'
    }

    const destination = link.projectId
      ? projectsStore.projects.find(({ id }) => id === link.projectId)
      : undefined
    if (!destination) {
      await clearOwnedLink(link, initialStashes, true)
      toast.error(t('projects.errors.notFound'))
      return 'handled'
    }

    return switchAndOpenProject(
      destination,
      link,
      initialStashes,
      isStillCurrent,
    )
  }

  return { loadProjectWorkflowFromUrl }
}
