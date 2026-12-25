const PROJECTS_OWNER_NOTICE_DISMISSED_KEY =
  'Comfy.Billing.projectsOwnerNoticeDismissed'

export function projectsOwnerNoticeDismissedKey(
  workspaceId: string | null | undefined,
  userId?: string | null,
): string {
  const scope = [userId, workspaceId].filter(Boolean).join('.')
  return scope
    ? `${PROJECTS_OWNER_NOTICE_DISMISSED_KEY}.${scope}`
    : PROJECTS_OWNER_NOTICE_DISMISSED_KEY
}
