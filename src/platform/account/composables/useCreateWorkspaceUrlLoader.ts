import { useRoute, useRouter } from 'vue-router'

import {
  clearPreservedQuery,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { useWorkspaceDialogs } from '@/platform/account/composables/useWorkspaceDialogs'

const NAMESPACE = PRESERVED_QUERY_NAMESPACES.CREATE_WORKSPACE

export function useCreateWorkspaceUrlLoader() {
  const route = useRoute()
  const router = useRouter()
  const { showTeamWorkspacesDialog } = useWorkspaceDialogs()

  async function loadCreateWorkspaceFromUrl() {
    hydratePreservedQuery(NAMESPACE)
    const mergedQuery = mergePreservedQueryIntoQuery(NAMESPACE, route.query)
    if (mergedQuery) {
      await router.replace({ query: mergedQuery })
    }

    const query = mergedQuery ?? route.query
    const param = query.create_workspace
    if (!param || typeof param !== 'string') return

    const newQuery = { ...route.query }
    delete newQuery.create_workspace
    router.replace({ query: newQuery }).catch((error) => {
      console.warn(
        '[useCreateWorkspaceUrlLoader] Failed to clean URL params:',
        error,
      )
    })
    clearPreservedQuery(NAMESPACE)

    try {
      await showTeamWorkspacesDialog()
    } catch (error) {
      console.error(
        '[useCreateWorkspaceUrlLoader] Failed to open create workspace dialog:',
        error,
      )
    }
  }

  return {
    loadCreateWorkspaceFromUrl,
  }
}
