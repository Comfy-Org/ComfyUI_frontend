import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

const E2E_ACCOUNT_SUBJECT = 'test-user-e2e'

/** Scope agent storage keys take on every distribution: the signed-in account, then the workspace. */
export function agentStorageScope(
  workspaceId = 'personal',
  accountSubject = E2E_ACCOUNT_SUBJECT,
): string {
  return `${encodeURIComponent(accountSubject)}:${workspaceId}`
}

/** Coach-seen keys for the signed-in account in the workspace. */
export function agentOnboardedKeys(workspaceId = 'personal'): string[] {
  return [StorageKeys.agentOnboarded(agentStorageScope(workspaceId))]
}
