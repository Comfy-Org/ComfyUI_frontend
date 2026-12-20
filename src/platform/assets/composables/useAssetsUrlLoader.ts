import { useRoute, useRouter } from 'vue-router'

import {
  clearPreservedQuery,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'

const NAMESPACE = PRESERVED_QUERY_NAMESPACES.ASSETS
const ASSETS_TAB_ID = 'assets'

export function useAssetsUrlLoader() {
  const route = useRoute()
  const router = useRouter()
  const sidebarTabStore = useSidebarTabStore()

  async function loadAssetsFromUrl() {
    hydratePreservedQuery(NAMESPACE)
    const query =
      mergePreservedQueryIntoQuery(NAMESPACE, route.query) ?? route.query
    const param = query.assets
    if (param === undefined) return

    const cleanQuery = { ...query }
    delete cleanQuery.assets
    const stripped = router.replace({ query: cleanQuery }).catch((error) => {
      console.warn('[useAssetsUrlLoader] Failed to clean URL params:', error)
    })
    clearPreservedQuery(NAMESPACE)

    if (param === '1') sidebarTabStore.activeSidebarTabId = ASSETS_TAB_ID

    await stripped
  }

  return {
    loadAssetsFromUrl,
  }
}
