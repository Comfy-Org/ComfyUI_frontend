import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { stubFirebaseAuthHarness } from '@/platform/auth/__tests__/stubAccountIdentityPort'

export function activateBillingScope(actorId: string, workspaceId: string) {
  stubFirebaseAuthHarness()
  Object.assign(useAuthStore(), { userId: actorId })
  Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: workspaceId })
}
