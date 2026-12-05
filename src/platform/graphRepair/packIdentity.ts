import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'

/** Whether the node's registered type is defined by the pack installed in `folder` under custom_nodes. */
export function isInstalledFrom(node: LGraphNode, folder: string): boolean {
  const source = node.constructor.nodeData
  return (
    source instanceof ComfyNodeDefImpl &&
    node.constructor === LiteGraph.registered_node_types[node.type] &&
    source.python_module.toLowerCase().split('@')[0] ===
      `custom_nodes.${folder}`
  )
}
