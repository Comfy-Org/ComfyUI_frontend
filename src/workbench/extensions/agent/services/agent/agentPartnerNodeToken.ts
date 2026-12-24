import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  desktopHostPartnerNodeToken,
  desktopHostUser,
  isDesktopHostSignedIn,
} from '@/platform/auth/desktopHost/desktopHostSession'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

/** Header the local agent reads Desktop's partner-node token from. */
export const PARTNER_NODE_TOKEN_HEADER = 'X-Comfy-Partner-Node-Token'

const LOOKUP_TIMEOUT_MS = 2_000

/** Desktop's partner-node token for the tab's workspace, or undefined. Never throws. */
export async function agentPartnerNodeToken(
  signal?: AbortSignal,
): Promise<string | undefined> {
  if (signal?.aborted) return undefined
  if (!isDesktopHostSignedIn()) return undefined
  if (!useFeatureFlags().flags.partnerNodeTokenEnabled) return undefined
  const workspaceId =
    useTeamWorkspaceStore().activeWorkspaceId ??
    desktopHostUser.value?.workspaceId
  if (!workspaceId) return undefined
  let expiry: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  try {
    return await Promise.race([
      desktopHostPartnerNodeToken(workspaceId),
      new Promise<undefined>((resolve) => {
        expiry = setTimeout(() => resolve(undefined), LOOKUP_TIMEOUT_MS)
        onAbort = () => resolve(undefined)
        signal?.addEventListener('abort', onAbort, { once: true })
      }),
    ])
  } catch {
    return undefined
  } finally {
    if (expiry !== undefined) clearTimeout(expiry)
    if (onAbort) signal?.removeEventListener('abort', onAbort)
  }
}
