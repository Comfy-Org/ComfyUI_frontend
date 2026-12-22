import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { defineStore } from 'pinia'

import { isMissingWarningVisible } from '@/platform/settings/missingWarningVisibility'
import { useTemplateInputDownloadStore } from '@/platform/workflow/templates/stores/templateInputDownloadStore'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import { useRootGraphCandidates } from '@/platform/workflowErrors/rootGraphCandidates'

export const useMissingMediaStore = defineStore('missingMedia', () => {
  const templateInputDownloadStore = useTemplateInputDownloadStore()
  const candidates = useRootGraphCandidates<MissingMediaCandidate>()

  function isActionable({ name }: MissingMediaCandidate) {
    return !templateInputDownloadStore.blockingFilenames.has(name)
  }

  /** Candidates to display; `null` while the missing media warning is off. */
  function visibleMissingMediaCandidatesFor(
    rootGraphId: RootGraphId,
  ): MissingMediaCandidate[] | null {
    return isMissingWarningVisible('media')
      ? candidates.candidatesFor(rootGraphId)
      : null
  }

  function actionableMissingMediaCandidates(
    rootGraphId: RootGraphId,
  ): MissingMediaCandidate[] {
    return (visibleMissingMediaCandidatesFor(rootGraphId) ?? []).filter(
      isActionable,
    )
  }

  function hasMissingMedia(rootGraphId: RootGraphId): boolean {
    return actionableMissingMediaCandidates(rootGraphId).length > 0
  }

  function missingMediaCount(rootGraphId: RootGraphId): number {
    return actionableMissingMediaCandidates(rootGraphId).length
  }

  function missingMediaNodeIds(rootGraphId: RootGraphId): Set<string> {
    return new Set(
      actionableMissingMediaCandidates(rootGraphId).map((m) =>
        String(m.nodeId),
      ),
    )
  }

  function isWidgetMissingMedia(
    rootGraphId: RootGraphId,
    nodeId: NodeExecutionId,
    widgetName: string,
  ): boolean {
    return (
      isMissingWarningVisible('media') &&
      candidates
        .candidatesOnWidget(rootGraphId, String(nodeId), widgetName)
        .some(isActionable)
    )
  }

  return {
    missingMediaCandidatesFor: candidates.candidatesFor,
    visibleMissingMediaCandidatesFor,
    hasMissingMedia,
    missingMediaCount,
    missingMediaNodeIds,
    isWidgetMissingMedia,

    setMissingMedia: candidates.setCandidates,
    addMissingMedia: candidates.addCandidates,
    removeMissingMediaByWidget: candidates.removeCandidatesByWidget,
    removeMissingMediaByNodeId: candidates.removeCandidatesByNodeId,
    removeMissingMediaInContainer: candidates.removeCandidatesInContainer,
    clearMissingMedia: candidates.clear,
    restartVerification: candidates.restartVerification,
    endVerification: candidates.endVerification,
    abortVerification: candidates.abortVerification,
  }
})
