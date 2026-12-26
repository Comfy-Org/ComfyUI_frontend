import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { WidgetState } from '@comfyorg/graph-model/widgetState'
import { omit } from 'es-toolkit'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useLinkStore } from '@/stores/linkStore'
import {
  stripGraphPrefix,
  useWidgetValueStore,
} from '@/stores/widgetValueStore'
import {
  INPUT_EXCLUDED_PROPS,
  filterWidgetProps,
} from '@/utils/widgetPropFilter'

/** The store state behind a widget shown in the properties panel. */
export function getWidgetState(
  node: LGraphNode,
  widget: IBaseWidget,
): WidgetState | undefined {
  const widgetValueStore = useWidgetValueStore()
  if (widget.widgetId) return widgetValueStore.getWidget(widget.widgetId)
  const graphId = node.graph?.rootGraph.id
  const bareNodeId = stripGraphPrefix(node.id)
  return graphId && bareNodeId
    ? widgetValueStore.getWidget(widgetId(graphId, bareNodeId, widget.name))
    : undefined
}

/** Whether the node still holds the widget, so a write to it reaches the graph. */
export function isWidgetAttached(node: LGraphNode, widget: IBaseWidget) {
  return node.widgets?.includes(widget) ?? false
}

/** Whether a link feeds the input slot backing the widget. */
export function isWidgetLinked(node: LGraphNode, widget: IBaseWidget) {
  const graph = node.graph
  const slot = node.inputs.findIndex(
    (input) => input.widget?.name === widget.name,
  )
  if (!graph || slot < 0) return false
  return useLinkStore().isInputSlotConnected(graphScopeOf(graph), node.id, slot)
}

/** Whether a widget shown in the properties panel can only be read. */
export function isWidgetReadOnly(
  node: LGraphNode,
  widget: IBaseWidget,
): boolean {
  const state = getWidgetState(node, widget)
  const options = state?.options ?? widget.options
  const isLinked = isWidgetLinked(node, widget)
  const isMarkedReadOnly = Boolean(
    options.read_only ||
    options.disabled ||
    state?.disabled ||
    widget.disabled ||
    widget.computedDisabled,
  )
  return isLinked || isMarkedReadOnly
}

export function getWidgetTextareaAttributes(
  node: LGraphNode,
  widget: IBaseWidget,
) {
  return omit(
    filterWidgetProps(
      getWidgetState(node, widget)?.options ?? widget.options,
      INPUT_EXCLUDED_PROPS,
    ),
    ['disabled'],
  )
}
