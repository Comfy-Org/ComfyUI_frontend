import { reportError } from '@comfyorg/telemetry/reportError'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { announceAutomaticReplacements } from '@/platform/workflowErrors/missingModel/announceAutomaticReplacements'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'

type RewrittenWorkflow = Pick<ComfyWorkflow, 'changeTracker'> | undefined

const pendingRewrites = new Map<RewrittenWorkflow, MissingModelCandidate[]>()

function captureRewrittenValues(wf: RewrittenWorkflow) {
  try {
    wf?.changeTracker?.captureCanvasState()
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_capturing_rewritten_model_values',
      level: 'warning'
    })
  }
}

function flushRewrites(wf: RewrittenWorkflow) {
  const rewritten = pendingRewrites.get(wf) ?? []
  pendingRewrites.delete(wf)
  captureRewrittenValues(wf)
  announceAutomaticReplacements(rewritten)
}

/**
 * Records widget values the scan rewrote as one change to `wf` and announces
 * automatic replacements in one toast, batching rewrites committed before
 * pending microtasks run.
 */
export function commitRewrittenValues(
  wf: Pick<ComfyWorkflow, 'changeTracker'> | null | undefined,
  candidates: readonly MissingModelCandidate[]
) {
  const rewritten = candidates.filter((c) => c.rewrittenFrom !== undefined)
  if (!rewritten.length) return
  const key = wf ?? undefined
  const pending = pendingRewrites.get(key)
  if (pending) {
    pending.push(...rewritten)
    return
  }
  pendingRewrites.set(key, rewritten)
  queueMicrotask(() => flushRewrites(key))
}
