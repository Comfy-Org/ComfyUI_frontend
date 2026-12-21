import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { LLink } from '@/lib/litegraph/src/litegraph'
import { useApp } from '@/scripts/appInstance'
import { useLinkStore } from '@/stores/linkStore'

type SourceNode = Pick<LGraphNode, 'id' | 'graph' | 'widgets'>

interface TargetEndpoint {
  targetNodeId: NodeId
  targetSlot: number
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

  for (const endpoint of endpoints) {
    const targetNode = graph.getNodeById(endpoint.targetNodeId)
    const input = targetNode?.inputs[endpoint.targetSlot]
    if (!targetNode || !input) {
      console.warn('Unable to resolve node or input for link', endpoint)
      continue
    }

    if (!input.widget) continue

    const widgetName = input.widget.name
    if (!widgetName) {
      console.warn('Invalid widget or widget name', input.widget)
      continue
    }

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
