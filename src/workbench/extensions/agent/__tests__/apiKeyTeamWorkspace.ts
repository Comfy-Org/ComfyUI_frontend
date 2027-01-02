import { onTestFinished, vi } from 'vitest'
import { computed } from 'vue'

import { provideCurrentUser } from '@/platform/auth/currentUserAccess'
import {
  setStorageAccountSubject,
  setStorageApiKeySubject,
} from '@/platform/workflow/persistence/base/storageKeys'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

/** Signs in with an API key validated for the given account, with no other identity, until the test finishes. */
export function signInWithApiKey(apiKeySubject: string): void {
  onTestFinished(
    provideCurrentUser(() => ({
      userEmail: computed(() => null),
      resolvedUserInfo: computed(() => null),
      isApiKeyLogin: computed(() => true),
      isLoggedIn: computed(() => true),
    })),
  )
  setStorageAccountSubject(null)
  setStorageApiKeySubject(apiKeySubject)
  onTestFinished(() => {
    setStorageAccountSubject(undefined)
    setStorageApiKeySubject(null)
  })
}

/** Signs in with an API key bound to a team workspace and initializes the real workspace store for it. */
export async function initializeApiKeyTeamWorkspace(
  workspaceId: string,
  apiKeySubject: string,
): Promise<void> {
  signInWithApiKey(apiKeySubject)
  vi.spyOn(workspaceApi, 'getCurrentWorkspace').mockResolvedValue({
    auth_method: 'cloud_api_key',
    id: workspaceId,
    name: 'Team',
    type: 'team',
    role: 'owner',
  })
  await useTeamWorkspaceStore().initialize()
}
