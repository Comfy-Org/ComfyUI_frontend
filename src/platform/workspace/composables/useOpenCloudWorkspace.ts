import {
  readWorkspaceLink,
  WORKSPACE_LINK_PARAM
} from '@comfyorg/account-core/workspaceLink'
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { clearPreservedQuery } from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'

import { useWorkspaceSwitch } from '@/platform/workspace/composables/useWorkspaceSwitch'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const OPEN_CLOUD_PARAM = 'workspace_open'
const SWITCH_STARTED = 'switching'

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
    delete query[WORKSPACE_LINK_PARAM]
    await router.replace({ query })
    clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKSPACE)
  }

  async function switchForLaunch(id: string): Promise<boolean> {
    await router.replace({
      query: {
        ...route.query,
        [OPEN_CLOUD_PARAM]: SWITCH_STARTED,
        [WORKSPACE_LINK_PARAM]: id
      }
    })
    if (
      route.query[OPEN_CLOUD_PARAM] !== SWITCH_STARTED ||
      route.query[WORKSPACE_LINK_PARAM] !== id
    ) {
      return false
    }
    return switchWorkspace(id)
  }

  async function resolveWorkspaceOpen(): Promise<
    'ready' | 'switching' | 'choose_workspace'
  > {
    const launch = route.query[OPEN_CLOUD_PARAM]
    if (launch !== '1' && launch !== SWITCH_STARTED) return 'ready'
    const link = readWorkspaceLink(route.fullPath)
    if (link.status !== 'ok') return 'choose_workspace'
    if (link.workspaceId === workspaceStore.activeWorkspaceId) {
      await clearWorkspaceOpen()
      return 'ready'
    }
    if (launch === SWITCH_STARTED) return 'choose_workspace'
    return (await switchForLaunch(link.workspaceId))
      ? 'switching'
      : 'choose_workspace'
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

  return { resolveWorkspaceOpen, chooseWorkspace, selectionFailed }
}
