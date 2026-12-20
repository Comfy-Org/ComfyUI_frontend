import { name, version } from '#package.json' with { type: 'json' }

import type { WebSession } from './sessionContracts'

export type RequestTarget = 'ingest' | 'resource'

export type RequestPrincipal =
  | { readonly kind: 'session'; readonly session: WebSession }
  | { readonly kind: 'firebase'; readonly getIdToken: () => Promise<string> }
  | { readonly kind: 'apiKey'; readonly apiKey: string }

export interface RequestAuthInput {
  readonly target: RequestTarget
  readonly method: string
  readonly workspaceId?: string
}

export interface RequestAuthorization {
  readonly headers: Readonly<Record<string, string>>
  readonly credentials?: 'include'
}

export type RequestAuthorizer = (
  principal: RequestPrincipal,
  input: RequestAuthInput,
) => Promise<RequestAuthorization>

export interface RequestAuthOptions {
  readonly getWorkspaceToken: (
    workspaceId: string | undefined,
  ) => Promise<string>
  readonly getInstallId?: () => string | null | undefined
}

export const COMFY_CLIENT = `${name}/${version}`

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS'])

function sessionHeaders(
  session: WebSession,
  { method, workspaceId }: RequestAuthInput,
  installId?: string | null,
): Record<string, string> {
  return {
    'X-Comfy-Client': COMFY_CLIENT,
    ...(installId ? { 'X-Comfy-Install-Id': installId } : {}),
    ...(workspaceId === undefined
      ? {}
      : { 'X-Comfy-Workspace-ID': workspaceId }),
    ...(SAFE_METHODS.has(method.toUpperCase())
      ? {}
      : { 'X-CSRF-Token': session.csrfToken }),
  }
}

export function createRequestAuthorizer({
  getWorkspaceToken,
  getInstallId,
}: RequestAuthOptions): RequestAuthorizer {
  return async function authorize(
    principal,
    input,
  ): Promise<RequestAuthorization> {
    switch (principal.kind) {
      case 'apiKey':
        return { headers: { 'X-API-KEY': principal.apiKey } }
      case 'firebase':
        return {
          headers: { Authorization: `Bearer ${await principal.getIdToken()}` },
        }
      case 'session':
        if (input.target === 'resource') {
          const token = await getWorkspaceToken(input.workspaceId)
          return { headers: { Authorization: `Bearer ${token}` } }
        }
        return {
          headers: sessionHeaders(principal.session, input, getInstallId?.()),
          credentials: 'include',
        }
    }
  }
}
