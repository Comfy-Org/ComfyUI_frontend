import { storeToRefs } from 'pinia'

import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

export function useWorkspaceSwitch() {
  const workspaceStore = useTeamWorkspaceStore()
  const { activeWorkspace, isSwitching } = storeToRefs(workspaceStore)

  async function switchWorkspace(
    workspaceId: string,
    isCurrent?: () => boolean,
  ): Promise<boolean> {
    if (isCurrent?.() === false) return false
    if (!isSwitching.value && activeWorkspace.value?.id === workspaceId) {
      return true
    }

    try {
      return await workspaceStore.switchWorkspace(workspaceId, isCurrent)
    } catch {
      return false
    }
  }

  return {
    switchWorkspace,
  }
}
