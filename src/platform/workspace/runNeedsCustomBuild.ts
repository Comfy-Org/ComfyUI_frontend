import type {
  ExecutionTriggerSource,
  WorkflowQueueIntent
} from '@comfyorg/telemetry/types'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useWorkflowNeedsDeployment } from '@/platform/workspace/composables/useCustomDeploymentOffered'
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

/** Holds a whole-workflow Run the user asked for when Comfy Cloud lacks its custom nodes, and opens the Custom Build dialog instead. */
export function heldForCustomBuild(
  intent: WorkflowQueueIntent | undefined,
  queueNodeIds: readonly NodeExecutionId[] | undefined
): boolean {
  const triggerSource = intent?.trigger_source
  if (!triggerSource || !USER_RUNS.has(triggerSource)) return false
  if (queueNodeIds?.length) return false
  if (!useWorkflowNeedsDeployment().value) return false
  if (!offerOpening && !isWorkflowNeedsDeploymentDialogOpen()) {
    offerOpening = true
    openWorkflowNeedsDeploymentDialog('run_button')
      .catch((error: unknown) => {
        reportError(error, {
          errorType: 'error_offering_custom_deployment',
          surface: 'platform'
        })
      })
      .finally(() => {
        offerOpening = false
      })
  }
  return true
}
