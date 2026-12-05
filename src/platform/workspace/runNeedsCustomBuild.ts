import type {
  ExecutionTriggerSource,
  WorkflowQueueIntent
} from '@comfyorg/telemetry/types'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useWorkflowNeedsDeployment } from '@/platform/workspace/composables/useCustomDeploymentOffered'
import { nodesNeedingDeployment } from '@/platform/workspace/missingForDeployment'
import {
  isWorkflowNeedsDeploymentDialogOpen,
  openWorkflowNeedsDeploymentDialog
} from '@/platform/workspace/openCustomDeploymentDialog'

const USER_RUNS: ReadonlySet<ExecutionTriggerSource> = new Set([
  'button',
  'keybinding',
  'linear',
  'legacy_ui'
])

let offerOpening = false

function sendsANodeCloudLacks(submittedNodeIds: readonly string[]): boolean {
  const submitted = new Set(submittedNodeIds)
  return nodesNeedingDeployment(
    useMissingNodesErrorStore().missingNodesError?.nodeTypes ?? []
  ).some(
    (nodeType) =>
      typeof nodeType === 'string' ||
      nodeType.nodeId == null ||
      submitted.has(String(nodeType.nodeId))
  )
}

/** Holds a whole-workflow Run the user asked for when the nodes it would send include custom nodes Comfy Cloud lacks, and opens the Custom Build dialog instead. */
export function heldForCustomBuild(
  intent: WorkflowQueueIntent | undefined,
  queueNodeIds: readonly NodeExecutionId[] | undefined,
  submittedNodeIds: readonly string[]
): boolean {
  const triggerSource = intent?.trigger_source
  if (!triggerSource || !USER_RUNS.has(triggerSource)) return false
  if (queueNodeIds?.length) return false
  if (!useWorkflowNeedsDeployment().value) return false
  if (!sendsANodeCloudLacks(submittedNodeIds)) return false
  if (!offerOpening && !isWorkflowNeedsDeploymentDialogOpen()) {
    void offerCustomBuild()
  }
  return true
}

async function offerCustomBuild(): Promise<void> {
  offerOpening = true
  try {
    await openWorkflowNeedsDeploymentDialog('run_button')
  } catch (error: unknown) {
    reportError(error, {
      errorType: 'error_offering_custom_deployment',
      surface: 'platform'
    })
  } finally {
    offerOpening = false
  }
}
