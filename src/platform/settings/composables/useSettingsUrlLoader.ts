import type { SettingPanelType } from '@comfyorg/settings-core/types'
import { useRoute, useRouter } from 'vue-router'

import {
  clearPreservedQuery,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'

const NAMESPACE = PRESERVED_QUERY_NAMESPACES.SETTINGS

const DEEP_LINKABLE_PANELS: Record<string, SettingPanelType> = {
  'plan-credits': 'workspace',
  members: 'workspace-members',
  account: 'user',
  mcp: 'mcp',
}

const BILLING_PANEL: SettingPanelType = 'workspace'

/** Opens the Settings panel a `?settings=` deep link names, keeping Plans &
 * Credits closed when the link's `?workspace=` was refused. */
export function useSettingsUrlLoader() {
  const route = useRoute()
  const router = useRouter()
  const settingsDialog = useSettingsDialog()

  /** Strips `?settings=` and resolves once the clean URL has landed. */
  async function loadSettingsFromUrl({ workspaceLinkRefused = false } = {}) {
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

    const panel =
      typeof param === 'string' && Object.hasOwn(DEEP_LINKABLE_PANELS, param)
        ? DEEP_LINKABLE_PANELS[param]
        : undefined
    if (panel && !(workspaceLinkRefused && panel === BILLING_PANEL))
      settingsDialog.show(panel)

    await stripped
  }

  return {
    loadSettingsFromUrl,
  }
}
