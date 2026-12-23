import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { mapOutputFileToAssetItem } from '@/platform/assets/adapters/outputAssetMappers'
import { useMediaAssetActions } from '@/platform/assets/composables/useMediaAssetActions'
import { assetService } from '@/platform/assets/services/assetService'
import {
  clearPreservedQuery,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'

const NAMESPACE = PRESERVED_QUERY_NAMESPACES.ASSET

/**
 * Opens the workflow that made a file from an `?asset=<asset id>` link, in a
 * new workflow tab. Inert unless `lineage_panel_enabled` is on.
 */
export function useAssetWorkflowUrlLoader() {
  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const toast = useToast()
  const { flags } = useFeatureFlags()
  const { openWorkflow } = useMediaAssetActions()

  function readAsset(id: unknown) {
    if (typeof id !== 'string' || !id) return Promise.resolve(undefined)
    return assetService
      .getAssetDetails(encodeURIComponent(id))
      .catch(() => undefined)
  }

  /** Reads `?asset=`, strips it, and opens the workflow of that file. */
  async function loadAssetWorkflowFromUrl() {
    if (!flags.lineagePanelEnabled) return
    hydratePreservedQuery(NAMESPACE)
    const query =
      mergePreservedQueryIntoQuery(NAMESPACE, route.query) ?? route.query
    clearPreservedQuery(NAMESPACE)
    if (!('asset' in query)) return

    const cleanQuery = { ...query }
    delete cleanQuery.asset
    await router.replace({ query: cleanQuery }).catch((error) => {
      console.warn('[useAssetWorkflowUrlLoader] Failed to clean URL:', error)
    })

    const asset = await readAsset(query.asset)
    if (asset) {
      await openWorkflow(mapOutputFileToAssetItem(asset))
      return
    }
    toast.warning(t('g.warning'), {
      description: t('mediaAsset.noWorkflowDataFound'),
      duration: 2000,
    })
  }

  return { loadAssetWorkflowFromUrl }
}
