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

export function withHeldStatuses(
  deployments: WorkspaceDeployment[],
  held: HeldStatuses,
  now: number
): WorkspaceDeployment[] {
  if (held.size === 0) return deployments
  return deployments.map((deployment) => {
    if (!isHeldAt(held, deployment.deployment_id, now)) return deployment
    const { status, canStart } = held.get(deployment.deployment_id)!
    return { ...deployment, status, can_start: canStart }
  })
}

/** Drops each hold a listing asked for after its window can speak for, since any listing inside the window may be cached. */
export function releaseHeldStatuses(
  held: HeldStatuses,
  requestedAt: number
): HeldStatuses {
  if (held.size === 0) return held
  return new Map([...held].filter(([, kept]) => requestedAt < kept.heldUntil))
}
