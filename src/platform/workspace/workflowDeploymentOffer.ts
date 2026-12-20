import { isEqual } from 'es-toolkit'

import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import type { DeploymentCompatibilityMark } from '@/platform/workspace/composables/useDeploymentCompatibility'

export type MarkFor = (
  deploymentId: string | null,
) => DeploymentCompatibilityMark | null

export interface CompatibilityCheck {
  markFor: MarkFor
  failedCheckNodeTypes: () => readonly string[] | null
  retryPending: () => boolean
}

export interface CheckOutcome {
  failedCheckNodeTypes: readonly string[] | null
}

const NO_FAILED_CHECK: CheckOutcome = { failedCheckNodeTypes: null }

export interface CheckedWorkflow {
  nodeTypes: readonly string[]
  missingNodeTypes: readonly string[]
}

export interface DeploymentChoice {
  deployment: WorkspaceDeployment
  mark: DeploymentCompatibilityMark | null
}

type NoneRunItBasis = 'check' | 'editor_missing_list'

export type WorkflowDeploymentOffer =
  | { kind: 'switch'; choices: DeploymentChoice[] }
  | { kind: 'noneRunIt'; basis: NoneRunItBasis }
  | { kind: 'unchecked' }

function nodesCloudLacks(markFor: MarkFor): readonly string[] | null {
  const cloud = markFor(null)
  if (cloud === null || cloud.kind === 'unknown') return null
  return cloud.kind === 'missing' ? cloud.nodeTypes : []
}

export function answersForWorkflow(
  markFor: MarkFor,
  workflow: CheckedWorkflow,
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

export function canSwitchTo(choice: DeploymentChoice): boolean {
  return runs(choice)
}

export function inSwitchOrder(
  choices: readonly DeploymentChoice[],
): DeploymentChoice[] {
  const runsReady = (choice: DeploymentChoice) =>
    runs(choice) && choice.deployment.status === 'ready'
  return [
    ...choices.filter(runsReady),
    ...choices.filter((choice) => runs(choice) && !runsReady(choice)),
    ...choices.filter((choice) => !runs(choice)),
  ]
}

export function offersFromEditorList(
  markFor: MarkFor,
  workflow: CheckedWorkflow,
  { failedCheckNodeTypes }: CheckOutcome,
): boolean {
  return pendingServerFact(
    'BE-27617',
    failedCheckNodeTypes !== null &&
      isEqual(failedCheckNodeTypes, workflow.nodeTypes) &&
      markFor(null) === null &&
      workflow.missingNodeTypes.some((nodeType) =>
        workflow.nodeTypes.includes(nodeType),
      ),
  )
}

export function workflowDeploymentOffer(
  deployments: readonly WorkspaceDeployment[],
  markFor: MarkFor,
  workflow: CheckedWorkflow,
  outcome: CheckOutcome = NO_FAILED_CHECK,
): WorkflowDeploymentOffer {
  if (offersFromEditorList(markFor, workflow, outcome)) {
    return { kind: 'noneRunIt', basis: 'editor_missing_list' }
  }
  if (
    !answersForWorkflow(markFor, workflow) ||
    markFor(null)?.kind !== 'missing'
  ) {
    return { kind: 'unchecked' }
  }
  const choices = deployments.map((deployment) => ({
    deployment,
    mark: markFor(deployment.deployment_id),
  }))
  if (choices.some(canSwitchTo)) {
    return { kind: 'switch', choices: inSwitchOrder(choices) }
  }
  if (choices.some(runs)) return { kind: 'unchecked' }
  const everyDeploymentAnswered = choices.every(({ mark }) => mark !== null)
  const offersCreate = pendingServerFact(
    'BE-27617',
    choices.length > 0 && everyDeploymentAnswered,
  )
  return offersCreate
    ? { kind: 'noneRunIt', basis: 'check' }
    : { kind: 'unchecked' }
}
