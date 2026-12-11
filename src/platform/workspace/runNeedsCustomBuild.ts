import type {
  ExecutionTriggerSource,
  WorkflowQueueIntent
} from '@comfyorg/telemetry/types'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { reportError } from '@comfyorg/telemetry/reportError'

import {
  isInstantRunningMode,
  useQueueSettingsStore
} from '@/platform/queue/stores/queueSettingsStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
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

/** Answers whether the Run sends the node with this execution id; `undefined` when the missing node has no id. */
export type SendsNode = (nodeId: string | undefined) => boolean

function sendsANodeCloudLacks(sendsNode: SendsNode): boolean {
  const rootGraphId = useWorkflowStore().activeWorkflow?.graph?.id
  if (rootGraphId === undefined) return false
  return nodesNeedingDeployment(
    useMissingNodesErrorStore().missingNodesErrorFor(toRootGraphId(rootGraphId))
      ?.nodeTypes ?? []
  ).some((nodeType) =>
    sendsNode(
      typeof nodeType === 'string' || nodeType.nodeId == null
        ? undefined
        : String(nodeType.nodeId)
    )
  )
}

/** Holds a whole-workflow Run the user asked for when the nodes it would send include custom nodes Comfy Cloud lacks, and opens the Custom Build dialog instead. */
export function heldForCustomBuild(
  intent: WorkflowQueueIntent | undefined,
  queueNodeIds: readonly NodeExecutionId[] | undefined,
  sendsNode: SendsNode
): boolean {
  const triggerSource = intent?.trigger_source
  if (!triggerSource || !USER_RUNS.has(triggerSource)) return false
  if (queueNodeIds?.length) return false
  if (!useWorkflowNeedsDeployment().value) return false
  if (!sendsANodeCloudLacks(sendsNode)) return false
  const queueSettings = useQueueSettingsStore()
  if (isInstantRunningMode(queueSettings.mode))
    queueSettings.mode = 'instant-idle'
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
