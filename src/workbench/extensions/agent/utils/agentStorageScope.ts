import {
  accountWorkspaceScope,
  getStorageAccountIdentity,
  getWorkspaceId,
} from '@/platform/workflow/persistence/base/storageKeys'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

function resolvedWorkspaceId(): string {
  const store = useTeamWorkspaceStore()
  const workspaceId = store.activeWorkspaceId
  if (!workspaceId) return getWorkspaceId()
  return store.activeWorkspace?.type === 'personal' ? 'personal' : workspaceId
}

/** The account and the workspace store's resolved workspace on every distribution; reactive to both. */
export function agentStorageScope(): string {
  return accountWorkspaceScope(
    getStorageAccountIdentity(),
    resolvedWorkspaceId(),
  )
}

/** The agent storage scope, or null while the workspace lookup that decides it is still loading. */
export function settledAgentStorageScope(): string | null {
  return useTeamWorkspaceStore().initState === 'loading'
    ? null
    : agentStorageScope()
}
