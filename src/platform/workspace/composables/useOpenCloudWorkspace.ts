import {
  readWorkspaceLink,
  WORKSPACE_LINK_PARAM
} from '@comfyorg/account-core/workspaceLink'
import { useRoute, useRouter } from 'vue-router'

import { clearPreservedQuery } from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'

import { useWorkspaceSwitch } from '@/platform/workspace/composables/useWorkspaceSwitch'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const OPEN_CLOUD_PARAM = 'workspace_open'

/** Resolves the Workspace launch after Cloud has authenticated and loaded its workspace list. */
export function useOpenCloudWorkspace() {
  const route = useRoute()
  const router = useRouter()
  const workspaceStore = useTeamWorkspaceStore()
  const { switchWorkspace } = useWorkspaceSwitch()

  async function clearWorkspaceOpen() {
    const query = { ...route.query }
    delete query[OPEN_CLOUD_PARAM]
    delete query[WORKSPACE_LINK_PARAM]
    await router.replace({ query })
    clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKSPACE)
  }

  async function resolveWorkspaceOpen(): Promise<
    'ready' | 'switching' | 'choose_workspace'
  > {
    if (route.query[OPEN_CLOUD_PARAM] !== '1') return 'ready'
    const link = readWorkspaceLink(route.fullPath)
    if (link.status !== 'ok') return 'choose_workspace'
    if (link.workspaceId === workspaceStore.activeWorkspaceId) {
      await clearWorkspaceOpen()
      return 'ready'
    }
    return (await switchWorkspace(link.workspaceId))
      ? 'switching'
      : 'choose_workspace'
  }

  async function chooseWorkspace(id: string): Promise<boolean> {
    if (id === workspaceStore.activeWorkspaceId) {
      await clearWorkspaceOpen()
      return true
    }
    await router.replace({
      query: { ...route.query, [WORKSPACE_LINK_PARAM]: id }
    })
    await switchWorkspace(id)
    return false
  }

  return { resolveWorkspaceOpen, chooseWorkspace }
}
