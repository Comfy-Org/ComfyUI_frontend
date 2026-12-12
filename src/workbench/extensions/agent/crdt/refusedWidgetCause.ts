import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useNodeDefStore } from '@/stores/nodeDefStore'

type RefusedWidgetCause =
  | 'suffixed_name'
  | 'undeclared_widget'
  | 'declared_input'
  | 'no_live_widget'
  | 'no_live_node'
  | 'no_node_def'

const SUFFIXED_NAME = /#\d+$/

export function refusedWidgetCause(
  node: LGraphNode | undefined,
  widgetName: string
): RefusedWidgetCause {
  if (SUFFIXED_NAME.test(widgetName)) return 'suffixed_name'
  if (!node) return 'no_live_node'
  if (!node.widgets?.some((widget) => widget.name === widgetName))
    return 'no_live_widget'
  const nodeDefStore = useNodeDefStore()
  if (!nodeDefStore.fromLGraphNode(node)) return 'no_node_def'
  return nodeDefStore.getInputSpecForWidget(node, widgetName)
    ? 'declared_input'
    : 'undeclared_widget'
}
