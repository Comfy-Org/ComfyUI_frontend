import { useRoute, useRouter } from 'vue-router'

import {
  clearPreservedQuery,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import type { SettingPanelType } from '@comfyorg/settings-core/types'

const NAMESPACE = PRESERVED_QUERY_NAMESPACES.SETTINGS

const DEEP_LINKABLE_PANELS: Record<string, SettingPanelType> = {
  'plan-credits': 'workspace',
  members: 'workspace-members',
  account: 'user'
}

export function useSettingsUrlLoader() {
  const route = useRoute()
  const router = useRouter()
  const settingsDialog = useSettingsDialog()

  async function loadSettingsFromUrl() {
    hydratePreservedQuery(NAMESPACE)
    const query =
      mergePreservedQueryIntoQuery(NAMESPACE, route.query) ?? route.query
    const param = query.settings
    if (param === undefined) return

    const cleanQuery = { ...query }
    delete cleanQuery.settings
    const stripped = router.replace({ query: cleanQuery }).catch((error) => {
      console.warn('[useSettingsUrlLoader] Failed to clean URL params:', error)
    })
    clearPreservedQuery(NAMESPACE)

    if (
      typeof param === 'string' &&
      param &&
      Object.hasOwn(DEEP_LINKABLE_PANELS, param)
    ) {
      settingsDialog.show(DEEP_LINKABLE_PANELS[param])
    }

    await stripped
  }

  return {
    loadSettingsFromUrl
  }
}
