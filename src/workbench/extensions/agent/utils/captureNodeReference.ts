import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'

import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SelectedNode } from '@/workbench/extensions/agent/composables/agent/useCanvasSelection'

export function captureNodeReference({
  node,
  locatorId,
  viewedGraph,
  hostPath,
}: {
  node: LGraphNode
  locatorId: NodeLocatorId
  viewedGraph: LGraph | null
  hostPath: readonly NodeId[] | undefined
}): SelectedNode | undefined {
  const reference = {
    id: String(node.id),
    locatorId,
    title: node.title || node.type,
  }
  if (node.graph?.isRootGraph !== false) return reference
  if (!hostPath?.length || node.graph.id !== viewedGraph?.id) return undefined
  const hosts = hostPath.map(String)
  return {
    ...reference,
    hostPath: hosts,
    address: [...hosts, reference.id].join('/'),
  }
}
