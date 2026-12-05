import { isEqual } from 'es-toolkit'

import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import type { DeploymentCompatibilityMark } from '@/platform/workspace/composables/useDeploymentCompatibility'

/** The compatibility check's mark for a deployment, or for Comfy Cloud given null; null before an answer. */
export type MarkFor = (
  deploymentId: string | null
) => DeploymentCompatibilityMark | null

/** The compatibility check as the offer reads it: its marks, the node types of a check that could not answer, and whether that check is still to be retried. */
export interface CompatibilityCheck {
  markFor: MarkFor
  failedCheckNodeTypes: () => readonly string[] | null
  retryPending: () => boolean
}

/** The node types of a compatibility check that could not answer, or null. */
export interface CheckOutcome {
  failedCheckNodeTypes: readonly string[] | null
}

const NO_FAILED_CHECK: CheckOutcome = { failedCheckNodeTypes: null }

/** The open workflow's node types, and the ones the editor found missing, as the check names them. */
export interface CheckedWorkflow {
  nodeTypes: readonly string[]
  missingNodeTypes: readonly string[]
}

/** A deployment with the compatibility check's mark for the open workflow; null when the answer leaves it out. */
export interface DeploymentChoice {
  deployment: WorkspaceDeployment
  mark: DeploymentCompatibilityMark | null
}

/** Why no deployment runs the workflow: the check said so, or the check could not answer and the editor's own missing list stands in. */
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

/** Whether the check's answer is about this workflow: every node it finds Comfy Cloud lacking is one the workflow runs, and it finds Cloud lacking every missing node the workflow runs. */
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

/** Whether Switch may pick this deployment: it runs the workflow and is ready. */
export function canSwitchTo(choice: DeploymentChoice): boolean {
  return runs(choice) && switchableNow(choice.deployment)
}

/** Whether the offer falls back to the editor's own missing list: the check for this workflow's node types could not answer, and the workflow runs nodes the editor found missing. */
export function offersFromEditorList(
  markFor: MarkFor,
  workflow: CheckedWorkflow,
  { failedCheckNodeTypes }: CheckOutcome
): boolean {
  return pendingServerFact(
    'BE-27617',
    failedCheckNodeTypes !== null &&
      isEqual(failedCheckNodeTypes, workflow.nodeTypes) &&
      markFor(null) === null &&
      workflow.missingNodeTypes.some((nodeType) =>
        workflow.nodeTypes.includes(nodeType)
      )
  )
}

/** What the dialog for a workflow Comfy Cloud lacks nodes for offers, from the compatibility check's answer; a switch lists the deployments it can pick first, and it offers a new build once no deployment is confirmed to run the workflow, so an unknown deployment does not hold the offer back. When the check could not answer, it offers a new build for the nodes the editor found missing. */
export function workflowDeploymentOffer(
  deployments: readonly WorkspaceDeployment[],
  markFor: MarkFor,
  workflow: CheckedWorkflow,
  outcome: CheckOutcome = NO_FAILED_CHECK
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
  const everyDeploymentAnswered = choices.every(({ mark }) => mark !== null)
  const offersCreate = pendingServerFact(
    'BE-27617',
    choices.length > 0 && everyDeploymentAnswered
  )
  return offersCreate
    ? { kind: 'noneRunIt', basis: 'check' }
    : { kind: 'unchecked' }
}
