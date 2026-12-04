import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import { DEPLOYMENT_LISTING_CACHE_MS } from '@/platform/workspace/api/deploymentListingTimeouts'

type DeploymentStatus = WorkspaceDeployment['status']

interface HeldStatus {
  status: DeploymentStatus
  heldAt: number
  heldUntil: number
}

/** Statuses this page learned before a cached listing could show them, by deployment id. */
export type HeldStatuses = ReadonlyMap<string, HeldStatus>

const STARTABLE_STATUSES: ReadonlySet<DeploymentStatus> = new Set([
  'stopped',
  'failed'
])

export function holdStatus(
  held: HeldStatuses,
  deploymentId: string,
  status: DeploymentStatus,
  now: number
): HeldStatuses {
  return new Map(held).set(deploymentId, {
    status,
    heldAt: now,
    heldUntil:
      held.get(deploymentId)?.heldUntil ?? now + DEPLOYMENT_LISTING_CACHE_MS
  })
}

export function withHeldStatuses(
  deployments: WorkspaceDeployment[],
  held: HeldStatuses
): WorkspaceDeployment[] {
  if (held.size === 0) return deployments
  return deployments.map((deployment) => {
    const kept = held.get(deployment.deployment_id)
    if (!kept) return deployment
    return {
      ...deployment,
      status: kept.status,
      can_start: STARTABLE_STATUSES.has(kept.status)
    }
  })
}

/** Keeps a held status against a listing asked for before it, or inside the cache window while it still says `ready`. */
export function releaseHeldStatuses(
  held: HeldStatuses,
  deployments: readonly WorkspaceDeployment[],
  requestedAt: number
): HeldStatuses {
  if (held.size === 0) return held
  return new Map(
    [...held].filter(([deploymentId, kept]) => {
      if (requestedAt <= kept.heldAt) return true
      if (requestedAt >= kept.heldUntil) return false
      const listed = deployments.find((d) => d.deployment_id === deploymentId)
      return listed?.status === 'ready'
    })
  )
}
