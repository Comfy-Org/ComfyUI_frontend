import { WORKSPACE_LINK_PARAM } from '@comfyorg/account-core/workspaceLink'
import { ref } from 'vue'
import type { LocationQuery } from 'vue-router'
import { useRoute, useRouter } from 'vue-router'

import { clearPreservedQuery } from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'

import { useWorkspaceSwitch } from '@/platform/workspace/composables/useWorkspaceSwitch'
import { readOpenCloudLaunch } from '@/platform/workspace/openCloudLaunch'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import {
  OPEN_CLOUD_PARAM,
  OPEN_CLOUD_SWITCH_STARTED,
  OPEN_CLOUD_SWITCH_TARGET_PARAM,
} from '@/platform/workspace/workspaceConstants'

/** Resolves the Workspace launch after Cloud has authenticated and loaded its workspace list. */
export function useOpenCloudWorkspace() {
  const route = useRoute()
  const router = useRouter()
  const workspaceStore = useTeamWorkspaceStore()
  const { switchWorkspace } = useWorkspaceSwitch()
  const selectionFailed = ref(false)

  async function clearWorkspaceOpen(
    isCurrent: () => boolean,
  ): Promise<boolean> {
    const query = { ...route.query }
    delete query[OPEN_CLOUD_PARAM]
    delete query[OPEN_CLOUD_SWITCH_TARGET_PARAM]
    delete query[WORKSPACE_LINK_PARAM]
    await router.replace({ query, hash: route.hash })
    if (!isCurrent()) return false
    clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKSPACE)
    workspaceStore.clearOpenCloudRecovery()
    return true
  }

  async function switchForLaunch(
    id: string,
    isCurrent: () => boolean,
  ): Promise<boolean> {
    await router.replace({
      hash: route.hash,
      query: {
        ...route.query,
        [OPEN_CLOUD_PARAM]: OPEN_CLOUD_SWITCH_STARTED,
        [OPEN_CLOUD_SWITCH_TARGET_PARAM]: id,
      },
    })
    if (
      route.query[OPEN_CLOUD_PARAM] !== OPEN_CLOUD_SWITCH_STARTED ||
      route.query[OPEN_CLOUD_SWITCH_TARGET_PARAM] !== id
    ) {
      return false
    }
    return switchWorkspace(id, isCurrent)
  }

  async function resolveWorkspaceOpen(
    onLaunch: (query: LocationQuery) => void,
    isCurrent: () => boolean,
  ): Promise<'ready' | 'switching' | 'choose_workspace'> {
    const launch = readOpenCloudLaunch(route.fullPath)
    if (!launch) return 'ready'
    onLaunch(route.query)
    const target = launch.targetId
    if (!target) return 'choose_workspace'
    if (target === workspaceStore.activeWorkspaceId) {
      await clearWorkspaceOpen(isCurrent)
      return 'ready'
    }
    if (
      launch.switching ||
      workspaceStore.wasOpenCloudWorkspaceRefused(target)
    ) {
      selectionFailed.value = true
      return 'choose_workspace'
    }
    if (await switchForLaunch(target, isCurrent)) return 'switching'
    if (isCurrent()) selectionFailed.value = true
    return 'choose_workspace'
  }

  async function chooseWorkspace(
    id: string,
    isCurrent: () => boolean,
  ): Promise<boolean> {
    if (!isCurrent()) return false
    selectionFailed.value = false
    if (id === workspaceStore.activeWorkspaceId) {
      return clearWorkspaceOpen(isCurrent)
    }
    const switched = await switchForLaunch(id, isCurrent)
    if (isCurrent()) selectionFailed.value = !switched
    return false
  }

  function getWorkspaceRetryPath(): string | undefined {
    if (!readOpenCloudLaunch(route.fullPath)) return undefined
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
    getWorkspaceRetryPath,
  }
}
