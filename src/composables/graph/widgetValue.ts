import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { WidgetState } from '@comfyorg/graph-model/widgetState'
import { omit } from 'es-toolkit'

import { resolvePromotedWidgetSource } from '@/core/graph/subgraph/resolvePromotedWidgetSource'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { reportWidgetWrite } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useLinkStore } from '@/stores/linkStore'
import {
  stripGraphPrefix,
  useWidgetValueStore,
} from '@/stores/widgetValueStore'
import { getExecutionIdByNode } from '@/utils/graphTraversalUtil'
import {
  INPUT_EXCLUDED_PROPS,
  filterWidgetProps,
} from '@/utils/widgetPropFilter'
import type { WidgetValue } from '@/utils/widgetUtil'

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

function isWidgetLinked(node: LGraphNode, widget: IBaseWidget) {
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

/** Writes a widget value and clears the execution errors it resolves. */
export function useSetWidgetValue() {
  const canvasStore = useCanvasStore()
  const executionErrorStore = useExecutionErrorStore()
  const widgetValueStore = useWidgetValueStore()

  function clearWidgetErrors(
    widgetNode: LGraphNode,
    widget: IBaseWidget,
    value: WidgetValue,
  ) {
    const rootGraph = widgetNode.graph?.rootGraph
    if (!rootGraph) return

    const executionId = getExecutionIdByNode(rootGraph, widgetNode)
    if (!executionId) return

    const source = resolvePromotedWidgetSource(rootGraph, widgetNode, widget)
    if (source?.sourceExecutionId) {
      executionErrorStore.clearWidgetRelatedErrors({
        rootGraph,
        executionId: source.sourceExecutionId,
        errorInputName: source.sourceWidgetName,
        widgetName: source.sourceWidgetName,
        newValue: value,
        bounds: {
          min: source.sourceWidget.options.min,
          max: source.sourceWidget.options.max,
        },
      })
    }

    executionErrorStore.clearWidgetRelatedErrors({
      rootGraph,
      executionId,
      errorInputName: widget.name,
      widgetName: widget.name,
      newValue: value,
      bounds: { min: widget.options.min, max: widget.options.max },
    })
  }

  return function setWidgetValue(
    widgetNode: LGraphNode,
    widget: IBaseWidget,
    value: WidgetValue,
  ) {
    const oldValue = widget.value
    if (widget.widgetId) widgetValueStore.setValue(widget.widgetId, value)
    widget.value = value
    reportWidgetWrite(widgetNode, widget, value, oldValue)
    clearWidgetErrors(widgetNode, widget, value)
    canvasStore.canvas?.setDirty(true, true)
  }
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
