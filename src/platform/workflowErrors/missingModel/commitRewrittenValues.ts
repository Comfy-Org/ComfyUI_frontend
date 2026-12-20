import { until } from '@vueuse/core'

import { reportError } from '@comfyorg/telemetry/reportError'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { announceAutomaticReplacements } from '@/platform/workflowErrors/missingModel/announceAutomaticReplacements'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'

type RewrittenWorkflow = ComfyWorkflow | undefined

const pendingRewrites = new Map<RewrittenWorkflow, MissingModelCandidate[]>()

function captureRewrittenValues(wf: RewrittenWorkflow) {
  try {
    wf?.changeTracker?.captureCanvasState()
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_capturing_rewritten_model_values',
      level: 'warning',
    })
  }
}

function flushWhenShown(wf: ComfyWorkflow) {
  const workflowStore = useWorkflowStore()
  const isClosed = () =>
    !workflowStore.openWorkflows.some(({ path }) => path === wf.path)
  void until(() => workflowStore.isActive(wf) || isClosed())
    .toBe(true)
    .then(() =>
      requestAnimationFrame(() => {
        if (isClosed()) pendingRewrites.delete(wf)
        else flushRewrites(wf)
      }),
    )
}

function flushRewrites(wf: RewrittenWorkflow) {
  if (wf && !useWorkflowStore().isActive(wf)) {
    flushWhenShown(wf)
    return
  }
  const rewritten = pendingRewrites.get(wf) ?? []
  pendingRewrites.delete(wf)
  captureRewrittenValues(wf)
  announceAutomaticReplacements(rewritten)
}

/**
 * Records widget values the scan rewrote as one change to `wf` and announces
 * automatic replacements in one toast once `wf` is the active workflow.
 */
export function commitRewrittenValues(
  wf: ComfyWorkflow | null | undefined,
  candidates: readonly MissingModelCandidate[],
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
