import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget, IWidgetOptions } from '@comfyorg/graph-model/widgets'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import { vi } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { WidgetRenderState } from '@/stores/widgetValueStore'

const TEST_WIDGET_GRAPH_ID = '00000000-0000-4000-8000-0000000000aa'

export function registerTestWidget(
  init: {
    name: string
    nodeId?: NodeId
    type?: string
    value: WidgetValue
    label?: string
    disabled?: boolean
    options?: IWidgetOptions
  },
  renderState?: WidgetRenderState,
): WidgetId {
  const id = widgetId(
    TEST_WIDGET_GRAPH_ID,
    init.nodeId ?? toNodeId(1),
    init.name,
  )
  useWidgetValueStore().registerWidget(
    id,
    {
      type: init.type ?? 'string',
      value: init.value,
      label: init.label,
      disabled: init.disabled,
      options: init.options ?? {},
    },
    renderState,
  )
  return id
}

/** A widget on a node in the given app's root graph, recording the changes reported to its node. */
export function registerLiveWidget(
  app: { rootGraph: LGraph },
  add: (node: LGraphNode) => IBaseWidget = (node) =>
    node.addWidget('text', 'prompt', 'a', () => {}),
) {
  const graph = new LGraph()
  app.rootGraph = graph
  const node = new LGraphNode('Target')
  const widget = add(node)
  const onWidgetChanged = vi.fn()
  node.onWidgetChanged = onWidgetChanged
  graph.add(node)
  return {
    graph,
    node,
    widget,
    id: widgetId(graph.id, node.id, widget.name),
    onWidgetChanged,
    reported: () => onWidgetChanged.mock.calls.map((call) => call.slice(0, 3)),
  }
}
