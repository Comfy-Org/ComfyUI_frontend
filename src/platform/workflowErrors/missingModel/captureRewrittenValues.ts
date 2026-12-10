import { reportError } from '@comfyorg/telemetry/reportError'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'

/** Record widget values the scan rewrote as a change to `wf`, reporting a failed capture instead of throwing. */
export function captureRewrittenValues(
  wf: Pick<ComfyWorkflow, 'changeTracker'> | null | undefined,
  candidates: readonly MissingModelCandidate[]
) {
  if (!candidates.some((c) => c.rewrittenFrom !== undefined)) return
  try {
    wf?.changeTracker?.captureCanvasState()
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_capturing_rewritten_model_values'
    })
  }
}
