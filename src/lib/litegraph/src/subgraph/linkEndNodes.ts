import type {
  LGraph,
  LGraphNode,
  SubgraphInputNode,
  SubgraphOutputNode,
} from '@comfyorg/graph-model/entityRegistry'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'

import { isSubgraph } from './subgraphTypeGuards'

/** What links leave from: a node's outputs, or a subgraph's inputs as its subgraph reads them. */
export type SourceNode = LGraphNode | SubgraphInputNode

/** Whether a link source is a subgraph's input node rather than a node. */
export function isSubgraphInputNode(
  node: Pick<SourceNode, 'id'>,
): node is SubgraphInputNode {
  return node.id === SUBGRAPH_INPUT_ID
}

/** The node or subgraph input node that links with origin `id` leave from. */
export function sourceNodeById(
  graph: LGraph,
  id: NodeId,
): SourceNode | undefined {
  return id === SUBGRAPH_INPUT_ID && isSubgraph(graph)
    ? graph.inputNode
    : (graph.getNodeById(id) ?? undefined)
}

/** The slots links leave a source from, by index. */
export function sourceSlots(node: SourceNode) {
  return isSubgraphInputNode(node) ? node.slots : node.outputs
}

/** What links arrive at: a node's inputs, or a subgraph's outputs as its subgraph feeds them. */
export type TargetNode = LGraphNode | SubgraphOutputNode

/** Whether a link target is a subgraph's output node rather than a node. */
export function isSubgraphOutputNode(
  node: Pick<TargetNode, 'id'>,
): node is SubgraphOutputNode {
  return node.id === SUBGRAPH_OUTPUT_ID
}

/** The node or subgraph output node that links with target `id` arrive at. */
export function targetNodeById(
  graph: LGraph,
  id: NodeId,
): TargetNode | undefined {
  return id === SUBGRAPH_OUTPUT_ID && isSubgraph(graph)
    ? graph.outputNode
    : (graph.getNodeById(id) ?? undefined)
}

/** The slots links arrive at a target through, by index. */
export function targetSlots(node: TargetNode) {
  return isSubgraphOutputNode(node) ? node.slots : node.inputs
}
