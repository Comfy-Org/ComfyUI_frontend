import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { updatePendingWarnings } from '@/platform/workflow/core/utils/pendingWarnings'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import type {
  MissingNodeType,
  NodeReplacement
} from '@/platform/workflowErrors/nodeReplacement/types'
import {
  collectAllNodes,
  getExecutionIdByNode
} from '@/utils/graphTraversalUtil'
import { getCnrIdFromNode } from '@/platform/workflowErrors/nodeReplacement/cnrIdUtil'
import { getCoreEquivalent } from './coreEquivalentAllowlist'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

function replacementFieldsFor(replacement: NodeReplacement | null) {
  return {
    isReplaceable: replacement !== null,
    replacement: replacement ?? undefined
  }
}

export function missingNodeReplacementFields(
  type: string,
  saved?: Parameters<typeof getCoreEquivalent>[0] | null
) {
  const candidate = saved ? getCoreEquivalent(saved) : null
  return {
    editorReplacementCandidate: candidate ?? undefined,
    ...replacementFieldsFor(
      useNodeReplacementStore().resolveMissingNodeReplacement(type, candidate)
    )
  }
}

function withCurrentReplacement(nodeType: MissingNodeType): MissingNodeType {
  if (typeof nodeType === 'string') return nodeType
  const replacement = useNodeReplacementStore().resolveMissingNodeReplacement(
    nodeType.type,
    nodeType.editorReplacementCandidate
  )
  return { ...nodeType, ...replacementFieldsFor(replacement) }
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

    if (originalType in LiteGraph.registered_node_types) continue

    const cnrId = getCnrIdFromNode(node)
    const executionId = getExecutionIdByNode(rootGraph, node)

    missingNodeTypes.push({
      type: originalType,
      nodeId: executionId ?? String(node.id),
      cnrId,
      ...missingNodeReplacementFields(originalType, node.last_serialization)
    })
  }

  return missingNodeTypes
}

/** Re-scan the graph for missing nodes and update the error store. */
export function rescanAndSurfaceMissingNodes(rootGraph: LGraph): void {
  const types = scanMissingNodes(rootGraph)
  const rootGraphId = toRootGraphId(rootGraph.id)
  if (useMissingNodesErrorStore().surfaceMissingNodes(rootGraphId, types)) {
    useExecutionErrorStore().showErrorOverlay(rootGraphId)
  }
}

/** Re-resolve replacements on surfaced and pending missing nodes, for replacements that loaded after the workflow. */
export function refreshMissingNodeReplacements(): void {
  const store = useMissingNodesErrorStore()
  for (const workflow of useWorkflowStore().openWorkflows) {
    if (workflow.graph) {
      const rootGraphId = toRootGraphId(workflow.graph.id)
      const surfaced = store.missingNodesErrorFor(rootGraphId)?.nodeTypes
      if (surfaced)
        store.setMissingNodeTypes(
          rootGraphId,
          surfaced.map(withCurrentReplacement)
        )
    }
    const pending = workflow.pendingWarnings?.missingNodeTypes
    if (!pending) continue
    updatePendingWarnings(workflow, {
      missingNodeTypes: pending.map(withCurrentReplacement)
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
