import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { isWidgetValue } from '@comfyorg/graph-model/widgets'
import { isPlainObject } from 'es-toolkit'

import { useWidgetValueStore } from '@/stores/widgetValueStore'

function unpackedInputValues(
  node: LGraphNode,
): Record<string, unknown> | undefined {
  const values = node.properties.unpackedInputValues
  return isPlainObject(values) ? values : undefined
}

export function getUnpackedInputValue(node: LGraphNode, name: string) {
  const values = unpackedInputValues(node)
  if (!values || !Object.hasOwn(values, name)) return
  if (node.widgets?.some((widget) => widget.name === name)) return
  const value = values[name]
  return isWidgetValue(value) ? value : undefined
}

export function adoptPromotedWidgetValue(
  hostInput: INodeInputSlot,
  targetNode: LGraphNode,
  targetSlot: number,
): void {
  const { widgetId } = hostInput
  if (!widgetId) return

  const hostWidget = useWidgetValueStore().getWidget(widgetId)
  if (!hostWidget) return
  const { value } = hostWidget
  if (value === undefined || !isWidgetValue(value)) return

  if (targetSlot < 0 || targetSlot >= targetNode.inputs.length) return
  const targetInput = targetNode.inputs[targetSlot]

  const widget =
    targetNode.getWidgetFromSlot(targetInput) ??
    targetNode.widgets?.find((widget) => widget.name === targetInput.name)
  if (widget) {
    widget.value = value
    return
  }

  if (hostWidget.options.serialize === false) return
  targetNode.properties.unpackedInputValues = {
    ...unpackedInputValues(targetNode),
    [targetInput.name]: value,
  }
}
