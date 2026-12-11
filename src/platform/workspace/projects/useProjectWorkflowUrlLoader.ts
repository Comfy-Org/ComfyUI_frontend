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

  async function loadProjectWorkflowFromUrl(): Promise<boolean> {
    if (!isCloud) return false

    hydratePreservedQuery(PROJECT_NAMESPACE)
    const withProject =
      mergePreservedQueryIntoQuery(PROJECT_NAMESPACE, route.query) ??
      route.query
    if (withProject.project === undefined) return false

    hydratePreservedQuery(WORKFLOW_ID_NAMESPACE)
    const merged =
      mergePreservedQueryIntoQuery(WORKFLOW_ID_NAMESPACE, withProject) ??
      withProject

    const projectId = readParam(merged.project)
    const hasWorkflowId = merged.workflowId !== undefined
    const workflowId = readParam(merged.workflowId)

    if (!projectsStore.available) {
      await projectsStore.load()
    }
    if (!projectsStore.available) {
      await stripParams(['project'], [PROJECT_NAMESPACE])
      return false
    }

    const destination = projectId
      ? projectsStore.projects.find(({ id }) => id === projectId)
      : undefined
    if (!destination) {
      await stripParams(
        ['project', 'workflowId'],
        [PROJECT_NAMESPACE, WORKFLOW_ID_NAMESPACE]
      )
      toast.error(t('projects.errors.notFound'))
      return true
    }

    const expectedProjectId = destination.is_default
      ? undefined
      : destination.id
    const isDestinationSelected = () =>
      projectsStore.available && currentProjectId() === expectedProjectId

    if (!isDestinationSelected()) {
      try {
        const switched = await projectSwitchStore.switchTo(destination.id)
        if (!switched || !isDestinationSelected()) {
          await stripParams(
            ['project', 'workflowId'],
            [PROJECT_NAMESPACE, WORKFLOW_ID_NAMESPACE]
          )
          return true
        }
      } catch (cause) {
        await stripParams(
          ['project', 'workflowId'],
          [PROJECT_NAMESPACE, WORKFLOW_ID_NAMESPACE]
        )
        if (!isAbortError(cause)) {
          reportError(cause, {
            surface: 'graph',
            errorType: 'error_opening_project_workflow_link'
          })
        }
        return true
      }
    }

    if (destination.is_default) {
      await stripParams(['project'], [PROJECT_NAMESPACE])
      return false
    }

    await stripParams(
      ['project', 'workflowId'],
      [PROJECT_NAMESPACE, WORKFLOW_ID_NAMESPACE]
    )

    if (!hasWorkflowId) return true
    if (!workflowId) {
      toast.error(t('toastMessages.linkedWorkflowNotOpened'))
      return true
    }

    await openProjectWorkflow(workflowId, isDestinationSelected)
    return true
  }

  return { loadProjectWorkflowFromUrl }
}
