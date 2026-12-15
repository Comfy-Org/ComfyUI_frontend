import {
  isWorkspaceId,
  readWorkspaceLink
} from '@comfyorg/account-core/workspaceLink'

import {
  OPEN_CLOUD_PARAM,
  OPEN_CLOUD_SWITCH_STARTED,
  OPEN_CLOUD_SWITCH_TARGET_PARAM
} from './workspaceConstants'

import { NoWorkspaceAccessError } from '@/platform/remote/ingest/ingestApiError'

export class OpenCloudSsoChoiceRequired extends NoWorkspaceAccessError {
  constructor() {
    super('Choose a workspace to sign in with SSO')
    this.name = 'OpenCloudSsoChoiceRequired'
  }
}

/**
 * Reads only the query of a router path or full URL. Parsing the whole string
 * with `new URL` throws for a path such as `//`, which the URL parser takes
 * for a host-less protocol-relative URL.
 */
function querySearchParams(pathOrUrl: string): URLSearchParams {
  const [beforeHash] = pathOrUrl.split('#', 1)
  const queryStart = beforeHash.indexOf('?')
  return new URLSearchParams(
    queryStart === -1 ? '' : beforeHash.slice(queryStart + 1)
  )
}

export function readOpenCloudLaunch(path: string) {
  const searchParams = querySearchParams(path)
  const [phase, ...repeated] = searchParams.getAll(OPEN_CLOUD_PARAM)
  if (repeated.length || (phase !== '1' && phase !== OPEN_CLOUD_SWITCH_STARTED))
    return null

  const switching = phase === OPEN_CLOUD_SWITCH_STARTED
  if (switching) {
    const targets = searchParams.getAll(OPEN_CLOUD_SWITCH_TARGET_PARAM)
    if (targets.length) {
      const [target] = targets
      const targetId =
        targets.length === 1 && isWorkspaceId(target) ? target : null
      return { switching, targetId }
    }
  }

  const link = readWorkspaceLink(searchParams)
  return { switching, targetId: link.status === 'ok' ? link.workspaceId : null }
}
