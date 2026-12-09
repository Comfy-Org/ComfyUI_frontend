import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { updatePendingWarnings } from '@/platform/workflow/core/utils/pendingWarnings'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import type { SavedWidgets } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import type {
  MissingNodeType,
  NodeReplacement
} from '@/platform/workflowErrors/nodeReplacement/types'
import {
  collectAllNodes,
  getExecutionIdByNode,
  getNodeByExecutionId
} from '@/utils/graphTraversalUtil'
import {
  getCnrIdFromNode,
  getRegistryCnrId
} from '@/platform/workflowErrors/nodeReplacement/cnrIdUtil'
import { getCoreEquivalent } from './coreEquivalentAllowlist'

function replacementFieldsFor(replacement: NodeReplacement | null) {
  return {
    isReplaceable: replacement !== null,
    replacement: replacement ?? undefined
  }
}

function savedWidgetsOf(
  saved: { widgets_values?: unknown } | null | undefined
): SavedWidgets {
  const values = saved?.widgets_values
  return { widgetsValues: Array.isArray(values) ? values : undefined }
}

export function missingNodeReplacementFields(
  type: string,
  saved?: Parameters<typeof getCoreEquivalent>[0] | null
) {
  const candidate = saved ? getCoreEquivalent(saved) : null
  return {
    editorReplacementCandidate: candidate ?? undefined,
    ...replacementFieldsFor(
      useNodeReplacementStore().resolveMissingNodeReplacement(
        type,
        getRegistryCnrId(saved?.properties),
        savedWidgetsOf(saved),
        candidate
      )
    )
  }
}

function withCurrentReplacement(
  nodeType: MissingNodeType,
  rootGraph: LGraph | undefined
): MissingNodeType {
  if (typeof nodeType === 'string') return nodeType
  const store = useNodeReplacementStore()
  if (nodeType.replacement && store.isEnabled) return nodeType
  const placeholder =
    rootGraph && nodeType.nodeId != null
      ? getNodeByExecutionId(rootGraph, String(nodeType.nodeId))
      : null
  const replacement = store.resolveMissingNodeReplacement(
    nodeType.type,
    placeholder ? getRegistryCnrId(placeholder.properties) : nodeType.cnrId,
    savedWidgetsOf(placeholder?.last_serialization),
    nodeType.editorReplacementCandidate
  )
  return {
    ...nodeType,
    cnrId: store.getMissingNodePack(nodeType.type, nodeType.cnrId),
    ...replacementFieldsFor(replacement)
  }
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

    const cnrId = useNodeReplacementStore().getMissingNodePack(
      originalType,
      getCnrIdFromNode(node)
    )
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
  if (useMissingNodesErrorStore().surfaceMissingNodes(types)) {
    useExecutionErrorStore().showErrorOverlay()
  }
}

/** Re-resolve replacements on surfaced and pending missing nodes, for replacements that loaded after the workflow. */
export function refreshMissingNodeReplacements(
  rootGraph: LGraph | undefined
): void {
  const store = useMissingNodesErrorStore()
  const surfaced = store.missingNodesError?.nodeTypes
  if (surfaced)
    store.setMissingNodeTypes(
      surfaced.map((nodeType) => withCurrentReplacement(nodeType, rootGraph))
    )

  for (const workflow of useWorkflowStore().openWorkflows) {
    const pending = workflow.pendingWarnings?.missingNodeTypes
    if (!pending) continue
    updatePendingWarnings(workflow, {
      missingNodeTypes: pending.map((nodeType) =>
        withCurrentReplacement(nodeType, undefined)
      )
    })
  }
}

export async function reloadMissingNodeReplacements(
  rootGraph: LGraph | undefined
): Promise<void> {
  refreshMissingNodeReplacements(rootGraph)
  const store = useNodeReplacementStore()
  if (!store.isEnabled || store.isLoaded) return
  await store.load()
  refreshMissingNodeReplacements(rootGraph)
}
