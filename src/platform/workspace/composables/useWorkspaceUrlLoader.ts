import { readWorkspaceLink } from '@comfyorg/account-core/workspaceLink'
import type { WorkspaceLinkRead } from '@comfyorg/account-core/workspaceLink'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import type { LocationQueryRaw } from 'vue-router'
import { useRoute, useRouter } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { isSafeExtensionBootActive } from '@/platform/customNodes/safeExtensionBoot'
import {
  clearPreservedQuery,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'

import { useWorkspaceSwitch } from './useWorkspaceSwitch'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const NAMESPACE = PRESERVED_QUERY_NAMESPACES.WORKSPACE

function readWorkspaceLinkFromQuery(
  query: LocationQueryRaw
): WorkspaceLinkRead | undefined {
  const raw = query.workspace
  if (raw === undefined) return undefined

  const values = Array.isArray(raw) ? raw : [raw]
  if (values.includes(null)) return { status: 'invalid' }

  return readWorkspaceLink(new URLSearchParams({ workspace: values.join(',') }))
}

export function useWorkspaceUrlLoader() {
  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const toast = useToast()
  const { switchWorkspace } = useWorkspaceSwitch()
  const { activeWorkspace, workspaceName } = storeToRefs(
    useTeamWorkspaceStore()
  )

  function notifyStayed() {
    toast.info(
      t(
        'workspace.deepLinkStayed',
        { workspaceName: workspaceName.value },
        { escapeParameter: false }
      )
    )
  }

  async function stripParam(query: LocationQueryRaw) {
    const cleanQuery = { ...query }
    delete cleanQuery.workspace
    try {
      await router.replace({ query: cleanQuery })
    } catch (error) {
      console.warn('[useWorkspaceUrlLoader] Failed to clean URL params:', error)
    }
    clearPreservedQuery(NAMESPACE)
  }

  async function loadWorkspaceFromUrl(): Promise<boolean> {
    hydratePreservedQuery(NAMESPACE)
    const query =
      mergePreservedQueryIntoQuery(NAMESPACE, route.query) ?? route.query
    const link = readWorkspaceLinkFromQuery(query)
    if (!link) return false

    if (link.status === 'absent') {
      await stripParam(query)
      return false
    }

    if (link.status === 'invalid') {
      await stripParam(query)
      notifyStayed()
      return false
    }

    if (link.workspaceId === activeWorkspace.value?.id) {
      await stripParam(query)
      return false
    }

    return switchFromLink(query, link.workspaceId)
  }

  async function switchFromLink(
    query: LocationQueryRaw,
    workspaceId: string
  ): Promise<boolean> {
    const keepSafeBoot = isSafeExtensionBootActive()
    await stripParam(keepSafeBoot ? { ...query, safe: '' } : query)
    if (await switchWorkspace(workspaceId)) return true
    if (keepSafeBoot) await stripParam(query)
    notifyStayed()
    return false
  }

  return {
    loadWorkspaceFromUrl
  }
}
