import { safeSessionStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import { storeToRefs } from 'pinia'
import { onScopeDispose, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { LocationQueryRaw } from 'vue-router'
import { useRoute, useRouter } from 'vue-router'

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

/**
 * One usable value: a non-empty string. Null for absent, empty, a bare
 * `?deployment` (null), and a repeated value (an array, or the stash's `,`
 * join of one), so a link that names two deployments picks neither.
 */
function readLinkValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  return value && !value.includes(',') ? value : null
}

/** The link's query: the URL's, plus what the sign-in redirect stashed. */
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

/**
 * The workspace this page switched to for a deployment link, taken once: the
 * next boot reads and drops it, so a switch that did not land is never tried
 * again.
 */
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

/**
 * Opens the deployment, or Comfy Cloud for `standard`, that a
 * `?workspace=<id>&deployment=<id>` link names.
 */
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

  /** Strips the given params, keeping the rest, and clears their stashes.
   * Must complete before a pick reloads the page, or the reload would run
   * the link again. */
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

  /**
   * In another workspace: switch there, keeping the link for the boot after
   * the switch's reload. Returns `true` when that reload is in flight.
   */
  async function openWorkspace(
    query: LocationQueryRaw,
    workspaceId: string,
    switchedTo: string | null,
    isCurrent?: () => boolean,
  ): Promise<boolean> {
    // A switch this link already made did not land: never reload again.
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

  /**
   * Reads the link and acts on it. Returns `true` when a reload is in flight
   * (a workspace switch or a pick), so the caller stops running loaders.
   */
  async function loadDeploymentFromUrl(
    isCurrent?: () => boolean,
  ): Promise<boolean> {
    if (isCurrent?.() === false) return false
    cancelDeploymentRetry()
    const query = linkQuery(route.query)
    const switchedTo = takeSwitchTarget()
    if (!('deployment' in query)) return false

    const workspaceId = readLinkValue(query.workspace)
    const deploymentId = readLinkValue(query.deployment)
    // `workspace` stays for its own loader, which opens the workspace alone.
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
