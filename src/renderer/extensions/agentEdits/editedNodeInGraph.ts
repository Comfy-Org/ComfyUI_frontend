import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { parseNodeId } from '@comfyorg/graph-model/nodeId'
import { parseNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import type { AgentEdit } from '@/stores/agentEditHighlightStore'
import { findSubgraphNodePathById } from '@/utils/graphTraversalUtil'

/** The edited node when `graph` holds it, else the subgraph node in `graph` that contains it. */
export function editedNodeInGraph(
  graph: LGraph,
  { rootGraphId, node }: Pick<AgentEdit, 'rootGraphId' | 'node'>,
): NodeId | null {
  if (graph.rootGraph.id !== rootGraphId) return null
  const locator = parseNodeLocatorId(node)
  if (!locator) return null

  const { subgraphUuid, localNodeId } = locator
  const viewedSubgraph = graph.isRootGraph ? null : graph.id
  if (subgraphUuid === viewedSubgraph) return localNodeId
  if (subgraphUuid === null) return null

  const hostPath = findSubgraphNodePathById(graph, subgraphUuid)
  return hostPath && parseNodeId(hostPath[0])
}
