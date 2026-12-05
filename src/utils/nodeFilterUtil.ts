import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { nodeDefinition } from '@/lib/litegraph/src/nodeConstruction'

export const isOutputNode = (node: LGraphNode) =>
  nodeDefinition(node)?.output_node

export const filterOutputNodes = (nodes: LGraphNode[]): LGraphNode[] =>
  nodes.filter(isOutputNode)
