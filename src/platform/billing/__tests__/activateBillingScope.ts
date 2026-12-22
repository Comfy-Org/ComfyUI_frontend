import { stubFirebaseAuthHarness } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

export function activateBillingScope(actorId: string, workspaceId: string) {
  stubFirebaseAuthHarness()
  Object.assign(useAuthStore(), { userId: actorId })
  Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: workspaceId })
}
