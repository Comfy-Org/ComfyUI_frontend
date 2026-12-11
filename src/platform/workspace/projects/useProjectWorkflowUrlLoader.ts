import { reportError } from '@comfyorg/telemetry/reportError'
import { useRoute, useRouter } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { isCloud } from '@/platform/distribution/types'
import {
  clearPreservedQuery,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery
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

function readParam(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/** Switches to the project named by `?project=` and opens `?workflowId=` from that project's list. */
export function useProjectWorkflowUrlLoader() {
  const route = useRoute()
  const router = useRouter()
  const projectsStore = useProjectsStore()
  const projectSwitchStore = useProjectSwitchStore()
  const workflowStore = useWorkflowStore()
  const toast = useToast()

  async function stripParams(params: string[], namespaces: string[]) {
    const query = { ...route.query }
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

  function findProjectWorkflow(workflowId: string) {
    return workflowStore.workflows.find(
      (workflow) =>
        getProjectWorkflowMeta(workflow.instanceId)?.id === workflowId
    )
  }

  async function openProjectWorkflow(
    workflowId: string,
    isDestinationSelected: () => boolean
  ): Promise<void> {
    let workflow = findProjectWorkflow(workflowId)
    if (!workflow) {
      await workflowStore.syncWorkflows()
      if (!isDestinationSelected()) return
      workflow = findProjectWorkflow(workflowId)
    }
    if (!workflow) {
      toast.error(t('toastMessages.linkedWorkflowNotOpened'))
      return
    }
    try {
      const opened = await useWorkflowService().openWorkflow(workflow, {
        initiator: 'user',
        isCurrent: isDestinationSelected
      })
      if (!opened && isDestinationSelected()) {
        toast.error(t('toastMessages.linkedWorkflowLoadFailed'))
      }
    } catch (cause) {
      if (isDestinationSelected() && !isAbortError(cause)) {
        reportError(cause, {
          surface: 'graph',
          errorType: 'error_opening_project_workflow_link'
        })
        toast.error(t('toastMessages.linkedWorkflowLoadFailed'))
      }
    }
  }

  function clearLinkParams() {
    return stripParams(
      ['project', 'workflowId'],
      [PROJECT_NAMESPACE, WORKFLOW_ID_NAMESPACE]
    )
  }

  function readLinkParams() {
    hydratePreservedQuery(PROJECT_NAMESPACE)
    const withProject =
      mergePreservedQueryIntoQuery(PROJECT_NAMESPACE, route.query) ??
      route.query
    if (withProject.project === undefined) return null

    hydratePreservedQuery(WORKFLOW_ID_NAMESPACE)
    const merged =
      mergePreservedQueryIntoQuery(WORKFLOW_ID_NAMESPACE, withProject) ??
      withProject

    return {
      projectId: readParam(merged.project),
      hasWorkflowId: merged.workflowId !== undefined,
      workflowId: readParam(merged.workflowId)
    }
  }

  async function ensureProjectSelected(
    projectId: string,
    isDestinationSelected: () => boolean
  ): Promise<boolean> {
    if (isDestinationSelected()) return true
    try {
      const switched = await projectSwitchStore.switchTo(projectId)
      return switched && isDestinationSelected()
    } catch (cause) {
      if (!isAbortError(cause)) {
        reportError(cause, {
          surface: 'graph',
          errorType: 'error_opening_project_workflow_link'
        })
      }
      return false
    }
  }

  const isProjectsAvailable = () => projectsStore.available

  async function ensureProjectsAvailable(): Promise<
    'ready' | 'not_available' | 'failed'
  > {
    if (isProjectsAvailable()) return 'ready'
    const result = await projectsStore.load()
    if (result === 'not_available') return 'not_available'
    return isProjectsAvailable() ? 'ready' : 'failed'
  }

  async function loadProjectWorkflowFromUrl(): Promise<boolean> {
    if (!isCloud) return false
    const link = readLinkParams()
    if (!link) return false

    const availability = await ensureProjectsAvailable()
    if (availability === 'not_available') {
      await stripParams(['project'], [PROJECT_NAMESPACE])
      return false
    }
    if (availability === 'failed') {
      await clearLinkParams()
      toast.error(t('projects.errors.unknown'))
      return true
    }

    const destination = link.projectId
      ? projectsStore.projects.find(({ id }) => id === link.projectId)
      : undefined
    if (!destination) {
      await clearLinkParams()
      toast.error(t('projects.errors.notFound'))
      return true
    }

    const expectedProjectId = destination.is_default
      ? undefined
      : destination.id
    const isDestinationSelected = () =>
      projectsStore.available && currentProjectId() === expectedProjectId

    if (!(await ensureProjectSelected(destination.id, isDestinationSelected))) {
      await clearLinkParams()
      return true
    }

    if (destination.is_default) {
      await stripParams(['project'], [PROJECT_NAMESPACE])
      return false
    }

    await clearLinkParams()
    if (!link.hasWorkflowId) return true
    if (!link.workflowId) {
      toast.error(t('toastMessages.linkedWorkflowNotOpened'))
      return true
    }

    await openProjectWorkflow(link.workflowId, isDestinationSelected)
    return true
  }

  return { loadProjectWorkflowFromUrl }
}
