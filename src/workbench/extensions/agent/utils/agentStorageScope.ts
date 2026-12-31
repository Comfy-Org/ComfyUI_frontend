import { agentSettingsCredentialRail } from '@/platform/auth/agentAuth'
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

function isWorkspaceLookupSettled(): boolean {
  const { initState } = useTeamWorkspaceStore()
  if (initState === 'loading') return false
  return initState === 'ready' || agentSettingsCredentialRail() !== 'api_key'
}

/** The agent storage scope, or null until the workspace lookup that decides it has settled; an API key waits for a resolved workspace. */
export function settledAgentStorageScope(): string | null {
  return isWorkspaceLookupSettled() ? agentStorageScope() : null
}
