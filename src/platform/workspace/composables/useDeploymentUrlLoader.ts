import { storeToRefs } from 'pinia'
import { onScopeDispose, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { LocationQueryRaw } from 'vue-router'
import { useRoute, useRouter } from 'vue-router'

import { safeSessionStorage } from '@/base/storage/safeStorage'
import { useToast } from '@/components/ui/toast/toastStore'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import {
  clearPreservedQuery,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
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
    useTeamWorkspaceStore(),
  )
  const pickStore = useDeploymentPickStore()
  let pendingRetry:
    | { toastId: ReturnType<typeof toast.error>; isCurrent: () => boolean }
    | undefined
  const hasRetryableDeploymentLink = () => pendingRetry !== undefined

  function cancelDeploymentRetry() {
    const retry = pendingRetry
    pendingRetry = undefined
    if (retry) toast.dismiss(retry.toastId)
  }

  watch(
    () => route.fullPath,
    () => {
      if (pendingRetry?.isCurrent() === false) cancelDeploymentRetry()
    },
    { flush: 'sync' },
  )
  let disposed = false
  onScopeDispose(() => {
    disposed = true
    cancelDeploymentRetry()
  })

  function offerDeploymentRetry(isCurrent: () => boolean) {
    const retry: NonNullable<typeof pendingRetry> = {
      isCurrent,
      toastId: toast.error(t('deploymentSwitcher.linkTimedOut'), {
        duration: 8000,
        action: {
          label: t('deploymentSwitcher.reload'),
          onClick: () => {
            if (pendingRetry !== retry) return
            if (retry.isCurrent()) window.location.reload()
            else cancelDeploymentRetry()
          },
        },
      }),
    }
    pendingRetry = retry
  }

  async function stripParams(
    query: LocationQueryRaw,
    keys: ('workspace' | 'deployment')[],
    isCurrent?: () => boolean,
  ) {
    if (isCurrent?.() === false) return
    const cleanQuery = { ...query }
    for (const key of keys) delete cleanQuery[key]
    try {
      await router.replace({ query: cleanQuery, hash: route.hash })
    } catch (error) {
      console.warn(
        '[useDeploymentUrlLoader] Failed to clean URL params:',
        error,
      )
    }
    if (isCurrent?.() === false) return
    if (keys.includes('workspace')) clearPreservedQuery(WORKSPACE_NAMESPACE)
    clearPreservedQuery(DEPLOYMENT_NAMESPACE)
  }

  function notifyWorkspaceRefused() {
    toast.error(
      t(
        'deploymentSwitcher.linkWorkspaceRefused',
        { workspaceName: workspaceName.value },
        { escapeParameter: false },
      ),
      { duration: 8000 },
    )
  }

  async function openWorkspace(
    query: LocationQueryRaw,
    workspaceId: string,
    switchedTo: string | null,
    isCurrent?: () => boolean,
  ): Promise<boolean> {
    if (switchedTo !== workspaceId && setSwitchTarget(workspaceId)) {
      if (await switchWorkspace(workspaceId, isCurrent)) return true
      setSwitchTarget(null)
    }
    await stripParams(query, ['workspace', 'deployment'], isCurrent)
    if (isCurrent?.() !== false) notifyWorkspaceRefused()
    return false
  }

  async function pickDeployment(
    linkValue: string,
    isCurrent?: () => boolean,
  ): Promise<boolean> {
    const deploymentId = linkValue === COMFY_CLOUD_LINK_VALUE ? null : linkValue
    const { path, query } = route
    const launchHistoryPosition = window.history.state?.position
    let canceled = false
    let clearingLink = false
    const ownsPick = () => {
      const { workspace, deployment } = route.query
      const originalDestination =
        workspace === query.workspace && deployment === query.deployment
      const clearedDestination =
        clearingLink &&
        !('workspace' in route.query) &&
        !('deployment' in route.query)
      return (
        !disposed &&
        !canceled &&
        route.path === path &&
        window.history.state?.position === launchHistoryPosition &&
        (originalDestination || clearedDestination) &&
        isCurrent?.() !== false
      )
    }
    const stopWatching = watch(
      () => route.fullPath,
      () => {
        if (!ownsPick()) canceled = true
      },
      { flush: 'sync' },
    )
    const clearLink = async (signal?: AbortSignal) => {
      const mayClear = () => !signal?.aborted && ownsPick()
      if (!mayClear()) return
      clearingLink = true
      await stripParams(
        linkQuery(route.query),
        ['workspace', 'deployment'],
        mayClear,
      )
    }
    const outcome = await pickStore
      .pickFromLink(deploymentId, {
        isCurrent: ownsPick,
        beforeReload: clearLink,
      })
      .finally(stopWatching)
    if (outcome.kind === 'picked') return true
    if (outcome.kind === 'superseded' || !ownsPick()) return false

    if (outcome.kind === 'timedOut') {
      offerDeploymentRetry(ownsPick)
      return false
    }
    await clearLink()
    if (outcome.kind === 'refused' && ownsPick()) {
      toast.error(t('deploymentSwitcher.linkRefused'), {
        description: outcome.message,
        duration: 8000,
      })
    }
    return false
  }

  async function loadDeploymentFromUrl(
    isCurrent?: () => boolean,
  ): Promise<boolean> {
    if (isCurrent?.() === false) return false
    cancelDeploymentRetry()
    const query = linkQuery(route.query)
    const switchedTo = takeSwitchTarget()
    if (!('deployment' in query)) return false

    const workspaceId = readSingleLinkValue(query.workspace)
    const deploymentId = readSingleLinkValue(query.deployment)
    if (!workspaceId || !deploymentId || isApiKeyLogin.value) {
      await stripParams(query, ['deployment'], isCurrent)
      return false
    }
    if (activeWorkspace.value?.id !== workspaceId) {
      return openWorkspace(query, workspaceId, switchedTo, isCurrent)
    }
    return pickDeployment(deploymentId, isCurrent)
  }

  return {
    loadDeploymentFromUrl,
    hasRetryableDeploymentLink,
    cancelDeploymentRetry,
  }
}
