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

const BILLING_PANEL: SettingPanelType = 'workspace'

/**
 * Opens the Settings dialog on a named panel from a `?settings=` deep link
 * (e.g. `?settings=plan-credits`), so external surfaces like platform.comfy.org
 * can land users directly on the tab where they complete billing actions.
 *
 * Only values in `DEEP_LINKABLE_PANELS` open a panel; any other value is a
 * silent no-op with the param stripped. Plans & Credits stays closed when the
 * link's `?workspace=` was refused, so billing never opens for a workspace the
 * link did not name. Survives the login redirect via the preserved-query
 * system, like the top-up URL loader.
 */
export function useSettingsUrlLoader() {
  const route = useRoute()
  const router = useRouter()
  const settingsDialog = useSettingsDialog()

  /** Reads `?settings=`, strips it, and opens the mapped Settings panel.
   * Resolves once the strip has landed, so the loader that runs next reads a
   * query this one has already cleaned rather than restoring the param. */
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
    loadSettingsFromUrl
  }
}
