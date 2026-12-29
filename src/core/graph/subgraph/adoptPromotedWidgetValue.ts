import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { isWidgetValue } from '@comfyorg/graph-model/widgets'
import { isPlainObject } from 'es-toolkit'

import { litegraph } from '@/lib/litegraph/src/litegraphInstance'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

function unpackedInputValues(
  node: LGraphNode,
): Record<string, unknown> | undefined {
  const values = node.properties.unpackedInputValues
  return isPlainObject(values) ? values : undefined
}

function unpackedInputTypes(node: LGraphNode): Record<string, unknown> {
  const types = node.properties.unpackedInputTypes
  return isPlainObject(types) ? types : {}
}

export function getUnpackedInputValue(
  node: LGraphNode,
  { name, type }: Pick<INodeInputSlot, 'name' | 'type'>,
) {
  const values = unpackedInputValues(node)
  if (!values || !Object.hasOwn(values, name)) return
  if (node.widgets?.some((widget) => widget.name === name)) return
  const originalType = unpackedInputTypes(node)[name]
  if (
    typeof originalType === 'string' &&
    !litegraph().isValidConnection(originalType, type)
  )
    return
  const value = values[name]
  return isWidgetValue(value) ? value : undefined
}

export function getHostWidget(host: LGraphNode, input: INodeInputSlot) {
  const registered = input.widgetId
    ? useWidgetValueStore().getWidget(input.widgetId)
    : undefined
  return registered ?? host.getWidgetFromSlot(input)
}

export function adoptPromotedWidgetValue(
  host: LGraphNode,
  hostInput: INodeInputSlot,
  targetNode: LGraphNode,
  targetSlot: number,
): void {
  const hostWidget = getHostWidget(host, hostInput)
  const value = hostWidget
    ? hostWidget.value
    : getUnpackedInputValue(host, hostInput)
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

  if (hostWidget?.options.serialize === false) return
  const retainedType = hostWidget
    ? undefined
    : unpackedInputTypes(host)[hostInput.name]
  targetNode.properties.unpackedInputTypes = {
    ...unpackedInputTypes(targetNode),
    [targetInput.name]:
      typeof retainedType === 'string' ? retainedType : String(hostInput.type),
  }
  targetNode.properties.unpackedInputValues = {
    ...unpackedInputValues(targetNode),
    [targetInput.name]: value,
  }
}
