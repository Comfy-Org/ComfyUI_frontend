import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  desktopHostPartnerNodeToken,
  desktopHostUser,
  isDesktopHostSignedIn
} from '@/platform/auth/desktopHost/desktopHostSession'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

/**
 * Header the local agent reads Desktop's partner-node token from. The agent
 * keeps the newest one and hands it to comfy-cli as `COMFY_PARTNER_NODE_TOKEN`,
 * so a partner node queued late in a long turn is not refused once the
 * 15-minute Desktop sign-in token has expired.
 */
export const PARTNER_NODE_TOKEN_HEADER = 'X-Comfy-Partner-Node-Token'

/**
 * Desktop's renewable partner-node token for the tab's workspace (the same
 * workspace the agent's sign-in credential is for), or undefined when Desktop
 * is not signed in, the flag is off, or Desktop has none. Never throws: a
 * missing token leaves the request on the sign-in credential alone.
 *
 * REST only: the events socket cannot carry headers, and every turn starts
 * with a REST request, which is where the agent picks the token up.
 */
export async function agentPartnerNodeToken(): Promise<string | undefined> {
  if (!isDesktopHostSignedIn()) return undefined
  if (!useFeatureFlags().flags.partnerNodeTokenEnabled) return undefined
  const workspaceId =
    useTeamWorkspaceStore().activeWorkspaceId ??
    desktopHostUser.value?.workspaceId
  if (!workspaceId) return undefined
  try {
    return await desktopHostPartnerNodeToken(workspaceId)
  } catch {
    return undefined
  }
}
