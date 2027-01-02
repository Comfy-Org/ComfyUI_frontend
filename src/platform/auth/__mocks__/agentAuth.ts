import { vi } from 'vitest'

import type {
  agentSettingsAuthHeader as realAgentSettingsAuthHeader,
  agentSettingsCredentialRail as realAgentSettingsCredentialRail,
  agentSocketCredentialRail as realAgentSocketCredentialRail,
  agentSocketAuthParams as realAgentSocketAuthParams,
  ensureSignedIn as realEnsureSignedIn,
  hasAgentCredential as realHasAgentCredential,
  isWorkspaceBoundCredential as realIsWorkspaceBoundCredential,
  peekLastAgentCredential as realPeekLastAgentCredential,
  reportAgentSocketCredentialRefused as realReportAgentSocketCredentialRefused,
  withAgentAuth as realWithAgentAuth,
} from '@/platform/auth/agentAuth'

export const withAgentAuth = vi.fn<typeof realWithAgentAuth>(
  async (init) => init,
)

export const peekLastAgentCredential = vi.fn<
  typeof realPeekLastAgentCredential
>(() => null)

export const agentSettingsAuthHeader = vi.fn<
  typeof realAgentSettingsAuthHeader
>(async () => ({ Authorization: 'Bearer workspace-token' }))

export const agentSettingsCredentialRail = vi.fn<
  typeof realAgentSettingsCredentialRail
>(() => 'workspace_token')

export const agentSocketCredentialRail = vi.fn<
  typeof realAgentSocketCredentialRail
>(() => 'workspace_token')

export const agentSocketAuthParams = vi.fn<typeof realAgentSocketAuthParams>(
  async () => new URLSearchParams(),
)

export const hasAgentCredential = vi.fn<typeof realHasAgentCredential>(
  () => true,
)

export const isWorkspaceBoundCredential = vi.fn<
  typeof realIsWorkspaceBoundCredential
>(() => false)

export const ensureSignedIn = vi.fn<typeof realEnsureSignedIn>(async () => true)

export const reportAgentSocketCredentialRefused =
  vi.fn<typeof realReportAgentSocketCredentialRefused>()
