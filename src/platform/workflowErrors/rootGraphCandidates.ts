import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import { groupBy } from 'es-toolkit'
import { onScopeDispose, shallowReactive } from 'vue'

import { onRootGraphReleased } from '@/core/graph/rootGraphRelease'

interface RootGraphCandidate {
  nodeId?: SerializedNodeId
  widgetName: string
  name: string
}

interface RootGraphCandidatesOptions<T> {
  onRemoved?: (removed: T[]) => void
}

function widgetKey(nodeId: SerializedNodeId | undefined, widgetName: string) {
  return `${String(nodeId)}::${widgetName}`
}

function candidateKey(candidate: RootGraphCandidate) {
  return `${widgetKey(candidate.nodeId, candidate.widgetName)}::${candidate.name}`
}

/** Missing-resource candidates and verifications of each live root graph; call from a setup store. */
export function useRootGraphCandidates<T extends RootGraphCandidate>({
  onRemoved,
}: RootGraphCandidatesOptions<T> = {}) {
  const candidatesByRoot = shallowReactive(new Map<RootGraphId, T[]>())
  const verifications = new Map<RootGraphId, AbortController>()
  const runningVerifications = shallowReactive(new Set<RootGraphId>())
  const candidatesByWidget = new WeakMap<T[], Record<string, T[]>>()

  onScopeDispose(onRootGraphReleased(clear))

  function candidatesFor(rootGraphId: RootGraphId): T[] | null {
    return candidatesByRoot.get(rootGraphId) ?? null
  }

  function candidatesOnWidget(
    rootGraphId: RootGraphId,
    nodeId: string,
    widgetName: string,
  ): T[] {
    const candidates = candidatesByRoot.get(rootGraphId)
    if (!candidates) return []
    let index = candidatesByWidget.get(candidates)
    if (!index) {
      index = groupBy(candidates, (c) => widgetKey(c.nodeId, c.widgetName))
      candidatesByWidget.set(candidates, index)
    }
    return index[`${nodeId}::${widgetName}`] ?? []
  }

  function hasCandidateAnywhere(matches: (candidate: T) => boolean): boolean {
    for (const candidates of candidatesByRoot.values()) {
      if (candidates.some(matches)) return true
    }
    return false
  }

  function setCandidates(rootGraphId: RootGraphId, candidates: T[]) {
    if (candidates.length) candidatesByRoot.set(rootGraphId, candidates)
    else candidatesByRoot.delete(rootGraphId)
  }

  function addCandidates(rootGraphId: RootGraphId, candidates: T[]) {
    const existing = candidatesByRoot.get(rootGraphId) ?? []
    const existingKeys = new Set(existing.map(candidateKey))
    const added = candidates.filter((c) => !existingKeys.has(candidateKey(c)))
    if (added.length) setCandidates(rootGraphId, [...existing, ...added])
  }

  function retainCandidates(
    rootGraphId: RootGraphId,
    keep: (candidate: T) => boolean,
  ) {
    const current = candidatesByRoot.get(rootGraphId)
    if (!current) return
    const remaining = current.filter(keep)
    if (remaining.length === current.length) return
    setCandidates(rootGraphId, remaining)
    const kept = new Set(remaining)
    onRemoved?.(current.filter((c) => !kept.has(c)))
  }

  function removeCandidatesByWidget(
    rootGraphId: RootGraphId,
    nodeId: string,
    widgetName: string,
  ) {
    retainCandidates(
      rootGraphId,
      (c) => !(String(c.nodeId) === nodeId && c.widgetName === widgetName),
    )
  }

  function removeCandidatesByNodeId(rootGraphId: RootGraphId, nodeId: string) {
    retainCandidates(rootGraphId, (c) => String(c.nodeId) !== nodeId)
  }

  function removeCandidatesInContainer(
    rootGraphId: RootGraphId,
    executionId: string,
  ) {
    const prefix = `${executionId}:`
    retainCandidates(
      rootGraphId,
      (c) => c.nodeId == null || !String(c.nodeId).startsWith(prefix),
    )
  }

  function endVerification(
    rootGraphId: RootGraphId,
    controller: AbortController,
  ) {
    if (verifications.get(rootGraphId) === controller)
      runningVerifications.delete(rootGraphId)
  }

  function restartVerification(rootGraphId: RootGraphId): AbortController {
    verifications.get(rootGraphId)?.abort()
    const controller = new AbortController()
    verifications.set(rootGraphId, controller)
    runningVerifications.add(rootGraphId)
    return controller
  }

  function isVerifying(rootGraphId: RootGraphId): boolean {
    return runningVerifications.has(rootGraphId)
  }

  function abortVerification(rootGraphId: RootGraphId) {
    verifications.get(rootGraphId)?.abort()
    verifications.delete(rootGraphId)
    runningVerifications.delete(rootGraphId)
  }

  function clear(rootGraphId: RootGraphId) {
    abortVerification(rootGraphId)
    const removed = candidatesByRoot.get(rootGraphId)
    if (!removed) return
    candidatesByRoot.delete(rootGraphId)
    onRemoved?.(removed)
  }

  return {
    candidatesFor,
    candidatesOnWidget,
    hasCandidateAnywhere,
    setCandidates,
    addCandidates,
    retainCandidates,
    removeCandidatesByWidget,
    removeCandidatesByNodeId,
    removeCandidatesInContainer,
    restartVerification,
    endVerification,
    isVerifying,
    abortVerification,
    clear,
  }
}
