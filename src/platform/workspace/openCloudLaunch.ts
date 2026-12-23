import {
  isWorkspaceId,
  readWorkspaceLink,
} from '@comfyorg/account-core/workspaceLink'

import { NoWorkspaceAccessError } from '@/platform/remote/ingest/ingestApiError'

import {
  OPEN_CLOUD_PARAM,
  OPEN_CLOUD_SWITCH_STARTED,
  OPEN_CLOUD_SWITCH_TARGET_PARAM,
} from './workspaceConstants'

export class OpenCloudSsoChoiceRequired extends NoWorkspaceAccessError {
  constructor() {
    super('Choose a workspace to sign in with SSO')
    this.name = 'OpenCloudSsoChoiceRequired'
  }
}

function querySearchParams(pathOrUrl: string): URLSearchParams {
  const [beforeHash] = pathOrUrl.split('#', 1)
  const queryStart = beforeHash.indexOf('?')
  return new URLSearchParams(
    queryStart === -1 ? '' : beforeHash.slice(queryStart),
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
