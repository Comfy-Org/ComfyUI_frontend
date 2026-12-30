import { getAccountStorageScope } from '@/platform/workflow/persistence/base/storageKeys'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

/** The account storage scope, re-read by a reactive caller when the account or the active workspace changes. */
export function agentStorageScope(): string {
  void useTeamWorkspaceStore().activeWorkspaceId
  return getAccountStorageScope()
}
