/** Fixture Cloud account every agent spec boots signed in as. */
const E2E_ACCOUNT_SUBJECT = 'test-user-e2e'

/** Scope Cloud agent storage keys take: the signed-in account, then the workspace. */
export function agentStorageScope(workspaceId = 'personal'): string {
  return `${encodeURIComponent(E2E_ACCOUNT_SUBJECT)}:${workspaceId}`
}
