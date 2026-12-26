import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'

/** Whether the node's registered type is defined by a pack installed in one of `folders` under custom_nodes. */
export function isInstalledFrom(
  node: LGraphNode,
  folders: readonly string[],
): boolean {
  const source = node.constructor.nodeData
  if (
    !(source instanceof ComfyNodeDefImpl) ||
    node.constructor !== LiteGraph.registered_node_types[node.type]
  )
    return false
  const [module] = source.python_module.toLowerCase().split('@')
  return folders.some((folder) => module === `custom_nodes.${folder}`)
}
