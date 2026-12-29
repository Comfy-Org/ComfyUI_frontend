import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

import { useToast } from '@/components/ui/toast/toastStore'
import { st } from '@/i18n'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { updatePendingWarnings } from '@/platform/workflow/management/utils/pendingWarnings'
import { findWorkflowOwningRootGraph } from '@/platform/workflow/management/workflowOwningRootGraph'
import {
  isMissingMediaCandidateActive,
  isMissingMediaCandidateScopeActive,
  scanAllMediaCandidates,
  verifyMediaCandidates,
} from '@/platform/workflowErrors/missingMedia/missingMediaScan'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'

interface RunMissingMediaPipelineOptions {
  rootGraph: LGraph
  silent?: boolean
  onVerified?: (candidates: MissingMediaCandidate[]) => void
}

function cacheMediaCandidates(
  wf: Pick<ComfyWorkflow, 'pendingWarnings'> | null | undefined,
  confirmed: MissingMediaCandidate[],
) {
  if (!wf) return
  updatePendingWarnings(wf, {
    missingMediaCandidates: confirmed,
  })
}

export async function runMissingMediaPipeline({
  rootGraph,
  silent = false,
  onVerified,
}: RunMissingMediaPipelineOptions): Promise<void> {
  const missingMediaStore = useMissingMediaStore()
  const rootGraphId = toRootGraphId(rootGraph.id)
  const activeWf = findWorkflowOwningRootGraph(rootGraphId)
  const allCandidates = scanAllMediaCandidates(rootGraph)
  const candidates = allCandidates.filter((candidate) =>
    isMissingMediaCandidateScopeActive(rootGraph, candidate),
  )

  if (!candidates.length) {
    cacheMediaCandidates(activeWf, [])
    onVerified?.([])
    return
  }

  const pending = candidates.some((c) => c.isMissing === undefined)
  if (pending) {
    const controller = missingMediaStore.restartVerification(rootGraphId)
    void verifyMediaCandidates(candidates, { signal: controller.signal })
      .then(() => {
        if (controller.signal.aborted) return
        const confirmed = candidates.filter((candidate) =>
          isMissingMediaCandidateActive(rootGraph, candidate),
        )
        if (confirmed.length) {
          useExecutionErrorStore().surfaceMissingMedia(rootGraphId, confirmed, {
            silent,
          })
        }
        cacheMediaCandidates(activeWf, confirmed)
        onVerified?.(
          candidates.filter((candidate) =>
            isMissingMediaCandidateScopeActive(rootGraph, candidate),
          ),
        )
      })
      .catch((err) => {
        console.warn('[Missing Media Pipeline] Asset verification failed:', err)
        useToast().warning(
          st(
            'toastMessages.missingMediaVerificationFailed',
            'Failed to verify missing media. Some inputs may not be shown in the Issues tab.',
          ),
          { duration: 5000 },
        )
      })
      .finally(() => missingMediaStore.endVerification(rootGraphId, controller))
  } else {
    const confirmed = candidates.filter((c) => c.isMissing === true)
    useExecutionErrorStore().surfaceMissingMedia(rootGraphId, confirmed, {
      silent,
    })
    cacheMediaCandidates(activeWf, confirmed)
    onVerified?.(candidates)
  }
}
