import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { parseNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { parseNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'

import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { findSubgraphNodePathById } from '@/utils/graphTraversalUtil'

/** The node itself, or null once it is gone from the workflow. */
export function editedNode(
  graph: LGraph,
  locatorId: NodeLocatorId,
): LGraphNode | null {
  const locator = parseNodeLocatorId(locatorId)
  if (!locator) return null
  const { subgraphUuid, localNodeId } = locator
  const { rootGraph } = graph
  const owner =
    subgraphUuid === null ? rootGraph : rootGraph.subgraphs.get(subgraphUuid)
  return owner?.getNodeById(localNodeId) ?? null
}

/** The edited node when `graph` holds it, else the subgraph node in `graph` that contains it. */
export function editedNodeInGraph(
  graph: LGraph,
  locatorId: NodeLocatorId,
): NodeId | null {
  const locator = parseNodeLocatorId(locatorId)
  if (!locator) return null

  const { subgraphUuid, localNodeId } = locator
  const viewedSubgraph = graph.isRootGraph ? null : graph.id
  if (subgraphUuid === viewedSubgraph) return localNodeId
  if (subgraphUuid === null) return null

  const hostPath = findSubgraphNodePathById(graph, subgraphUuid)
  return hostPath && parseNodeId(hostPath[0])
}
