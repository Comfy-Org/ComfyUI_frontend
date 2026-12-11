import { reportError } from '@comfyorg/telemetry/reportError'
import type { ProjectSwitchOutcome } from '@comfyorg/telemetry/types'
import { useRouter } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { isCloud } from '@/platform/distribution/types'
import {
  clearPreservedQuery,
  getPreservedQueryParam,
  hydratePreservedQuery
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import { getProjectWorkflowMeta } from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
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
  current: ProjectLink | null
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
    workflowId: readParam(rawWorkflowId)
  }
}

function readStashedProjectLink(): ProjectLink | null {
  hydratePreservedQuery(PROJECT_NAMESPACE)
  const stashedProject = getPreservedQueryParam(PROJECT_NAMESPACE, 'project')
  if (stashedProject === undefined) return null
  const stashedWorkflowId = getPreservedQueryParam(
    PROJECT_NAMESPACE,
    'workflowId'
  )
  return buildLink(stashedProject, stashedWorkflowId)
}

function ownsWorkflowIdStash(
  link: ProjectLink,
  initialWorkflowIdStash: string | undefined,
  stashedWorkflowId: string
): boolean {
  return link.hasWorkflowId
    ? paramIdentity(stashedWorkflowId) === paramIdentity(link.rawWorkflowId)
    : stashedWorkflowId === initialWorkflowIdStash
}

function hasMatchingStashes(
  link: ProjectLink,
  initialWorkflowIdStash: string | undefined
): boolean {
  const stashedProject = readStashedProjectLink()
  if (stashedProject !== null && !isSameLink(link, stashedProject)) {
    return false
  }
  const stashedWorkflowId = getPreservedQueryParam(
    WORKFLOW_ID_NAMESPACE,
    'workflowId'
  )
  if (stashedWorkflowId === undefined) return true
  return ownsWorkflowIdStash(link, initialWorkflowIdStash, stashedWorkflowId)
}

function clearOwnedStashes(
  link: ProjectLink,
  initialWorkflowIdStash: string | undefined,
  clearWorkflowId: boolean
) {
  const stashedProject = readStashedProjectLink()
  if (stashedProject !== null && isSameLink(link, stashedProject)) {
    clearPreservedQuery(PROJECT_NAMESPACE)
  }
  if (!clearWorkflowId) return
  const stashedWorkflowId = getPreservedQueryParam(
    WORKFLOW_ID_NAMESPACE,
    'workflowId'
  )
  if (
    stashedWorkflowId !== undefined &&
    ownsWorkflowIdStash(link, initialWorkflowIdStash, stashedWorkflowId)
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
    initialWorkflowIdStash: string | undefined,
    clearWorkflowId: boolean
  ) {
    if (!hasMatchingStashes(link, initialWorkflowIdStash)) return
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
          errorType: 'error_clearing_project_workflow_link'
        })
      }
    }
    clearOwnedStashes(link, initialWorkflowIdStash, clearWorkflowId)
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

  async function openProjectWorkflow(
    projectId: string,
    workflowId: string,
    isCurrent: () => boolean
  ): Promise<void> {
    let workflow = findProjectWorkflow(projectId, workflowId)
    if (!workflow) {
      await workflowStore.syncWorkflows()
      if (!isCurrent()) return
      workflow = findProjectWorkflow(projectId, workflowId)
    }
    if (!workflow) {
      toast.error(t('toastMessages.linkedWorkflowNotOpened'))
      return
    }
    try {
      const opened = await useWorkflowService().openWorkflow(workflow, {
        initiator: 'user',
        isCurrent
      })
      if (!opened && isCurrent()) {
        toast.error(t('toastMessages.linkedWorkflowLoadFailed'))
      }
    } catch (cause) {
      if (isCurrent() && !isAbortError(cause)) {
        reportError(cause, {
          surface: 'graph',
          errorType: 'error_opening_project_workflow_link'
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
    isDestinationSelected: () => boolean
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
        errorType: 'error_opening_project_workflow_link'
      })
      return 'failed'
    }
  }

  async function openInNonDefaultProject(
    projectId: string,
    link: ProjectLink,
    initialWorkflowIdStash: string | undefined,
    isDestinationSelected: () => boolean,
    isStillCurrent: () => boolean
  ): Promise<'handled' | 'superseded'> {
    if (!link.hasWorkflowId) {
      await clearOwnedLink(link, initialWorkflowIdStash, true)
      return 'handled'
    }
    if (!link.workflowId) {
      await clearOwnedLink(link, initialWorkflowIdStash, true)
      toast.error(t('toastMessages.linkedWorkflowNotOpened'))
      return 'handled'
    }
    const isCurrent = () => isDestinationSelected() && isStillCurrent()
    await openProjectWorkflow(projectId, link.workflowId, isCurrent)
    if (!isStillCurrent()) return 'superseded'
    await clearOwnedLink(link, initialWorkflowIdStash, true)
    return 'handled'
  }

  async function loadProjectWorkflowFromUrl(): Promise<
    'handled' | 'not_handled' | 'superseded'
  > {
    if (!isCloud) return 'not_handled'
    const link = readLinkParams()
    if (!link) return 'not_handled'
    const initialWorkflowIdStash = getPreservedQueryParam(
      WORKFLOW_ID_NAMESPACE,
      'workflowId'
    )
    const isStillCurrent = () =>
      isSameLink(link, readLinkParams()) &&
      hasMatchingStashes(link, initialWorkflowIdStash)

    const availability = await ensureProjectsAvailable()
    if (!isStillCurrent() || availability === 'superseded') return 'superseded'
    if (availability === 'not_available') {
      await clearOwnedLink(link, initialWorkflowIdStash, false)
      return 'not_handled'
    }
    if (availability === 'failed') {
      await clearOwnedLink(link, initialWorkflowIdStash, true)
      toast.error(t('projects.errors.unknown'))
      return 'handled'
    }

    const destination = link.projectId
      ? projectsStore.projects.find(({ id }) => id === link.projectId)
      : undefined
    if (!destination) {
      await clearOwnedLink(link, initialWorkflowIdStash, true)
      toast.error(t('projects.errors.notFound'))
      return 'handled'
    }

    const expectedProjectId = destination.is_default
      ? undefined
      : destination.id
    const isDestinationSelected = () =>
      isProjectsAvailable() && currentProjectId() === expectedProjectId

    const switchOutcome = await ensureProjectSelected(
      destination.id,
      isDestinationSelected
    )
    if (!isStillCurrent()) return 'superseded'
    if (switchOutcome !== 'switched') {
      await clearOwnedLink(link, initialWorkflowIdStash, true)
      if (switchOutcome === 'failed') toast.error(t('projects.errors.unknown'))
      return 'handled'
    }

    if (destination.is_default) {
      await clearOwnedLink(link, initialWorkflowIdStash, false)
      return 'not_handled'
    }

    return openInNonDefaultProject(
      destination.id,
      link,
      initialWorkflowIdStash,
      isDestinationSelected,
      isStillCurrent
    )
  }

  return { loadProjectWorkflowFromUrl }
}
