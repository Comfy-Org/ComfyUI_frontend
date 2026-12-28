import { combineAbortSignals } from '@comfyorg/api-client/abortSignal'
import {
  LGraphEventMode,
  NodeSlotType,
} from '@comfyorg/graph-model/globalEnums'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { LGraphTriggerEvent } from '@comfyorg/graph-model/graphTriggers'
import type {
  NodeBeforeRemovedEvent,
  NodeLifecycleEvent,
} from '@comfyorg/graph-model/LGraphEventMap'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { getParentExecutionIds } from '@comfyorg/graph-model/nodeIdentification'
import { LiteGraph, Subgraph } from '@comfyorg/litegraph/litegraph'
import type { LGraph, LGraphNode } from '@comfyorg/litegraph/litegraph'
import { resolvePromotedWidgetSource } from '@comfyorg/litegraph/subgraph/promotion/resolvePromotedWidgetSource'
import { getCnrIdFromNode } from '@comfyorg/litegraph/utils/cnrIdUtil'
import {
  collectAllNodes,
  getExecutionIdByNode,
  getExecutionIdForNodeInGraph,
  getNodeByExecutionId,
  isExecutionPathActive,
  isMissingCandidateActive,
} from '@comfyorg/litegraph/utils/graphTraversalUtil'

/**
 * Installs per-node error-clearing callbacks (onConnectionsChange,
 * onWidgetChanged) on all current and future nodes in a graph.
 *
 * Decoupled from the Vue rendering lifecycle so that error auto-clearing
 * works in legacy canvas mode as well.
 */
import { useChainCallback } from '@/composables/functional/useChainCallback'
import { isGraphLoading } from '@/core/graph/graphLoadState'
import { onRootGraphReleased } from '@/core/graph/rootGraphRelease'
import { createPromotionErrorReconciler } from '@/core/graph/subgraph/createPromotionErrorReconciler'
import { assetService } from '@/platform/assets/services/assetService'
import { findWorkflowOwningRootGraph } from '@/platform/workflow/management/workflowOwningRootGraph'
import {
  hasMediaWidget,
  isMissingMediaCandidateActive,
  isMissingMediaCandidateScopeActive,
  scanNodeMediaCandidates,
  verifyMediaCandidates,
} from '@/platform/workflowErrors/missingMedia/missingMediaScan'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import { commitRewrittenValues } from '@/platform/workflowErrors/missingModel/commitRewrittenValues'
import {
  scanNodeModelCandidates,
  verifyAssetSupportedCandidates,
} from '@/platform/workflowErrors/missingModel/missingModelScan'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { cloudReleaseModelOptions } from '@/platform/workflowErrors/missingModel/releaseModelOptions'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'
import { useDeprecatedNodesStore } from '@/platform/workflowErrors/nodeReplacement/deprecatedNodesStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useModelToNodeStore } from '@/stores/modelToNodeStore'

const hookedNodes = new WeakSet<LGraphNode>()

type OriginalCallbacks = {
  onConnectionsChange: LGraphNode['onConnectionsChange']
  onWidgetChanged: LGraphNode['onWidgetChanged']
}

const originalCallbacks = new WeakMap<LGraphNode, OriginalCallbacks>()

function getRemovedNodeExecutionId(graph: LGraph, nodeId: NodeId): string {
  return (
    getExecutionIdForNodeInGraph(graph.rootGraph, graph, nodeId) ??
    String(nodeId)
  )
}

function installNodeHooks(node: LGraphNode): void {
  if (hookedNodes.has(node)) return
  hookedNodes.add(node)

  originalCallbacks.set(node, {
    onConnectionsChange: node.onConnectionsChange,
    onWidgetChanged: node.onWidgetChanged,
  })

  node.onConnectionsChange = useChainCallback(
    node.onConnectionsChange,
    function (type, slotIndex: number | undefined, isConnected) {
      if (type !== NodeSlotType.INPUT || slotIndex === undefined) return
      const rootGraph = node.graph?.rootGraph
      if (!rootGraph) return
      const slotName = node.inputs.at(slotIndex)?.name
      if (!slotName) return
      const execId = getExecutionIdByNode(rootGraph, node)
      if (!execId) return
      if (isConnected) {
        useExecutionErrorStore().clearSimpleNodeErrors(
          rootGraph,
          execId,
          slotName,
        )
      }
      queueMicrotask(() => {
        if (isGraphLoading(rootGraph)) return
        dropOutOfScopeMissingMedia(rootGraph)
        if (!isConnected) scanSingleNodeMedia(node)
      })
    },
  )

  node.onWidgetChanged = useChainCallback(
    node.onWidgetChanged,
    function (name, newValue, _oldValue, widget) {
      const rootGraph = node.graph?.rootGraph
      if (!rootGraph) return
      const hostExecId = getExecutionIdByNode(rootGraph, node)
      if (!hostExecId) return

      const bounds = { min: widget.options.min, max: widget.options.max }
      const source = resolvePromotedWidgetSource(rootGraph, node, widget)
      if (source?.sourceExecutionId) {
        useExecutionErrorStore().clearWidgetRelatedErrors({
          rootGraph,
          executionId: source.sourceExecutionId,
          errorInputName: source.sourceWidgetName,
          widgetName: source.sourceWidgetName,
          newValue,
          bounds,
        })
      }

      useExecutionErrorStore().clearWidgetRelatedErrors({
        rootGraph,
        executionId: hostExecId,
        errorInputName: name,
        widgetName: widget.name,
        newValue,
        bounds,
      })
    },
  )
}

function restoreNodeHooks(node: LGraphNode): void {
  const originals = originalCallbacks.get(node)
  if (!originals) return
  node.onConnectionsChange = originals.onConnectionsChange
  node.onWidgetChanged = originals.onWidgetChanged
  originalCallbacks.delete(node)
  hookedNodes.delete(node)
}

function installNodeHooksRecursive(
  node: LGraphNode,
  visited: Set<Subgraph> = new Set(),
): void {
  installNodeHooks(node)
  if (node.isSubgraphNode()) {
    if (visited.has(node.subgraph)) return
    visited.add(node.subgraph)
    for (const innerNode of node.subgraph._nodes) {
      installNodeHooksRecursive(innerNode, visited)
    }
    visited.delete(node.subgraph)
  }
}

function restoreNodeHooksRecursive(
  node: LGraphNode,
  visited: Set<Subgraph> = new Set(),
): void {
  restoreNodeHooks(node)
  if (node.isSubgraphNode()) {
    if (visited.has(node.subgraph)) return
    visited.add(node.subgraph)
    for (const innerNode of node.subgraph._nodes) {
      restoreNodeHooksRecursive(innerNode, visited)
    }
    visited.delete(node.subgraph)
  }
}

function isNodeInactive(mode: number): boolean {
  return mode === LGraphEventMode.NEVER || mode === LGraphEventMode.BYPASS
}

function scanNodeErrorTargets(
  node: LGraphNode,
  scanNode: (node: LGraphNode) => void,
): void {
  if (!node.graph) return

  if (node.isSubgraphNode()) {
    scanNode(node)
    for (const innerNode of collectAllNodes(node.subgraph)) {
      if (isNodeInactive(innerNode.mode)) continue
      scanNode(innerNode)
    }
    return
  }

  scanNode(node)
}

function getActiveExecutionId(
  rootGraph: LGraph,
  node: LGraphNode,
): string | null {
  const execId = getExecutionIdByNode(rootGraph, node)
  if (!execId || !isExecutionPathActive(rootGraph, execId)) return null
  return execId
}

/** Scan a single node and add confirmed missing model/media to stores.
 *  For subgraph containers, also scans all active interior nodes. */
function scanAndAddNodeErrors(node: LGraphNode): void {
  scanNodeErrorTargets(node, scanSingleNodeErrors)
}

function scanSingleNodeErrors(node: LGraphNode): void {
  scanSingleNodeModelsAndTypes(node)
  scanSingleNodeMedia(node)
}

function scanSingleNodeModelsAndTypes(
  node: LGraphNode,
  pendingVerifications?: Promise<void>[],
  signal?: AbortSignal,
): void {
  const rootGraph = node.graph?.rootGraph
  if (!rootGraph) return
  const execId = getActiveExecutionId(rootGraph, node)
  if (!execId) return
  const rootGraphId = toRootGraphId(rootGraph.id)

  const modelCandidates = scanNodeModelCandidates(
    rootGraph,
    node,
    assetService.shouldUseWidgetAssetPicker,
    (nodeType) => useModelToNodeStore().getCategoryForNodeType(nodeType),
    cloudReleaseModelOptions(),
  )
  commitRewrittenValues(
    findWorkflowOwningRootGraph(rootGraphId),
    modelCandidates,
  )
  const confirmedModels = modelCandidates.filter((c) => c.isMissing === true)
  if (confirmedModels.length) {
    useMissingModelStore().addMissingModels(rootGraphId, confirmedModels)
  }
  const pendingModels = modelCandidates.filter((c) => c.isMissing === undefined)
  if (pendingModels.length) {
    const verification = verifyAndAddPendingModels(
      rootGraph,
      pendingModels,
      signal,
    )
    if (pendingVerifications) pendingVerifications.push(verification)
    else void verification
  }

  if (node.isSubgraphNode()) return

  useDeprecatedNodesStore().addNode(node, execId)
  const originalType = node.last_serialization?.type ?? node.type
  if (!(originalType in LiteGraph.registered_node_types)) {
    const nodeReplacementStore = useNodeReplacementStore()
    const replacement = nodeReplacementStore.getReplacementFor(originalType)
    const store = useMissingNodesErrorStore()
    const existing = store.missingNodesErrorFor(rootGraphId)?.nodeTypes ?? []
    store.surfaceMissingNodes(rootGraphId, [
      ...existing,
      {
        type: originalType,
        nodeId: execId,
        cnrId: getCnrIdFromNode(node),
        isReplaceable: replacement !== null,
        replacement: replacement ?? undefined,
      },
    ])
  }
}

function scanSingleNodeMedia(
  node: LGraphNode,
  pendingVerifications?: Promise<void>[],
  signal?: AbortSignal,
): void {
  const rootGraph = node.graph?.rootGraph
  if (!rootGraph) return
  if (hasMediaWidget(node) && !getActiveExecutionId(rootGraph, node)) return

  const mediaCandidates = scanNodeMediaCandidates(rootGraph, node)
  const confirmedMedia = mediaCandidates.filter((c) => c.isMissing === true)
  if (confirmedMedia.length) {
    useMissingMediaStore().addMissingMedia(
      toRootGraphId(rootGraph.id),
      confirmedMedia,
    )
  }
  const pendingMedia = mediaCandidates.filter((c) => c.isMissing === undefined)
  if (pendingMedia.length) {
    const verification = verifyAndAddPendingMedia(
      rootGraph,
      pendingMedia,
      signal,
    )
    if (pendingVerifications) pendingVerifications.push(verification)
    else void verification
  }
}

function isModelCandidateStillMissingAndActive(
  rootGraph: LGraph,
  candidate: MissingModelCandidate,
): boolean {
  if (!isMissingCandidateActive(rootGraph, candidate)) return false
  if (candidate.nodeId == null) return true

  const node = getNodeByExecutionId(rootGraph, String(candidate.nodeId))
  const widget = node?.widgets?.find(
    (candidateWidget) => candidateWidget.name === candidate.widgetName,
  )
  if (!node || !widget || widget.value !== candidate.name) return false
  if (node.getSlotFromWidget(widget)?.link != null) return false
  if (!node.isSubgraphNode()) return true

  return (
    resolvePromotedWidgetSource(rootGraph, node, widget)?.sourceExecutionId ===
    candidate.sourceExecutionId
  )
}

function hasSameNodeOwner(
  rootGraph: LGraph,
  candidate: { nodeId?: string | number | null },
  ownerAtScan: LGraphNode | null | undefined,
): boolean {
  return (
    candidate.nodeId == null ||
    ownerAtScan === getNodeByExecutionId(rootGraph, String(candidate.nodeId))
  )
}

function abortOnRootGraphRelease(
  rootGraphId: RootGraphId,
  scanSignal: AbortSignal | undefined,
): { signal: AbortSignal; stop: () => void } {
  const released = new AbortController()
  const stop = onRootGraphReleased((releasedId) => {
    if (releasedId === rootGraphId) released.abort()
  })
  return {
    signal: scanSignal
      ? combineAbortSignals([scanSignal, released.signal])
      : released.signal,
    stop,
  }
}

async function verifyAndAddPendingModels(
  rootGraphAtScan: LGraph,
  pending: MissingModelCandidate[],
  scanSignal?: AbortSignal,
): Promise<void> {
  const rootGraphIdAtScan = toRootGraphId(rootGraphAtScan.id)
  const { signal, stop } = abortOnRootGraphRelease(
    rootGraphIdAtScan,
    scanSignal,
  )
  const ownersAtScan = new Map(
    pending.map((candidate) => [
      candidate,
      candidate.nodeId == null
        ? null
        : getNodeByExecutionId(rootGraphAtScan, String(candidate.nodeId)),
    ]),
  )
  try {
    await verifyAssetSupportedCandidates(pending, signal)
    if (signal.aborted || rootGraphAtScan.id !== rootGraphIdAtScan) return
    const owned = pending.filter((candidate) =>
      hasSameNodeOwner(rootGraphAtScan, candidate, ownersAtScan.get(candidate)),
    )
    const verified = owned.filter((candidate) =>
      isModelCandidateStillMissingAndActive(rootGraphAtScan, candidate),
    )
    commitRewrittenValues(findWorkflowOwningRootGraph(rootGraphIdAtScan), owned)
    if (verified.length)
      useMissingModelStore().addMissingModels(rootGraphIdAtScan, verified)
  } catch (error: unknown) {
    console.warn('[useErrorClearingHooks] model verification failed:', error)
  } finally {
    stop()
  }
}

async function verifyAndAddPendingMedia(
  rootGraphAtScan: LGraph,
  pending: MissingMediaCandidate[],
  scanSignal?: AbortSignal,
): Promise<void> {
  const rootGraphIdAtScan = toRootGraphId(rootGraphAtScan.id)
  const { signal, stop } = abortOnRootGraphRelease(
    rootGraphIdAtScan,
    scanSignal,
  )
  const ownersAtScan = new Map(
    pending.map((candidate) => [
      candidate,
      getNodeByExecutionId(rootGraphAtScan, String(candidate.nodeId)),
    ]),
  )
  try {
    await verifyMediaCandidates(pending, { signal })
    if (signal.aborted || rootGraphAtScan.id !== rootGraphIdAtScan) return
    const verified = pending.filter(
      (candidate) =>
        hasSameNodeOwner(
          rootGraphAtScan,
          candidate,
          ownersAtScan.get(candidate),
        ) && isMissingMediaCandidateActive(rootGraphAtScan, candidate),
    )
    if (verified.length)
      useMissingMediaStore().addMissingMedia(rootGraphIdAtScan, verified)
  } catch (error: unknown) {
    console.warn('[useErrorClearingHooks] media verification failed:', error)
  } finally {
    stop()
  }
}

function scanAddedNode(
  rootGraph: LGraph,
  node: LGraphNode,
  scanNode: (node: LGraphNode) => void,
): void {
  if (node.graph?.rootGraph !== rootGraph || isGraphLoading(rootGraph)) return
  if (isNodeInactive(node.mode)) return
  scanNodeErrorTargets(node, scanNode)
}

async function runAddedNodeScan(
  rootGraph: LGraph,
  node: LGraphNode,
  signal: AbortSignal,
): Promise<void> {
  const pendingVerifications: Promise<void>[] = []

  try {
    await Promise.resolve()
    if (signalAborted(signal)) return
    scanAddedNode(rootGraph, node, (target) =>
      scanSingleNodeModelsAndTypes(target, pendingVerifications, signal),
    )

    await Promise.resolve()
    if (signalAborted(signal)) return
    scanAddedNode(rootGraph, node, (target) =>
      scanSingleNodeMedia(target, pendingVerifications, signal),
    )
  } finally {
    await Promise.allSettled(pendingVerifications)
  }
}

interface PendingScanControl {
  cancel: () => void
  finish: () => void
}

function signalAborted(signal: AbortSignal): boolean {
  return signal.aborted
}

function scheduleAddedNodeScan(
  node: LGraphNode,
  pendingScans: Map<LGraphNode, Set<PendingScanControl>>,
): void {
  const rootGraph = node.graph?.rootGraph
  if (!rootGraph || isGraphLoading(rootGraph)) return
  if (isNodeInactive(node.mode)) return

  const executionId = getExecutionIdByNode(rootGraph, node)
  if (!executionId) return

  const finishPendingScan = useExecutionErrorStore().beginAddedNodeErrorScan(
    rootGraph,
    executionId,
  )
  const abortController = new AbortController()
  const existingScans = pendingScans.get(node)
  const scansForNode = existingScans ?? new Set<PendingScanControl>()
  if (!existingScans) {
    pendingScans.set(node, scansForNode)
  }

  function finish() {
    finishPendingScan()
    scansForNode.delete(control)
    if (scansForNode.size === 0) pendingScans.delete(node)
  }

  function cancel() {
    abortController.abort()
    finish()
  }

  const control = { cancel, finish }
  scansForNode.add(control)
  void runAddedNodeScan(rootGraph, node, abortController.signal)
    .catch((error: unknown) => {
      console.warn('[useErrorClearingHooks] added-node scan failed:', error)
    })
    .finally(finish)
}

function handleNodeModeChange(
  localGraph: LGraph,
  nodeId: NodeId,
  oldMode: number,
  newMode: number,
): void {
  const rootGraph = localGraph.rootGraph

  const wasInactive = isNodeInactive(oldMode)
  const isNowInactive = isNodeInactive(newMode)

  if (wasInactive === isNowInactive) return

  const node = localGraph.getNodeById(nodeId)
  if (!node) return

  const execId = getExecutionIdByNode(rootGraph, node)
  if (!execId) return

  if (isNowInactive) {
    removeNodeErrors(rootGraph, node, execId)
    dropOutOfScopeMissingMedia(rootGraph)
  } else {
    scanAndAddNodeErrors(node)
    scanAncestorSubgraphHosts(rootGraph, execId)
    const executionErrorStore = useExecutionErrorStore()
    if (executionErrorStore.diagnosticsFor(rootGraph).hasMissingError) {
      useErrorOverlayStore().showErrorOverlay(toRootGraphId(rootGraph.id))
    }
  }
}

function scanAncestorSubgraphHosts(rootGraph: LGraph, execId: string): void {
  for (const ancestorId of getParentExecutionIds(execId)) {
    if (!isExecutionPathActive(rootGraph, ancestorId)) continue
    const ancestor = getNodeByExecutionId(rootGraph, ancestorId)
    if (ancestor?.isSubgraphNode()) scanSingleNodeErrors(ancestor)
  }
}

function removeNodeErrors(
  rootGraph: LGraph,
  node: LGraphNode,
  execId: string,
): void {
  const rootGraphId = toRootGraphId(rootGraph.id)
  const modelStore = useMissingModelStore()
  const mediaStore = useMissingMediaStore()
  const nodesStore = useMissingNodesErrorStore()
  const hadMissingNodes = nodesStore.missingNodesErrorFor(rootGraphId) !== null
  const executionErrorStore = useExecutionErrorStore()

  modelStore.removeMissingModelsByNodeId(rootGraphId, execId)
  modelStore.removeMissingModelsBySourceScope(rootGraphId, execId)
  mediaStore.removeMissingMediaByNodeId(rootGraphId, execId)
  nodesStore.removeMissingNodesByNodeId(rootGraphId, execId)
  useDeprecatedNodesStore().removeByNodeId(execId)
  executionErrorStore.removeNodeWarnings(rootGraphId, execId)

  if (node.isSubgraphNode()) {
    modelStore.removeMissingModelsInContainer(rootGraphId, execId)
    mediaStore.removeMissingMediaInContainer(rootGraphId, execId)
    nodesStore.removeMissingNodesInContainer(rootGraphId, execId)
  }
  if (hadMissingNodes)
    executionErrorStore.retireResolvedMissingNodePromptError(rootGraphId)
}

function dropOutOfScopeMissingMedia(rootGraph: LGraph): void {
  if (isGraphLoading(rootGraph)) return

  const rootGraphId = toRootGraphId(rootGraph.id)
  const mediaStore = useMissingMediaStore()
  const candidates = mediaStore.missingMediaCandidatesFor(rootGraphId)
  if (!candidates) return
  const inScope = candidates.filter((candidate) =>
    isMissingMediaCandidateScopeActive(rootGraph, candidate),
  )
  if (inScope.length === candidates.length) return
  mediaStore.setMissingMedia(rootGraphId, inScope)
}

export function installErrorClearingHooks(graph: LGraph): () => void {
  const pendingScans = new Map<LGraphNode, Set<PendingScanControl>>()
  let disposed = false
  let pendingOutOfScopeDrop = false

  const scheduleDropOutOfScopeMissingMedia = (): void => {
    if (pendingOutOfScopeDrop) return
    pendingOutOfScopeDrop = true
    queueMicrotask(() => {
      pendingOutOfScopeDrop = false
      if (disposed) return
      dropOutOfScopeMissingMedia(graph.rootGraph)
    })
  }

  const promotionErrors = createPromotionErrorReconciler({
    dropOutOfScope: () => dropOutOfScopeMissingMedia(graph.rootGraph),
    rescanHost: (subgraphNode) =>
      scanNodeErrorTargets(subgraphNode, scanSingleNodeMedia),
    removeHostWidgetCandidate: (subgraphNode, widgetName) => {
      const rootGraph = subgraphNode.graph?.rootGraph
      if (!rootGraph) return
      const executionId = getExecutionIdByNode(rootGraph, subgraphNode)
      if (!executionId) return
      useMissingMediaStore().removeMissingMediaByWidget(
        toRootGraphId(rootGraph.id),
        executionId,
        widgetName,
      )
    },
  })

  if (graph instanceof Subgraph) promotionErrors.attach(graph)
  for (const node of graph._nodes) {
    installNodeHooksRecursive(node)
    promotionErrors.attachNode(node)
  }

  const onNodeAdded = ({ detail: { node } }: NodeLifecycleEvent) => {
    if (disposed) return
    installNodeHooksRecursive(node)
    promotionErrors.attachNode(node)
    scheduleAddedNodeScan(node, pendingScans)
  }

  const onNodeRemoved = ({ detail: { node } }: NodeBeforeRemovedEvent) => {
    if (disposed) return
    for (const scan of pendingScans.get(node) ?? []) scan.cancel()
    const execId = getRemovedNodeExecutionId(graph, node.id)
    removeNodeErrors(graph.rootGraph, node, execId)
    scheduleDropOutOfScopeMissingMedia()
    restoreNodeHooksRecursive(node)
    promotionErrors.detachNode(node)
  }

  graph.events.addEventListener('node:added', onNodeAdded)
  graph.events.addEventListener('node:before-removed', onNodeRemoved)

  const originalOnTrigger = graph.onTrigger
  graph.onTrigger = (event: LGraphTriggerEvent) => {
    if (disposed) {
      originalOnTrigger?.(event)
      return
    }
    if (event.type === 'node:property:changed' && event.property === 'mode') {
      handleNodeModeChange(
        graph,
        toNodeId(event.nodeId),
        event.oldValue as number,
        event.newValue as number,
      )
    }
    originalOnTrigger?.(event)
  }

  return () => {
    if (disposed) return
    disposed = true
    for (const scans of pendingScans.values()) {
      for (const scan of scans) scan.finish()
    }
    for (const node of graph._nodes) {
      restoreNodeHooksRecursive(node)
    }
    graph.events.removeEventListener('node:added', onNodeAdded)
    graph.events.removeEventListener('node:before-removed', onNodeRemoved)
    graph.onTrigger = originalOnTrigger || undefined
    promotionErrors.dispose()
  }
}
