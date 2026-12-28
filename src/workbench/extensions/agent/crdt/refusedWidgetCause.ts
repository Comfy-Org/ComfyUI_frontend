import type { LGraphNode } from '@comfyorg/litegraph/LGraphNode'

import { useNodeDefStore } from '@/stores/nodeDefStore'

export type RefusedWidgetCause =
  | 'suffixed_name'
  | 'control_widget'
  | 'subgraph_widget'
  | 'undeclared_widget'
  | 'declared_input'
  | 'no_live_widget'
  | 'no_live_node'
  | 'no_node_def'

const SUFFIXED_NAME = /#\d+$/
const CONTROL_WIDGET = /^control_(after_generate|filter_list)$/

export function refusedWidgetCause(
  node: LGraphNode | undefined,
  widgetName: string,
): RefusedWidgetCause {
  if (SUFFIXED_NAME.test(widgetName)) return 'suffixed_name'
  if (CONTROL_WIDGET.test(widgetName)) return 'control_widget'
  if (!node) return 'no_live_node'
  if (!node.widgets?.some((widget) => widget.name === widgetName))
    return 'no_live_widget'
  const nodeDefStore = useNodeDefStore()
  if (!nodeDefStore.fromLGraphNode(node)) return 'no_node_def'
  return nodeDefStore.getInputSpecForWidget(node, widgetName)
    ? 'declared_input'
    : 'undeclared_widget'
}
