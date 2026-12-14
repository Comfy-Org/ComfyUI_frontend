const E2E_ACCOUNT_SUBJECT = 'test-user-e2e'

export function agentStorageScope(workspaceId = 'personal'): string {
  return `${encodeURIComponent(E2E_ACCOUNT_SUBJECT)}:${workspaceId}`
}
