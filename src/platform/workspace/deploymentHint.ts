import { safeLocalStorage } from '@comfyorg/shared-frontend-utils/safeStorage'

import { getPreservedQueryParam } from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { WORKSPACE_STORAGE_KEYS } from '@/platform/workspace/workspaceConstants'

const COMFY_CLOUD = 'cloud'

/** Where this browser's next boot in a workspace runs, per its hint. */
export type DeploymentHint = 'deployment' | 'cloud' | 'unconfirmed' | 'unknown'

function scopeSuffix(workspaceId: string, projectId?: string): string {
  return projectId ? `${workspaceId}:${projectId}` : workspaceId
}

function hintKey(workspaceId: string, projectId?: string): string {
  return `${WORKSPACE_STORAGE_KEYS.DEPLOYMENT_HINT_PREFIX}${scopeSuffix(workspaceId, projectId)}`
}

function unconfirmedCloudKey(workspaceId: string, projectId?: string): string {
  return `${WORKSPACE_STORAGE_KEYS.UNCONFIRMED_CLOUD_HINT_PREFIX}${scopeSuffix(workspaceId, projectId)}`
}

/** Reads this browser's deployment hint for the workspace (and optional non-default project); `unknown` when none is recorded or storage is unreadable. */
export function readDeploymentHint(
  workspaceId: string | null,
  projectId?: string,
): DeploymentHint {
  if (workspaceId === null) return 'unknown'
  const hint = safeLocalStorage.getItem(hintKey(workspaceId, projectId))
  if (hint !== null) return hint === COMFY_CLOUD ? 'cloud' : 'deployment'
  return safeLocalStorage.getItem(
    unconfirmedCloudKey(workspaceId, projectId),
  ) === null
    ? 'unknown'
    : 'unconfirmed'
}

/** Records the workspace's next boot target (null for Comfy Cloud), clearing any unconfirmed hint. */
export function setDeploymentHint(
  workspaceId: string,
  deploymentId: string | null,
  projectId?: string,
): void {
  const result = safeLocalStorage.setItem(
    hintKey(workspaceId, projectId),
    deploymentId ?? COMFY_CLOUD,
  )
  if (result !== 'ok') {
    console.warn('Failed to persist the deployment hint')
    return
  }
  safeLocalStorage.removeItem(unconfirmedCloudKey(workspaceId, projectId))
}

/** Records Comfy Cloud as the workspace's next boot target until a listing says otherwise. */
export function setUnconfirmedCloudHint(
  workspaceId: string,
  projectId?: string,
): void {
  const result = safeLocalStorage.setItem(
    unconfirmedCloudKey(workspaceId, projectId),
    '1',
  )
  if (result !== 'ok') {
    console.warn('Failed to persist the deployment hint')
  }
}

/** True when the page was opened from a deployment link, in its URL or stashed across sign-in. */
export function hasDeploymentLink(): boolean {
  return (
    new URLSearchParams(window.location.search).has('deployment') ||
    getPreservedQueryParam(
      PRESERVED_QUERY_NAMESPACES.DEPLOYMENT,
      'deployment',
    ) !== undefined
  )
}
