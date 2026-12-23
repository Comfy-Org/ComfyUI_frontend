export const WORKSPACE_LINK_PARAM = 'workspace'

export type WorkspaceLinkRead =
  | { readonly status: 'absent' }
  | { readonly status: 'ok'; readonly workspaceId: string }
  | { readonly status: 'invalid' }

const WORKSPACE_ID = /^[A-Za-z0-9_-]{1,128}$/

export function isWorkspaceId(value: string): boolean {
  return WORKSPACE_ID.test(value)
}

const PARSE_BASE = 'https://workspace-link.invalid/'

function searchParamsOf(
  source: URL | URLSearchParams | string,
): URLSearchParams | undefined {
  if (source instanceof URLSearchParams) return source
  if (source instanceof URL) return source.searchParams
  try {
    return new URL(source, PARSE_BASE).searchParams
  } catch {
    return undefined
  }
}

export function readWorkspaceLink(
  source: URL | URLSearchParams | string,
): WorkspaceLinkRead {
  const params = searchParamsOf(source)
  if (!params) return { status: 'absent' }

  const values = params.getAll(WORKSPACE_LINK_PARAM)
  if (values.length === 0) return { status: 'absent' }
  if (values.length > 1) return { status: 'invalid' }

  const [value] = values
  if (!isWorkspaceId(value)) return { status: 'invalid' }

  return { status: 'ok', workspaceId: value }
}

export function withWorkspaceLink(url: URL, workspaceId: string): URL {
  if (!isWorkspaceId(workspaceId))
    throw new RangeError(`not a workspace id: ${workspaceId}`)
  const next = new URL(url.href)
  next.searchParams.set(WORKSPACE_LINK_PARAM, workspaceId)
  return next
}

export function withoutWorkspaceLink(url: URL): URL {
  const next = new URL(url.href)
  next.searchParams.delete(WORKSPACE_LINK_PARAM)
  return next
}
