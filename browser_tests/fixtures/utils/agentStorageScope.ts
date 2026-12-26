import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

const E2E_ACCOUNT_SUBJECT = 'test-user-e2e'

/** Scope Cloud agent storage keys take: the signed-in account, then the workspace. */
export function agentStorageScope(
  workspaceId = 'personal',
  accountSubject = E2E_ACCOUNT_SUBJECT,
): string {
  return `${encodeURIComponent(accountSubject)}:${workspaceId}`
}

/** Coach-seen keys for Cloud, scoped by account, and other distributions, scoped by workspace alone. */
export function agentOnboardedKeys(workspaceId = 'personal'): string[] {
  return [
    StorageKeys.agentOnboarded(agentStorageScope(workspaceId)),
    StorageKeys.agentOnboarded('personal'),
  ]
}
