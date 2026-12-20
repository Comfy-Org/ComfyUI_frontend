import type {
  WorkspacePendingInvite,
  WorkspaceMember,
} from '@/platform/workspace/stores/teamWorkspaceStore'

export function useTeamWorkspaceStore() {
  return {
    members: [] as WorkspaceMember[],
    pendingInvites: [] as WorkspacePendingInvite[],
    createInvite: async (email: string): Promise<WorkspacePendingInvite> => ({
      id: `inv-${email}`,
      email,
      inviteDate: new Date(0),
      expiryDate: new Date(0),
    }),
  }
}
