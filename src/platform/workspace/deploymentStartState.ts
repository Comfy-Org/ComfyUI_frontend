import type { OwnerBudgetRefusal } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import { deploymentStatusTone } from '@/platform/workspace/composables/useDeploymentLabels'

export type DeploymentStartRefusal =
  | 'noCredits'
  | 'tooManyRunning'
  | 'unavailable'
  | 'failed'

export type DeploymentBudgetLine =
  | { key: string; resetsAt?: string }
  | { owner: OwnerBudgetRefusal }

export type DeploymentStartRefused =
  | { reason: DeploymentStartRefusal; message: string | null }
  | {
      reason: 'budget'
      message: string | null
      budgetLine: DeploymentBudgetLine
    }

export type DeploymentStart =
  | { phase: 'requested' }
  | ({ phase: 'refused' } & DeploymentStartRefused)

export type DeploymentStarts = ReadonlyMap<string, DeploymentStart>

export type DeploymentStartEvent =
  | { type: 'requested'; deploymentId: string }
  | { type: 'taken'; deploymentId: string }
  | { type: 'abandoned'; deploymentId: string }
  | ({ type: 'refused'; deploymentId: string } & DeploymentStartRefused)
  | { type: 'listed'; deployments: readonly WorkspaceDeployment[] }

export type DeploymentRowAction = 'pick' | 'start' | 'retry' | 'open' | 'none'

function withoutStart(
  starts: DeploymentStarts,
  deploymentId: string,
): DeploymentStarts {
  const next = new Map(starts)
  next.delete(deploymentId)
  return next
}

function lastsThrough(
  start: DeploymentStart,
  deployment: WorkspaceDeployment,
): boolean {
  if (start.phase === 'requested') return true
  return deployment.can_start
}

function listed(
  starts: DeploymentStarts,
  deployments: readonly WorkspaceDeployment[],
): DeploymentStarts {
  const next = new Map<string, DeploymentStart>()
  for (const [deploymentId, start] of starts) {
    const deployment = deployments.find((d) => d.deployment_id === deploymentId)
    if (deployment && lastsThrough(start, deployment)) {
      next.set(deploymentId, start)
    }
  }
  return next
}

export function reduceDeploymentStarts(
  starts: DeploymentStarts,
  event: DeploymentStartEvent,
): DeploymentStarts {
  switch (event.type) {
    case 'requested':
      if (starts.get(event.deploymentId)?.phase === 'requested') return starts
      return new Map(starts).set(event.deploymentId, { phase: 'requested' })
    case 'taken':
    case 'abandoned':
      if (starts.get(event.deploymentId)?.phase !== 'requested') return starts
      return withoutStart(starts, event.deploymentId)
    case 'refused': {
      if (starts.get(event.deploymentId)?.phase !== 'requested') return starts
      const { type, deploymentId, ...refused } = event
      return new Map(starts).set(deploymentId, { phase: 'refused', ...refused })
    }
    case 'listed':
      return listed(starts, event.deployments)
  }
}

export function deploymentRowAction(
  deployment: WorkspaceDeployment,
  start: DeploymentStart | undefined,
  { startOffered }: { startOffered: boolean },
): DeploymentRowAction {
  if (start?.phase === 'requested') return 'none'
  if (start?.phase === 'refused') {
    return start.reason === 'unavailable' || !startOffered ? 'open' : 'retry'
  }
  if (deployment.status === 'ready') return 'pick'
  if (!deployment.can_start) return 'none'
  return startOffered ? 'start' : 'open'
}

export type DeploymentRowReason =
  | 'stopped'
  | 'failed'
  | 'starting'
  | 'startElsewhere'
  | 'notReady'

export function deploymentRowReason(
  deployment: WorkspaceDeployment,
  action: DeploymentRowAction,
  start: DeploymentStart | undefined,
): DeploymentRowReason | null {
  if (start?.phase === 'refused' || action === 'pick') return null
  if (start || deploymentStatusTone(deployment.status) === 'pending') {
    return 'starting'
  }
  if (action === 'start') {
    return deployment.status === 'failed' ? 'failed' : 'stopped'
  }
  return action === 'open' ? 'startElsewhere' : 'notReady'
}
