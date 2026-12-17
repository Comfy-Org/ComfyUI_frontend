import type {
  WorkspacePendingInvite,
  WorkspaceMember
} from '@/platform/workspace/stores/teamWorkspaceStore'

/**
 * Storybook mock for `useTeamWorkspaceStore`.
 *
 * The real store pulls in workspace auth/network state that is unavailable in
 * Storybook. This stub resolves invites locally so the post-upgrade invite
 * block can be exercised without a backend.
 */
export function useTeamWorkspaceStore() {
  return {
    activeWorkspaceId: 'ws-studio',
    members: [] as WorkspaceMember[],
    pendingInvites: [] as WorkspacePendingInvite[],
    createInvite: async (email: string): Promise<WorkspacePendingInvite> => ({
      id: `inv-${email}`,
      email,
      inviteDate: new Date(0),
      expiryDate: new Date(0)
    })
  }
}
