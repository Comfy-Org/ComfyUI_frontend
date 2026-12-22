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

/** For each edited node: itself when `graph` holds it, the subgraph node in `graph` that contains it, or null when it is outside `graph`. */
export function editedNodesInGraph(
  graph: LGraph,
  locatorIds: readonly NodeLocatorId[],
): (NodeId | null)[] {
  const viewedSubgraph = graph.isRootGraph ? null : graph.id
  const hosts = new Map<string, NodeId | null>()

  function hostOf(subgraphUuid: string): NodeId | null {
    const known = hosts.get(subgraphUuid)
    if (known !== undefined) return known
    const hostPath = findSubgraphNodePathById(graph, subgraphUuid)
    const host = hostPath && parseNodeId(hostPath[0])
    hosts.set(subgraphUuid, host)
    return host
  }

  return locatorIds.map((locatorId) => {
    const locator = parseNodeLocatorId(locatorId)
    if (!locator) return null
    const { subgraphUuid, localNodeId } = locator
    if (subgraphUuid === viewedSubgraph) return localNodeId
    return subgraphUuid === null ? null : hostOf(subgraphUuid)
  })
}
