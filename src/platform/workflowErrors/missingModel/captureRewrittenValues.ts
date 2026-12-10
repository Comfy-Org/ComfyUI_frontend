import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'

/** Record widget values the scan rewrote as a change to `wf`. */
export function captureRewrittenValues(
  wf: Pick<ComfyWorkflow, 'changeTracker'> | null | undefined,
  candidates: readonly MissingModelCandidate[]
) {
  if (candidates.some((c) => c.rewrittenFrom !== undefined))
    wf?.changeTracker?.captureCanvasState()
}
