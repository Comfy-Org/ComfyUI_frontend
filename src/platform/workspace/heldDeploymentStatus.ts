import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import { DEPLOYMENT_LISTING_CACHE_MS } from '@/platform/workspace/api/deploymentListingTimeouts'

type DeploymentStatus = WorkspaceDeployment['status']

/** A status this page learned, with whether the server said Start brings the deployment back. */
export interface LearnedStatus {
  status: DeploymentStatus
  canStart: boolean
}

interface HeldStatus extends LearnedStatus {
  heldUntil: number
}

/** Statuses this page learned before a cached listing could show them, by deployment id. */
export type HeldStatuses = ReadonlyMap<string, HeldStatus>

const STARTING_STATUSES: ReadonlySet<DeploymentStatus> = new Set([
  'queued',
  'provisioning',
  'starting'
])

const SETTLED_STATUSES: ReadonlySet<DeploymentStatus> = new Set([
  'stopped',
  'failed'
])

export function isStartingStatus(status: DeploymentStatus): boolean {
  return STARTING_STATUSES.has(status)
}

export function isHeldAt(
  held: HeldStatuses,
  deploymentId: string,
  now: number
): boolean {
  const kept = held.get(deploymentId)
  return kept !== undefined && now < kept.heldUntil
}

export function holdStatus(
  held: HeldStatuses,
  deploymentId: string,
  learned: LearnedStatus,
  now: number
): HeldStatuses {
  const heldUntil = isHeldAt(held, deploymentId, now)
    ? held.get(deploymentId)!.heldUntil
    : now + DEPLOYMENT_LISTING_CACHE_MS
  return new Map(held).set(deploymentId, { ...learned, heldUntil })
}

export function withoutHold(
  held: HeldStatuses,
  deploymentId: string
): HeldStatuses {
  if (!held.has(deploymentId)) return held
  const next = new Map(held)
  next.delete(deploymentId)
  return next
}

export function withHeldStatuses(
  deployments: WorkspaceDeployment[],
  held: HeldStatuses
): WorkspaceDeployment[] {
  if (held.size === 0) return deployments
  return deployments.map((deployment) => {
    const kept = held.get(deployment.deployment_id)
    if (!kept) return deployment
    return { ...deployment, status: kept.status, can_start: kept.canStart }
  })
}

/** Whether a listing shows a step the held status leads to, which no listing cached from before can show. */
function movedPast(held: DeploymentStatus, listed: DeploymentStatus): boolean {
  if (isStartingStatus(held)) {
    return listed === 'ready' || listed === 'failed'
  }
  return SETTLED_STATUSES.has(listed)
}

/**
 * Keeps each hold until a listing asked for after its window, since any
 * listing inside the window may be cached, or a listing that shows the
 * deployment moved past it.
 */
export function releaseHeldStatuses(
  held: HeldStatuses,
  requestedAt: number,
  deployments: readonly WorkspaceDeployment[]
): HeldStatuses {
  if (held.size === 0) return held
  return new Map(
    [...held].filter(([deploymentId, kept]) => {
      if (requestedAt >= kept.heldUntil) return false
      const listed = deployments.find((d) => d.deployment_id === deploymentId)
      return !listed || !movedPast(kept.status, listed.status)
    })
  )
}
