import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

import { LiteGraph, SubgraphNode } from '@/lib/litegraph/src/litegraph'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { updatePendingWarnings } from '@/platform/workflow/management/utils/pendingWarnings'
import { viewedRootGraphId } from '@/platform/workflow/management/viewedRootGraph'
import { getCnrIdFromNode } from '@/platform/workflowErrors/nodeReplacement/cnrIdUtil'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import type {
  MissingNodeType,
  NodeReplacement,
} from '@/platform/workflowErrors/nodeReplacement/types'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import {
  collectAllNodes,
  getExecutionIdByNode,
} from '@/utils/graphTraversalUtil'

import { getCoreEquivalent } from './coreEquivalentAllowlist'

function replacementFieldsFor(replacement: NodeReplacement | null) {
  return {
    isReplaceable: replacement !== null,
    replacement: replacement ?? undefined,
  }
}

export function missingNodeReplacementFields(
  type: string,
  saved?: Parameters<typeof getCoreEquivalent>[0] | null,
) {
  const candidate = saved ? getCoreEquivalent(saved) : null
  return {
    editorReplacementCandidate: candidate ?? undefined,
    ...replacementFieldsFor(
      useNodeReplacementStore().resolveMissingNodeReplacement(type, candidate),
    ),
  }
}

function withCurrentReplacement(nodeType: MissingNodeType): MissingNodeType {
  if (typeof nodeType === 'string') return nodeType
  const replacement = useNodeReplacementStore().resolveMissingNodeReplacement(
    nodeType.type,
    nodeType.editorReplacementCandidate,
  )
  return { ...nodeType, ...replacementFieldsFor(replacement) }
}

function isRegisteredFor(node: LGraphNode, type: string): boolean {
  if (!(type in LiteGraph.registered_node_types)) return false
  const registered = LiteGraph.registered_node_types[type]
  return (
    !(registered.prototype instanceof SubgraphNode) || node.isSubgraphNode()
  )
}

/** Scan the live graph for unregistered node types and build a full MissingNodeType list. */
function scanMissingNodes(rootGraph: LGraph): MissingNodeType[] {
  const missingNodeTypes: MissingNodeType[] = []

  const allNodes = collectAllNodes(rootGraph)

  for (const node of allNodes) {
    if (
      node.mode === LGraphEventMode.NEVER ||
      node.mode === LGraphEventMode.BYPASS
    )
      continue

    const originalType = node.last_serialization?.type ?? node.type

    if (isRegisteredFor(node, originalType)) continue

    const cnrId = getCnrIdFromNode(node)
    const executionId = getExecutionIdByNode(rootGraph, node)

    missingNodeTypes.push({
      type: originalType,
      nodeId: executionId ?? String(node.id),
      cnrId,
      ...missingNodeReplacementFields(originalType, node.last_serialization),
    })
  }

  return missingNodeTypes
}

/** Re-scan the graph for missing nodes and update the error store. */
export function rescanAndSurfaceMissingNodes(rootGraph: LGraph): void {
  const types = scanMissingNodes(rootGraph)
  const rootGraphId = toRootGraphId(rootGraph.id)
  const missingNodesStore = useMissingNodesErrorStore()
  const hadMissingNodes =
    missingNodesStore.missingNodesErrorFor(rootGraphId) !== null
  if (
    missingNodesStore.surfaceMissingNodes(rootGraphId, types) &&
    viewedRootGraphId() === rootGraphId
  ) {
    useErrorOverlayStore().showErrorOverlay(rootGraphId)
  }
  if (hadMissingNodes && !types.length)
    useExecutionErrorStore().retireResolvedMissingNodePromptError(rootGraphId)
}

/** Re-resolve replacements on surfaced and pending missing nodes, for replacements that loaded after the workflow. */
export function refreshMissingNodeReplacements(): void {
  useMissingNodesErrorStore().updateEveryMissingNodeType(withCurrentReplacement)
  for (const workflow of useWorkflowStore().openWorkflows) {
    const pending = workflow.pendingWarnings?.missingNodeTypes
    if (!pending) continue
    updatePendingWarnings(workflow, {
      missingNodeTypes: pending.map(withCurrentReplacement),
    })
  }
}

export async function reloadMissingNodeReplacements(): Promise<void> {
  refreshMissingNodeReplacements()
  const store = useNodeReplacementStore()
  if (!store.isEnabled || store.isLoaded) return
  await store.load()
  refreshMissingNodeReplacements()
}
