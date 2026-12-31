import { vi } from 'vitest'
import { computed } from 'vue'

import { provideCurrentUser } from '@/platform/auth/currentUserAccess'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

/** Signs in with an API key bound to a team workspace and initializes the real workspace store for it. */
export async function initializeApiKeyTeamWorkspace(
  workspaceId: string,
): Promise<void> {
  provideCurrentUser(() => ({
    userEmail: computed(() => null),
    resolvedUserInfo: computed(() => null),
    isApiKeyLogin: computed(() => true),
    isLoggedIn: computed(() => true),
  }))
  vi.spyOn(workspaceApi, 'getCurrentWorkspace').mockResolvedValue({
    auth_method: 'cloud_api_key',
    id: workspaceId,
    name: 'Team',
    type: 'team',
    role: 'owner',
  })
  await useTeamWorkspaceStore().initialize()
}
