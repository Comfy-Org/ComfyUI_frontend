import { defineStore } from 'pinia'
import { onScopeDispose, ref } from 'vue'

import { onRootGraphReleased } from '@/core/graph/rootGraphRelease'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import { isMissingWarningVisible } from '@/platform/settings/missingWarningVisibility'
import { useTemplateInputDownloadStore } from '@/platform/workflow/templates/stores/templateInputDownloadStore'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { getAncestorExecutionIds } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'

/** Missing media candidates of each live root graph. */
export const useMissingMediaStore = defineStore('missingMedia', () => {
  const templateInputDownloadStore = useTemplateInputDownloadStore()

  const candidatesByRoot = ref(new Map<RootGraphId, MissingMediaCandidate[]>())
  const verificationControllers = new Map<RootGraphId, AbortController>()

  onScopeDispose(
    onRootGraphReleased((rootGraphId) => {
      abortVerification(rootGraphId)
      candidatesByRoot.value.delete(rootGraphId)
    })
  )

  /** Every candidate recorded for the root graph, or `null` when none are. */
  function missingMediaCandidatesFor(
    rootGraphId: RootGraphId
  ): MissingMediaCandidate[] | null {
    return candidatesByRoot.value.get(rootGraphId) ?? null
  }

  /** Candidates to display; `null` while the missing media warning is off. */
  function visibleMissingMediaCandidatesFor(
    rootGraphId: RootGraphId
  ): MissingMediaCandidate[] | null {
    return isMissingWarningVisible('media')
      ? missingMediaCandidatesFor(rootGraphId)
      : null
  }

  /** Visible candidates the user can still act on, excluding in-flight template input downloads. */
  function actionableMissingMediaCandidates(
    rootGraphId: RootGraphId
  ): MissingMediaCandidate[] {
    return (visibleMissingMediaCandidatesFor(rootGraphId) ?? []).filter(
      ({ name }) => !templateInputDownloadStore.blockingFilenames.has(name)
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
      actionableMissingMediaCandidates(rootGraphId).map((m) => String(m.nodeId))
    )
  }

  /** Missing media execution ids together with every ancestor container id. */
  function missingMediaAncestorExecutionIds(
    rootGraphId: RootGraphId
  ): Set<NodeExecutionId> {
    const ids = new Set<NodeExecutionId>()
    for (const nodeId of missingMediaNodeIds(rootGraphId)) {
      for (const id of getAncestorExecutionIds(nodeId)) ids.add(id)
    }
    return ids
  }

  function isWidgetMissingMedia(
    rootGraphId: RootGraphId,
    nodeId: NodeExecutionId,
    widgetName: string
  ): boolean {
    return actionableMissingMediaCandidates(rootGraphId).some(
      (m) => String(m.nodeId) === String(nodeId) && m.widgetName === widgetName
    )
  }

  /** Aborts the root graph's previous verification and returns a controller for the next. */
  function createVerificationAbortController(
    rootGraphId: RootGraphId
  ): AbortController {
    verificationControllers.get(rootGraphId)?.abort()
    const controller = new AbortController()
    verificationControllers.set(rootGraphId, controller)
    return controller
  }

  function abortVerification(rootGraphId: RootGraphId) {
    verificationControllers.get(rootGraphId)?.abort()
    verificationControllers.delete(rootGraphId)
  }

  function writeCandidates(
    rootGraphId: RootGraphId,
    candidates: MissingMediaCandidate[]
  ) {
    if (candidates.length) candidatesByRoot.value.set(rootGraphId, candidates)
    else candidatesByRoot.value.delete(rootGraphId)
  }

  function retainCandidates(
    rootGraphId: RootGraphId,
    keep: (candidate: MissingMediaCandidate) => boolean
  ) {
    const current = candidatesByRoot.value.get(rootGraphId)
    if (!current) return
    const remaining = current.filter(keep)
    if (remaining.length !== current.length)
      writeCandidates(rootGraphId, remaining)
  }

  function setMissingMedia(
    rootGraphId: RootGraphId,
    media: MissingMediaCandidate[]
  ) {
    writeCandidates(rootGraphId, media)
  }

  function removeMissingMediaByWidget(
    rootGraphId: RootGraphId,
    nodeId: string,
    widgetName: string
  ) {
    retainCandidates(
      rootGraphId,
      (m) => !(String(m.nodeId) === nodeId && m.widgetName === widgetName)
    )
  }

  function removeMissingMediaByNodeId(
    rootGraphId: RootGraphId,
    nodeId: string
  ) {
    retainCandidates(rootGraphId, (m) => String(m.nodeId) !== nodeId)
  }

  /** Removes candidates whose node id starts with `prefix`, such as `${execId}:`. */
  function removeMissingMediaByPrefix(
    rootGraphId: RootGraphId,
    prefix: string
  ) {
    retainCandidates(rootGraphId, (m) => !String(m.nodeId).startsWith(prefix))
  }

  function addMissingMedia(
    rootGraphId: RootGraphId,
    media: MissingMediaCandidate[]
  ) {
    if (!media.length) return
    const existing = candidatesByRoot.value.get(rootGraphId) ?? []
    const existingKeys = new Set(
      existing.map((m) => `${String(m.nodeId)}::${m.widgetName}::${m.name}`)
    )
    const newMedia = media.filter(
      (m) =>
        !existingKeys.has(`${String(m.nodeId)}::${m.widgetName}::${m.name}`)
    )
    if (newMedia.length)
      writeCandidates(rootGraphId, [...existing, ...newMedia])
  }

  function clearMissingMedia(rootGraphId: RootGraphId) {
    abortVerification(rootGraphId)
    candidatesByRoot.value.delete(rootGraphId)
  }

  return {
    missingMediaCandidatesFor,
    visibleMissingMediaCandidatesFor,
    hasMissingMedia,
    missingMediaCount,
    missingMediaNodeIds,
    missingMediaAncestorExecutionIds,
    isWidgetMissingMedia,

    setMissingMedia,
    addMissingMedia,
    removeMissingMediaByWidget,
    removeMissingMediaByNodeId,
    removeMissingMediaByPrefix,
    clearMissingMedia,
    createVerificationAbortController,
    abortVerification
  }
})
