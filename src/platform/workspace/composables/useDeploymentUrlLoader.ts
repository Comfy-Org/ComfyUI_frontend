import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import type { LocationQueryRaw } from 'vue-router'
import { useRoute, useRouter } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import {
  clearPreservedQuery,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { safeSessionStorage } from '@/base/storage/safeStorage'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { WORKSPACE_STORAGE_KEYS } from '@/platform/workspace/workspaceConstants'

import { useWorkspaceSwitch } from './useWorkspaceSwitch'

const WORKSPACE_NAMESPACE = PRESERVED_QUERY_NAMESPACES.WORKSPACE
const DEPLOYMENT_NAMESPACE = PRESERVED_QUERY_NAMESPACES.DEPLOYMENT
const SWITCH_KEY = WORKSPACE_STORAGE_KEYS.DEPLOYMENT_LINK_SWITCH

const COMFY_CLOUD_LINK_VALUE = 'standard'

function readSingleLinkValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  const isStashedRepeatedValue = value.includes(',')
  return value && !isStashedRepeatedValue ? value : null
}

function linkQuery(routeQuery: LocationQueryRaw): LocationQueryRaw {
  hydratePreservedQuery(WORKSPACE_NAMESPACE)
  hydratePreservedQuery(DEPLOYMENT_NAMESPACE)
  const withWorkspace =
    mergePreservedQueryIntoQuery(WORKSPACE_NAMESPACE, routeQuery) ?? routeQuery
  return (
    mergePreservedQueryIntoQuery(DEPLOYMENT_NAMESPACE, withWorkspace) ??
    withWorkspace
  )
}

function takeSwitchTarget(): string | null {
  const id = safeSessionStorage.getItem(SWITCH_KEY)
  if (!safeSessionStorage.remove(SWITCH_KEY).ok) return null
  return id
}

function setSwitchTarget(workspaceId: string | null): boolean {
  if (workspaceId === null) {
    safeSessionStorage.removeItem(SWITCH_KEY)
    return true
  }
  return (
    safeSessionStorage.isPersistent &&
    safeSessionStorage.setItem(SWITCH_KEY, workspaceId) === 'ok'
  )
}

export function useDeploymentUrlLoader() {
  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const toast = useToast()
  const { isApiKeyLogin } = useCurrentUser()
  const { switchWorkspace } = useWorkspaceSwitch()
  const { activeWorkspace, workspaceName } = storeToRefs(
    useTeamWorkspaceStore()
  )
  const pickStore = useDeploymentPickStore()

  async function stripParams(
    query: LocationQueryRaw,
    keys: ('workspace' | 'deployment')[]
  ) {
    const cleanQuery = { ...query }
    for (const key of keys) delete cleanQuery[key]
    try {
      await router.replace({ query: cleanQuery })
    } catch (error) {
      console.warn(
        '[useDeploymentUrlLoader] Failed to clean URL params:',
        error
      )
    }
    if (keys.includes('workspace')) clearPreservedQuery(WORKSPACE_NAMESPACE)
    clearPreservedQuery(DEPLOYMENT_NAMESPACE)
  }

  function notifyWorkspaceRefused() {
    toast.error(
      t(
        'deploymentSwitcher.linkWorkspaceRefused',
        { workspaceName: workspaceName.value },
        { escapeParameter: false }
      ),
      { duration: 8000 }
    )
  }

  async function openWorkspace(
    query: LocationQueryRaw,
    workspaceId: string,
    switchedTo: string | null
  ): Promise<boolean> {
    if (switchedTo !== workspaceId && setSwitchTarget(workspaceId)) {
      if (await switchWorkspace(workspaceId)) return true
      setSwitchTarget(null)
    }
    await stripParams(query, ['workspace', 'deployment'])
    notifyWorkspaceRefused()
    return false
  }

  async function pickDeployment(
    query: LocationQueryRaw,
    linkValue: string
  ): Promise<boolean> {
    await stripParams(query, ['workspace', 'deployment'])
    const outcome = await pickStore.pickFromLink(
      linkValue === COMFY_CLOUD_LINK_VALUE ? null : linkValue
    )
    if (outcome.kind === 'timedOut') {
      toast.error(t('deploymentSwitcher.linkTimedOut'), { duration: 8000 })
    }
    if (outcome.kind === 'refused') {
      toast.error(t('deploymentSwitcher.linkRefused'), {
        description: outcome.message,
        duration: 8000
      })
    }
    return outcome.kind === 'picked'
  }

  async function loadDeploymentFromUrl(): Promise<boolean> {
    const query = linkQuery(route.query)
    const switchedTo = takeSwitchTarget()
    if (!('deployment' in query)) return false

    const workspaceId = readSingleLinkValue(query.workspace)
    const deploymentId = readSingleLinkValue(query.deployment)
    if (!workspaceId || !deploymentId || isApiKeyLogin.value) {
      await stripParams(query, ['deployment'])
      return false
    }
    if (activeWorkspace.value?.id !== workspaceId) {
      return openWorkspace(query, workspaceId, switchedTo)
    }
    return pickDeployment(query, deploymentId)
  }

  return {
    loadDeploymentFromUrl
  }
}
