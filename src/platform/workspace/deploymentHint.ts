import { getPreservedQueryParam } from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { safeLocalStorage } from '@/base/storage/safeStorage'
import { WORKSPACE_STORAGE_KEYS } from '@/platform/workspace/workspaceConstants'

const COMFY_CLOUD = 'cloud'

export type DeploymentHint = 'deployment' | 'cloud' | 'unconfirmed' | 'unknown'

function hintKey(workspaceId: string): string {
  return `${WORKSPACE_STORAGE_KEYS.DEPLOYMENT_HINT_PREFIX}${workspaceId}`
}

function unconfirmedCloudKey(workspaceId: string): string {
  return `${WORKSPACE_STORAGE_KEYS.UNCONFIRMED_CLOUD_HINT_PREFIX}${workspaceId}`
}

export function readDeploymentHint(workspaceId: string | null): DeploymentHint {
  if (workspaceId === null) return 'unknown'
  const hint = safeLocalStorage.getItem(hintKey(workspaceId))
  if (hint !== null) return hint === COMFY_CLOUD ? 'cloud' : 'deployment'
  return safeLocalStorage.getItem(unconfirmedCloudKey(workspaceId)) === null
    ? 'unknown'
    : 'unconfirmed'
}

export function setDeploymentHint(
  workspaceId: string,
  deploymentId: string | null
): void {
  const result = safeLocalStorage.setItem(
    hintKey(workspaceId),
    deploymentId ?? COMFY_CLOUD
  )
  if (result !== 'ok') {
    console.warn('Failed to persist the deployment hint')
    return
  }
  safeLocalStorage.removeItem(unconfirmedCloudKey(workspaceId))
}

export function setUnconfirmedCloudHint(workspaceId: string): void {
  const result = safeLocalStorage.setItem(unconfirmedCloudKey(workspaceId), '1')
  if (result !== 'ok') {
    console.warn('Failed to persist the deployment hint')
  }
}

export function hasDeploymentLink(): boolean {
  return (
    new URLSearchParams(window.location.search).has('deployment') ||
    getPreservedQueryParam(
      PRESERVED_QUERY_NAMESPACES.DEPLOYMENT,
      'deployment'
    ) !== undefined
  )
}
