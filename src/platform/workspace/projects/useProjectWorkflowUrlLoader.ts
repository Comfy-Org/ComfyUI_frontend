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
const MAX_PROJECTS_LOAD_ATTEMPTS = 3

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

/** Switches to the project named by `?project=` and opens `?workflowId=` from that project's list. */
export function useProjectWorkflowUrlLoader() {
  const router = useRouter()
  const projectsStore = useProjectsStore()
  const projectSwitchStore = useProjectSwitchStore()
  const workflowStore = useWorkflowStore()
  const toast = useToast()

  async function stripParams(params: string[], namespaces: string[]) {
    const query = { ...router.currentRoute.value.query }
    let changed = false
    for (const param of params) {
      if (param in query) {
        delete query[param]
        changed = true
      }
    }
    if (changed) {
      try {
        await router.replace({ query })
      } catch (cause) {
        reportError(cause, {
          surface: 'graph',
          errorType: 'error_clearing_project_workflow_link'
        })
      }
    }
    for (const namespace of namespaces) {
      clearPreservedQuery(namespace)
    }
  }

  function clearLinkParams(link: ProjectLink) {
    return stripParams(
      link.hasWorkflowId ? ['project', 'workflowId'] : ['project'],
      [PROJECT_NAMESPACE, WORKFLOW_ID_NAMESPACE]
    )
  }

  function readLinkParams(): ProjectLink | null {
    const query = router.currentRoute.value.query
    if ('project' in query) {
      return buildLink(query.project, query.workflowId)
    }
    if ('workflowId' in query) return null

    hydratePreservedQuery(PROJECT_NAMESPACE)
    const stashedProject = getPreservedQueryParam(PROJECT_NAMESPACE, 'project')
    if (stashedProject === undefined) return null

    const stashedWorkflowId = getPreservedQueryParam(
      PROJECT_NAMESPACE,
      'workflowId'
    )
    return buildLink(stashedProject, stashedWorkflowId)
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
    'ready' | 'not_available' | 'failed'
  > {
    if (isProjectsAvailable()) return 'ready'
    let result: Awaited<ReturnType<typeof projectsStore.load>> = 'failed'
    for (let attempt = 0; attempt < MAX_PROJECTS_LOAD_ATTEMPTS; attempt++) {
      result = await projectsStore.load()
      if (result !== 'superseded' || isProjectsAvailable()) break
    }
    if (result === 'not_available') return 'not_available'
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
    isDestinationSelected: () => boolean,
    isStillCurrent: () => boolean
  ): Promise<'handled' | 'superseded'> {
    if (!link.hasWorkflowId) {
      await clearLinkParams(link)
      return 'handled'
    }
    if (!link.workflowId) {
      await clearLinkParams(link)
      toast.error(t('toastMessages.linkedWorkflowNotOpened'))
      return 'handled'
    }
    const isCurrent = () => isDestinationSelected() && isStillCurrent()
    await openProjectWorkflow(projectId, link.workflowId, isCurrent)
    if (!isStillCurrent()) return 'superseded'
    await clearLinkParams(link)
    return 'handled'
  }

  async function loadProjectWorkflowFromUrl(): Promise<
    'handled' | 'not_handled' | 'superseded'
  > {
    if (!isCloud) return 'not_handled'
    const link = readLinkParams()
    if (!link) return 'not_handled'
    const isStillCurrent = () => isSameLink(link, readLinkParams())

    const availability = await ensureProjectsAvailable()
    if (!isStillCurrent()) return 'superseded'
    if (availability === 'not_available') {
      await stripParams(['project'], [PROJECT_NAMESPACE])
      return 'not_handled'
    }
    if (availability === 'failed') {
      await clearLinkParams(link)
      toast.error(t('projects.errors.unknown'))
      return 'handled'
    }

    const destination = link.projectId
      ? projectsStore.projects.find(({ id }) => id === link.projectId)
      : undefined
    if (!destination) {
      await clearLinkParams(link)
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
      await clearLinkParams(link)
      if (switchOutcome === 'failed') toast.error(t('projects.errors.unknown'))
      return 'handled'
    }

    if (destination.is_default) {
      await stripParams(['project'], [PROJECT_NAMESPACE])
      return 'not_handled'
    }

    return openInNonDefaultProject(
      destination.id,
      link,
      isDestinationSelected,
      isStillCurrent
    )
  }

  return { loadProjectWorkflowFromUrl }
}
