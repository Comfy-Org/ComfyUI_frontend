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

function isWorkspaceBoundRail(): boolean {
  const rail = agentSettingsCredentialRail()
  return rail === 'api_key' || rail === 'desktop_host'
}

function isWorkspaceLookupSettled(): boolean {
  const store = useTeamWorkspaceStore()
  if (store.initState === 'loading') return false
  if (!isWorkspaceBoundRail()) return true
  return store.initState === 'ready' && store.activeWorkspaceId !== null
}

/** The agent storage scope, or null until the workspace lookup that decides it has settled; API-key and Desktop host credentials wait for an active workspace. */
export function settledAgentStorageScope(): string | null {
  return isWorkspaceLookupSettled() ? agentStorageScope() : null
}
