import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { LLink } from '@/lib/litegraph/src/litegraph'
import { outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { useApp } from '@/scripts/appInstance'
import { useLinkStore } from '@/stores/linkStore'

type SourceNode = Pick<LGraphNode, 'id' | 'graph' | 'widgets'>
type SourceGraph = NonNullable<SourceNode['graph']>

interface TargetEndpoint {
  targetNodeId: NodeId
  targetSlot: number
}

function isRerouteNode(node: LGraphNode): boolean {
  return node.type === 'Reroute' || node.isVirtualNode === true
}

/** Follow Reroute nodes to the widget-backed inputs they feed. */
function resolveWidgetEndpoints(
  graph: SourceGraph,
  endpoint: TargetEndpoint,
  visited: Set<NodeId>,
): TargetEndpoint[] {
  const node = graph.getNodeById(endpoint.targetNodeId)
  if (!node || visited.has(node.id)) return []
  visited.add(node.id)

  if (isRerouteNode(node)) {
    return outputLinks(graph, node.id, 0).flatMap((link) =>
      resolveWidgetEndpoints(
        graph,
        { targetNodeId: link.target_id, targetSlot: link.target_slot },
        visited,
      ),
    )
  }

  const widgetName = node.inputs[endpoint.targetSlot]?.widget?.name
  return widgetName ? [endpoint] : []
}

export function applyFirstWidgetValueToGraph(
  node: SourceNode,
  extraLinks: LLink[] = [],
  transformValue?: (value: WidgetValue) => WidgetValue,
) {
  const { graph } = node
  if (!graph) return

  const linked = [
    ...useLinkStore().getOutputSlotLinks(graphScopeOf(graph), node.id, 0),
  ]
  if (!linked.length) return

  const sourceWidget = node.widgets?.[0]
  if (!sourceWidget) return

  let value = sourceWidget.value
  if (transformValue) {
    value = transformValue(value)
  }

  const graphMouse: Point = useApp().canvas.graph_mouse

  const endpoints: TargetEndpoint[] = [
    ...linked.map(({ targetNodeId, targetSlot }) => ({
      targetNodeId,
      targetSlot,
    })),
    ...extraLinks.map((link) => ({
      targetNodeId: link.target_id,
      targetSlot: link.target_slot,
    })),
  ]

  const visited = new Set<NodeId>()
  for (const endpoint of endpoints) {
    for (const resolved of resolveWidgetEndpoints(graph, endpoint, visited)) {
      const targetNode = graph.getNodeById(resolved.targetNodeId)
      const widgetName =
        targetNode?.inputs[resolved.targetSlot]?.widget?.name
      if (!targetNode || !widgetName) continue

      const targetWidget = targetNode.widgets?.find(
        (widget) => widget.name === widgetName,
      )
      if (!targetWidget) {
        console.warn(
          `Unable to find widget "${widgetName}" on node [${targetNode.id}]`,
        )
        continue
      }

      targetWidget.value = value
      targetWidget.callback?.(
        targetWidget.value,
        useApp().canvas,
        targetNode,
        graphMouse,
        {} as CanvasPointerEvent,
      )
    }
  }
}
