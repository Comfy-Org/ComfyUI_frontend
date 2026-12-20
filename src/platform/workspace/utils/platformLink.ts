import {
  isWorkspaceId,
  withWorkspaceLink,
} from '@comfyorg/account-core/workspaceLink'
import { parseUrl } from '@comfyorg/shared-frontend-utils/urlSafety'

import { getComfyPlatformBaseUrl } from '@/config/comfyApi'
import type { Distribution } from '@/platform/distribution/types'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const PLATFORM_LINK_SOURCE = {
  localhost: 'comfyui',
  desktop: 'comfy_desktop',
  cloud: 'comfy_cloud',
} as const satisfies Record<Distribution, string>

export type PlatformLinkSurface =
  | 'api-key-form'
  | 'custom-deployment-card'
  | 'deploy-installation-button'
  | 'deploy-setup-card'
  | 'deploy-to-comfy-api-card'
  | 'deployment-build-actions'
  | 'deployment-switcher'
  | 'errors-summary'
  | 'sign-in-dialog'
  | 'switch-deployment-card'

export function platformLinkRel(): 'noopener' | 'noopener noreferrer' {
  return __DISTRIBUTION__ === 'cloud' ? 'noopener' : 'noopener noreferrer'
}

export function platformLinkWindowFeatures(): string {
  return platformLinkRel().replace(' ', ',')
}

function runningBuild(): Distribution {
  return window.__comfyDesktop2 === undefined ? __DISTRIBUTION__ : 'desktop'
}

function tagged(
  url: URL,
  surface?: PlatformLinkSurface,
  correlationId?: string,
): URL {
  url.searchParams.set('utm_source', PLATFORM_LINK_SOURCE[runningBuild()])
  url.searchParams.set('utm_medium', 'app')
  if (surface) url.searchParams.set('utm_content', surface)
  if (correlationId) url.searchParams.set('correlation_id', correlationId)
  return url
}

export function tagPlatformUrl(
  href: string,
  surface?: PlatformLinkSurface,
  correlationId?: string,
): string {
  const url = parseUrl(href)
  return url ? tagged(url, surface, correlationId).href : href
}

export function inActiveWorkspace(url: URL): string {
  const workspaceId = useTeamWorkspaceStore().activeWorkspaceId
  if (!workspaceId || !isWorkspaceId(workspaceId)) return url.href
  return withWorkspaceLink(url, workspaceId).href
}

export function platformLink(
  path: `/${string}`,
  correlationId?: string,
): string {
  return inActiveWorkspace(
    tagged(
      new URL(`${getComfyPlatformBaseUrl()}${path}`),
      undefined,
      correlationId,
    ),
  )
}

export function platformSurfaceLink(
  path: `/${string}`,
  surface: PlatformLinkSurface,
  correlationId?: string,
): string {
  return inActiveWorkspace(
    tagged(
      new URL(`${getComfyPlatformBaseUrl()}${path}`),
      surface,
      correlationId,
    ),
  )
}
