import { SUBGRAPH_INPUT_ID } from '@/lib/litegraph/src/constants'
import type { LGraphNode, SubgraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useApp } from '@/scripts/appInstance'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { PortRef } from '@/core/graph/preview/portRef'
import { sourceOf } from '@/core/graph/preview/portRef'
import { portValue } from '@/core/graph/preview/portValue'
import { previewImageUrls } from '@/core/graph/preview/previewRegistry'
import { getNodeByState } from '@/utils/graphTraversalUtil'
import { isSubgraph } from '@/utils/typeGuardUtil'

function viewedSubgraphHost(
  node: LGraphNode,
  renderedNodeId: NodeId
): SubgraphNode | undefined {
  const rendered = useApp().canvas.graph?.getNodeById(renderedNodeId)
  if (rendered?.isSubgraphNode() && rendered.subgraph === node.graph)
    return rendered

  const graph = useCanvasStore().currentGraph
  if (!isSubgraph(graph) || graph !== node.graph) return undefined
  const { currentHost } = useSubgraphNavigationStore()
  const host = currentHost && getNodeByState(graph.rootGraph, currentHost)
  return host?.isSubgraphNode() ? host : undefined
}

function widgetInputSourcePort(
  node: LGraphNode,
  slot: number,
  renderedNodeId: NodeId
): PortRef | undefined {
  const host = viewedSubgraphHost(node, renderedNodeId)
  return sourceOf({ instance: { node, hosts: host ? [host] : [] }, slot })
}

export function resolveWidgetInputSource(
  node: LGraphNode,
  slot: number,
  renderedNodeId: NodeId
): LGraphNode | undefined {
  return widgetInputSourcePort(node, slot, renderedNodeId)?.instance.node
}

export function widgetInputImageUrls(
  node: LGraphNode,
  slot: number,
  renderedNodeId: NodeId
): readonly string[] | undefined {
  const source = widgetInputSourcePort(node, slot, renderedNodeId)
  return source && previewImageUrls(portValue(source))
}

export function isWidgetInputConnected(
  node: LGraphNode,
  slot: number,
  renderedNodeId: NodeId
): boolean {
  const link = node.getInputLink(slot)
  if (!link) return false
  if (link.origin_id !== SUBGRAPH_INPUT_ID) return true
  const host = viewedSubgraphHost(node, renderedNodeId)
  return host ? host.isInputConnected(link.origin_slot) : true
}
