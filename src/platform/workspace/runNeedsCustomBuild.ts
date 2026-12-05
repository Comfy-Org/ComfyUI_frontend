import type { WorkflowQueueIntent } from '@comfyorg/telemetry/types'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useWorkflowNeedsDeployment } from '@/platform/workspace/composables/useCustomDeploymentOffered'
import { openWorkflowNeedsDeploymentDialog } from '@/platform/workspace/openCustomDeploymentDialog'

/** Holds a run Comfy Cloud can't do because the workflow lacks custom nodes; a Run the user asked for opens the Custom Build dialog instead. */
export function heldForCustomBuild(
  intent: WorkflowQueueIntent | undefined
): boolean {
  if (!useWorkflowNeedsDeployment().value) return false
  if (intent?.trigger_source !== 'auto_queue') {
    openWorkflowNeedsDeploymentDialog('run_button').catch((error: unknown) => {
      reportError(error, {
        errorType: 'error_offering_custom_deployment',
        surface: 'platform'
      })
    })
  }
  return true
}
