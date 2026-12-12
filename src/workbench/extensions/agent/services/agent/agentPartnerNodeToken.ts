import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  desktopHostPartnerNodeToken,
  desktopHostUser,
  isDesktopHostSignedIn
} from '@/platform/auth/desktopHost/desktopHostSession'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

/** Header the local agent reads Desktop's partner-node token from. */
export const PARTNER_NODE_TOKEN_HEADER = 'X-Comfy-Partner-Node-Token'

// An optional extra: a slow Desktop bridge must not hold up the agent request.
const LOOKUP_TIMEOUT_MS = 2_000

/** Desktop's partner-node token for the tab's workspace, or undefined. Never throws. */
export async function agentPartnerNodeToken(): Promise<string | undefined> {
  if (!isDesktopHostSignedIn()) return undefined
  if (!useFeatureFlags().flags.partnerNodeTokenEnabled) return undefined
  const workspaceId =
    useTeamWorkspaceStore().activeWorkspaceId ??
    desktopHostUser.value?.workspaceId
  if (!workspaceId) return undefined
  let expiry: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      desktopHostPartnerNodeToken(workspaceId),
      new Promise<undefined>((resolve) => {
        expiry = setTimeout(() => resolve(undefined), LOOKUP_TIMEOUT_MS)
      })
    ])
  } catch {
    return undefined
  } finally {
    if (expiry !== undefined) clearTimeout(expiry)
  }
}
