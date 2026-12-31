import { parseUrl } from '@comfyorg/shared-frontend-utils/urlSafety'

import { getComfyPlatformBaseUrl } from '@/config/comfyApi'
import { i18n } from '@/i18n'

type PlatformFrameStep =
  | 'new'
  | 'update'
  | 'nodes'
  | 'models'
  | 'preinstall'
  | 'follow'

export interface PlatformFrameRequest {
  step: PlatformFrameStep
  startAtNodes?: boolean
  canvas?: 'empty' | 'workflow'
  deploymentId?: string
  handsOverWorkflow?: boolean
  projectId?: string
  releaseId?: string
  version?: number
}

export function platformFrameOrigin(): string | null {
  const url = parseUrl(getComfyPlatformBaseUrl())
  return url && (url.protocol === 'https:' || url.protocol === 'http:')
    ? url.origin
    : null
}

function platformBase(): string {
  return getComfyPlatformBaseUrl().replace(/\/+$/, '')
}

export function platformFrameUrl(
  request: PlatformFrameRequest,
  workspaceId: string | null,
): string {
  const url = new URL(`${platformBase()}/embed/custom-deployment`)
  url.searchParams.set('step', request.step)
  if (request.step === 'new' && request.startAtNodes)
    url.searchParams.set('start', 'nodes')
  if (request.step === 'new' && request.canvas)
    url.searchParams.set('canvas', request.canvas)
  if (workspaceId) url.searchParams.set('workspace', workspaceId)
  if (request.step === 'new' && request.projectId)
    url.searchParams.set('project', request.projectId)
  if (request.deploymentId)
    url.searchParams.set('deployment', request.deploymentId)
  if (request.step === 'follow' && request.releaseId) {
    url.searchParams.set('release', request.releaseId)
    if (request.version)
      url.searchParams.set('version', String(request.version))
  }
  url.searchParams.set('locale', i18n.global.locale.value)
  url.searchParams.set('parent', window.location.origin)
  return url.href
}

export function platformVersionPageUrl(
  version: { buildId: string; releaseId: string; workspaceId: string | null },
  section?: 'deployments',
): string {
  const build = encodeURIComponent(version.buildId)
  const release = encodeURIComponent(version.releaseId)
  const url = new URL(
    `${platformBase()}/profile/builds/${build}/releases/${release}`,
  )
  if (version.workspaceId)
    url.searchParams.set('workspace', version.workspaceId)
  if (section) url.hash = section
  return url.href
}
