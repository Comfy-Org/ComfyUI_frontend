export const FREE_USE_NOTICE_DISMISSED_KEY =
  'Comfy.AgentPanel.freeUseNoticeDismissed'

export function freeUseNoticeDismissedKey(userId: string | undefined): string {
  return userId === undefined
    ? FREE_USE_NOTICE_DISMISSED_KEY
    : `${FREE_USE_NOTICE_DISMISSED_KEY}.${userId}`
}
