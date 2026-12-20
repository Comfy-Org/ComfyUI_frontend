import type {
  OAuthConsentChallenge as GeneratedOAuthConsentChallenge,
  OAuthConsentChallengeWorkspace,
  OAuthConsentVerifiedClient,
} from '@comfyorg/ingest-types'
import {
  zErrorResponse,
  zOAuthConsentVerifiedClient,
} from '@comfyorg/ingest-types/zod'

import { isLoopbackHost } from '@/utils/loopbackHost'

export type OAuthWorkspace = OAuthConsentChallengeWorkspace

type SurfacedOnlyByNewerBackends =
  | 'resource_display_name'
  | 'redirect_uri'
  | 'client_provenance'

export type OAuthConsentChallenge = Omit<
  GeneratedOAuthConsentChallenge,
  SurfacedOnlyByNewerBackends
> &
  Partial<Pick<GeneratedOAuthConsentChallenge, SurfacedOnlyByNewerBackends>> & {
    client_application_type?: 'native' | 'web'
    user_email?: string
    user_display_name?: string
    account_sign_in?: { workspace_id: string }
  }

export function isFirstPartyClient(
  challenge: Pick<OAuthConsentChallenge, 'client_provenance'>,
): boolean {
  return challenge.client_provenance === 'first_party'
}

const verifiedClientIcons: Partial<
  Record<OAuthConsentVerifiedClient['platform'], string>
> = {
  chatgpt: 'icon-[comfy--openai]',
  claude: 'icon-[comfy--anthropic]',
  cursor: 'icon-[comfy--cursor]',
}

export function verifiedClientIcon(
  platform: OAuthConsentVerifiedClient['platform'],
): string | undefined {
  return verifiedClientIcons[platform]
}

export function verifiedClient(
  challenge: Pick<
    OAuthConsentChallenge,
    'client_provenance' | 'verified_client'
  >,
): OAuthConsentVerifiedClient | undefined {
  if (challenge.client_provenance !== 'dynamic') return undefined
  const parsed = zOAuthConsentVerifiedClient.safeParse(
    challenge.verified_client,
  )
  if (!parsed.success || !parsed.data.display_name.trim()) return undefined
  return parsed.data
}

export function redirectHost(uri: string | undefined): string | undefined {
  if (!uri) return undefined
  try {
    const { protocol, hostname } = new URL(uri)
    const isWebHost =
      (protocol === 'https:' || protocol === 'http:') &&
      !isLoopbackHost(hostname)
    return isWebHost ? hostname : undefined
  } catch {
    return undefined
  }
}

export type OAuthConsentDecisionParams = {
  oauthRequestId: string
  csrfToken: string
  decision: 'allow' | 'deny'
  workspaceId: string
  expectedRedirectUri?: string
}

const EXECUTABLE_SCHEMES: ReadonlySet<string> = new Set([
  'javascript:',
  'data:',
  'blob:',
  'vbscript:',
  'about:',
])

export class OAuthApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message)
    this.name = 'OAuthApiError'
  }
}

async function readApiError(response: Response): Promise<OAuthApiError> {
  const body: unknown = await response.json().catch(() => null)
  const parsed = zErrorResponse.partial().safeParse(body).data
  return new OAuthApiError(
    parsed?.message ?? response.statusText,
    response.status,
    parsed?.code,
  )
}

function assertChallenge(
  value: unknown,
): asserts value is OAuthConsentChallenge {
  if (typeof value !== 'object' || value === null) {
    throw new Error('OAuth consent challenge is invalid')
  }

  const challenge = value as Partial<OAuthConsentChallenge>
  if (
    typeof challenge.oauth_request_id !== 'string' ||
    typeof challenge.csrf_token !== 'string' ||
    typeof challenge.client_display_name !== 'string' ||
    !Array.isArray(challenge.scopes) ||
    !challenge.scopes.every((scope) => typeof scope === 'string') ||
    !Array.isArray(challenge.workspaces) ||
    !challenge.workspaces.every(isValidWorkspace) ||
    !isOptionalString(challenge.user_email) ||
    !isOptionalString(challenge.user_display_name) ||
    !isOptionalAccountSignIn(challenge.account_sign_in)
  ) {
    throw new Error('OAuth consent challenge is invalid')
  }
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string'
}

function isOptionalAccountSignIn(value: unknown): boolean {
  if (value === undefined) return true
  if (typeof value !== 'object' || value === null) return false
  const { workspace_id } = value as { workspace_id?: unknown }
  return typeof workspace_id === 'string' && workspace_id !== ''
}

function isValidWorkspace(value: unknown): value is OAuthWorkspace {
  if (typeof value !== 'object' || value === null) return false
  const workspace = value as Partial<OAuthWorkspace>
  return (
    typeof workspace.id === 'string' &&
    typeof workspace.name === 'string' &&
    (workspace.type === 'personal' || workspace.type === 'team') &&
    (workspace.role === 'owner' || workspace.role === 'member')
  )
}

export async function fetchOAuthConsentChallenge(
  oauthRequestId: string,
): Promise<OAuthConsentChallenge> {
  const response = await fetch(
    `/oauth/authorize?oauth_request_id=${encodeURIComponent(oauthRequestId)}`,
    {
      method: 'GET',
      credentials: 'include',
    },
  )

  if (!response.ok) {
    throw await readApiError(response)
  }

  const challenge: unknown = await response.json()
  assertChallenge(challenge)
  return challenge
}

export async function submitOAuthConsentDecision({
  oauthRequestId,
  csrfToken,
  decision,
  workspaceId,
  expectedRedirectUri,
}: OAuthConsentDecisionParams): Promise<void> {
  const response = await fetch('/oauth/authorize', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      oauth_request_id: oauthRequestId,
      csrf_token: csrfToken,
      decision,
      workspace_id: workspaceId,
    }),
  })

  if (!response.ok) {
    throw await readApiError(response)
  }

  const body: unknown = await response.json()
  const redirectUrl = (body as { redirect_url?: unknown } | null)?.redirect_url
  if (typeof redirectUrl !== 'string') {
    throw new Error('OAuth consent response did not include redirect_url')
  }

  const parseTarget = () => {
    try {
      return new URL(redirectUrl, globalThis.location.origin)
    } catch (err) {
      throw new Error('OAuth consent redirect_url is not a valid URL', {
        cause: err,
      })
    }
  }
  const target = parseTarget()
  if (EXECUTABLE_SCHEMES.has(target.protocol)) {
    throw new Error('OAuth consent redirect_url has an unsafe scheme')
  }
  if (expectedRedirectUri) {
    const parseExpected = () => {
      try {
        return new URL(expectedRedirectUri)
      } catch (err) {
        throw new Error(
          'OAuth consent challenge redirect_uri is not a valid URL',
          { cause: err },
        )
      }
    }
    const expected = parseExpected()
    const matchesRegistration =
      target.protocol === expected.protocol &&
      target.host === expected.host &&
      target.pathname === expected.pathname
    if (!matchesRegistration) {
      throw new Error(
        'OAuth consent redirect_url does not match the registered redirect_uri',
      )
    }
  } else if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new Error('OAuth consent redirect_url has an unsafe scheme')
  }

  globalThis.location.href = target.href
}
