import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import type { DeploymentCompatibilityMark } from '@/platform/workspace/composables/useDeploymentCompatibility'

export type MarkFor = (
  deploymentId: string | null
) => DeploymentCompatibilityMark | null

export interface CheckedWorkflow {
  nodeTypes: readonly string[]
  missingNodeTypes: readonly string[]
}

export interface DeploymentChoice {
  deployment: WorkspaceDeployment
  mark: DeploymentCompatibilityMark | null
}

type WorkflowDeploymentOffer =
  | { kind: 'switch'; choices: DeploymentChoice[] }
  | { kind: 'noneRunIt' }
  | { kind: 'unchecked' }

function nodesCloudLacks(markFor: MarkFor): readonly string[] | null {
  const cloud = markFor(null)
  if (cloud === null || cloud.kind === 'unknown') return null
  return cloud.kind === 'missing' ? cloud.nodeTypes : []
}

export function answersForWorkflow(
  markFor: MarkFor,
  workflow: CheckedWorkflow
): boolean {
  const cloudLacks = nodesCloudLacks(markFor)
  if (cloudLacks === null) return false
  const runsNode = (nodeType: string) => workflow.nodeTypes.includes(nodeType)
  return (
    cloudLacks.every(runsNode) &&
    workflow.missingNodeTypes
      .filter(runsNode)
      .every((nodeType) => cloudLacks.includes(nodeType))
  )
}

function runs(choice: DeploymentChoice): boolean {
  return choice.mark?.kind === 'runs'
}

function switchableNow(deployment: WorkspaceDeployment): boolean {
  return pendingServerFact('BE-27617', deployment.status === 'ready')
}

export function canSwitchTo(choice: DeploymentChoice): boolean {
  return runs(choice) && switchableNow(choice.deployment)
}

export function workflowDeploymentOffer(
  deployments: readonly WorkspaceDeployment[],
  markFor: MarkFor,
  workflow: CheckedWorkflow
): WorkflowDeploymentOffer {
  if (
    !answersForWorkflow(markFor, workflow) ||
    markFor(null)?.kind !== 'missing'
  ) {
    return { kind: 'unchecked' }
  }
  const choices = deployments.map((deployment) => ({
    deployment,
    mark: markFor(deployment.deployment_id)
  }))
  if (choices.some(canSwitchTo)) {
    return {
      kind: 'switch',
      choices: [
        ...choices.filter(canSwitchTo),
        ...choices.filter((choice) => runs(choice) && !canSwitchTo(choice)),
        ...choices.filter((choice) => !runs(choice))
      ]
    }
  }
  if (choices.some(runs)) return { kind: 'unchecked' }
  const eachLacksNodes =
    choices.length > 0 && choices.every(({ mark }) => mark?.kind === 'missing')
  return eachLacksNodes ? { kind: 'noneRunIt' } : { kind: 'unchecked' }
}
