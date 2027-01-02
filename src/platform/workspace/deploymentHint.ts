import { safeLocalStorage } from '@/base/storage/safeStorage'
import { getPreservedQueryParam } from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { WORKSPACE_STORAGE_KEYS } from '@/platform/workspace/workspaceConstants'

const COMFY_CLOUD = 'cloud'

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

export function hasDeploymentLink(): boolean {
  return (
    new URLSearchParams(window.location.search).has('deployment') ||
    getPreservedQueryParam(
      PRESERVED_QUERY_NAMESPACES.DEPLOYMENT,
      'deployment',
    ) !== undefined
  )
}
