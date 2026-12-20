import { useRoute, useRouter } from 'vue-router'

import { isCloud } from '@/platform/distribution/types'
import {
  clearPreservedQuery,
  getPreservedQueryParam,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import {
  ComfyWorkflow,
  useWorkflowStore,
} from '@/platform/workflow/management/stores/workflowStore'

const WORKFLOWS_NAMESPACE = PRESERVED_QUERY_NAMESPACES.WORKFLOWS
const DEPLOYMENT_NAMESPACE = PRESERVED_QUERY_NAMESPACES.DEPLOYMENT

function isFolderName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value !== '' &&
    !value.includes('/') &&
    !value.includes('\\') &&
    !value.includes('..') &&
    !value.includes(',')
  )
}

export function useFolderWorkflowsUrlLoader() {
  const route = useRoute()
  const router = useRouter()
  const workflowStore = useWorkflowStore()

  function workflowsIn(folder: string): ComfyWorkflow[] {
    const prefix = `${ComfyWorkflow.basePath}${folder}/`
    const inFolder = workflowStore.persistedWorkflows.filter(({ path }) => {
      if (!path.startsWith(prefix)) return false
      const name = path.slice(prefix.length)
      return name.endsWith('.json') && !name.includes('/')
    })
    return inFolder.sort((a, b) =>
      a.fullFilename.localeCompare(b.fullFilename, undefined, {
        numeric: true,
        sensitivity: 'base',
      }),
    )
  }

  async function openInFront(folder: string): Promise<boolean> {
    try {
      await workflowStore.loadWorkflows()
      const workflows = workflowsIn(folder)
      if (workflows.length === 0) return false
      const opened = await useWorkflowService().openWorkflow(workflows[0])
      if (!opened) return false
      workflowStore.openWorkflowsInBackground({
        right: workflows.map((workflow) => workflow.path),
      })
      return true
    } catch (error) {
      reportError(error, {
        surface: 'graph',
        errorType: 'error_opening_link_folder_workflows',
      })
      return false
    }
  }

  function linkQuery() {
    hydratePreservedQuery(WORKFLOWS_NAMESPACE)
    return (
      mergePreservedQueryIntoQuery(WORKFLOWS_NAMESPACE, route.query) ??
      route.query
    )
  }

  function deploymentLinkPending(): boolean {
    return (
      'deployment' in route.query ||
      getPreservedQueryParam(DEPLOYMENT_NAMESPACE, 'deployment') !== undefined
    )
  }

  function dropParam() {
    if (isCloud && deploymentLinkPending()) return
    clearPreservedQuery(WORKFLOWS_NAMESPACE)
    if (!('workflows' in route.query)) return
    const query = { ...route.query }
    delete query.workflows
    void router.replace({ query })
  }

  async function openFolderWorkflowsFromUrl(): Promise<boolean> {
    const query = linkQuery()
    if (!('workflows' in query)) return false
    const folder = query.workflows
    const opened = isFolderName(folder) && (await openInFront(folder))
    dropParam()
    return opened
  }

  return { openFolderWorkflowsFromUrl }
}
