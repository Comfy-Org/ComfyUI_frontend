import {
  readWorkspaceLink,
  WORKSPACE_LINK_PARAM
} from '@comfyorg/account-core/workspaceLink'
import { ref } from 'vue'
import type { LocationQuery } from 'vue-router'
import { useRoute, useRouter } from 'vue-router'

import { clearPreservedQuery } from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'

import { useWorkspaceSwitch } from '@/platform/workspace/composables/useWorkspaceSwitch'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import {
  OPEN_CLOUD_PARAM,
  OPEN_CLOUD_SWITCH_STARTED,
  OPEN_CLOUD_SWITCH_TARGET_PARAM
} from '@/platform/workspace/workspaceConstants'

/** Resolves the Workspace launch after Cloud has authenticated and loaded its workspace list. */
export function useOpenCloudWorkspace() {
  const route = useRoute()
  const router = useRouter()
  const workspaceStore = useTeamWorkspaceStore()
  const { switchWorkspace } = useWorkspaceSwitch()
  const selectionFailed = ref(false)

  async function clearWorkspaceOpen() {
    const query = { ...route.query }
    delete query[OPEN_CLOUD_PARAM]
    delete query[OPEN_CLOUD_SWITCH_TARGET_PARAM]
    delete query[WORKSPACE_LINK_PARAM]
    await router.replace({ query, hash: route.hash })
    clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKSPACE)
  }

  async function switchForLaunch(id: string): Promise<boolean> {
    await router.replace({
      hash: route.hash,
      query: {
        ...route.query,
        [OPEN_CLOUD_PARAM]: OPEN_CLOUD_SWITCH_STARTED,
        [OPEN_CLOUD_SWITCH_TARGET_PARAM]: id
      }
    })
    if (
      route.query[OPEN_CLOUD_PARAM] !== OPEN_CLOUD_SWITCH_STARTED ||
      route.query[OPEN_CLOUD_SWITCH_TARGET_PARAM] !== id
    ) {
      return false
    }
    return switchWorkspace(id)
  }

  async function resolveWorkspaceOpen(
    onLaunch: (query: LocationQuery) => void
  ): Promise<'ready' | 'switching' | 'choose_workspace'> {
    const launch = route.query[OPEN_CLOUD_PARAM]
    if (launch !== '1' && launch !== OPEN_CLOUD_SWITCH_STARTED) return 'ready'
    onLaunch(route.query)
    const link = readWorkspaceLink(route.fullPath)
    const requestedId = link.status === 'ok' ? link.workspaceId : undefined
    const target =
      launch === OPEN_CLOUD_SWITCH_STARTED
        ? (route.query[OPEN_CLOUD_SWITCH_TARGET_PARAM] ?? requestedId)
        : requestedId
    if (typeof target !== 'string') return 'choose_workspace'
    if (target === workspaceStore.activeWorkspaceId) {
      await clearWorkspaceOpen()
      return 'ready'
    }
    if (launch === OPEN_CLOUD_SWITCH_STARTED) {
      selectionFailed.value = true
      return 'choose_workspace'
    }
    return (await switchForLaunch(target)) ? 'switching' : 'choose_workspace'
  }

  async function chooseWorkspace(id: string): Promise<boolean> {
    selectionFailed.value = false
    if (id === workspaceStore.activeWorkspaceId) {
      await clearWorkspaceOpen()
      return true
    }
    selectionFailed.value = !(await switchForLaunch(id))
    return false
  }

  function getWorkspaceRetryPath(): string | undefined {
    const launch = route.query[OPEN_CLOUD_PARAM]
    if (launch !== '1' && launch !== OPEN_CLOUD_SWITCH_STARTED) return undefined
    const query = { ...route.query }
    query[OPEN_CLOUD_PARAM] = '1'
    delete query[OPEN_CLOUD_SWITCH_TARGET_PARAM]
    return router.resolve({ path: route.path, query, hash: route.hash })
      .fullPath
  }

  return {
    resolveWorkspaceOpen,
    chooseWorkspace,
    selectionFailed,
    getWorkspaceRetryPath
  }
}
