import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { isWidgetValue } from '@comfyorg/graph-model/widgets'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import { isPlainObject } from 'es-toolkit'

import { litegraph } from '@/lib/litegraph/src/litegraphInstance'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

type PromptOnlyInput = { value: WidgetValue; type: string }

const promptOnlyInputs = new WeakMap<LGraphNode, Map<string, PromptOnlyInput>>()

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

function retainedInput(
  node: LGraphNode,
  { name, type }: Pick<INodeInputSlot, 'name' | 'type'>,
) {
  const transient = promptOnlyInputs.get(node)?.get(name)
  const values = transient ? undefined : unpackedInputValues(node)
  if (!transient && (!values || !Object.hasOwn(values, name))) return
  if (node.widgets?.some((widget) => widget.name === name)) return
  const originalType = transient?.type ?? unpackedInputTypes(node)[name]
  if (
    typeof originalType === 'string' &&
    !litegraph().isValidConnection(originalType, type)
  )
    return
  const value = transient ? transient.value : values?.[name]
  if (!isWidgetValue(value)) return
  return {
    value,
    type: typeof originalType === 'string' ? originalType : String(type),
    serialize: !transient,
  }
}

export function getUnpackedInputValue(
  node: LGraphNode,
  input: Pick<INodeInputSlot, 'name' | 'type'>,
) {
  return retainedInput(node, input)?.value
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
  const retained = hostWidget ? undefined : retainedInput(host, hostInput)
  const source = hostWidget ?? retained
  const value = source?.value
  if (value === undefined || !isWidgetValue(value)) return

  if (targetSlot < 0 || targetSlot >= targetNode.inputs.length) return
  const targetInput = targetNode.inputs[targetSlot]
  const promptOnly = source?.serialize === false

  const widget =
    targetNode.getWidgetFromSlot(targetInput) ??
    targetNode.widgets?.find((widget) => widget.name === targetInput.name)
  if (widget) {
    if (promptOnly) widget.serialize = false
    widget.value = value
    return
  }

  if (hostWidget?.options.serialize === false) return
  const type = retained?.type ?? String(hostInput.type)
  if (promptOnly) {
    const inputs =
      promptOnlyInputs.get(targetNode) ?? new Map<string, PromptOnlyInput>()
    inputs.set(targetInput.name, { value, type })
    promptOnlyInputs.set(targetNode, inputs)
    return
  }
  promptOnlyInputs.get(targetNode)?.delete(targetInput.name)
  targetNode.properties.unpackedInputTypes = {
    ...unpackedInputTypes(targetNode),
    [targetInput.name]: type,
  }
  targetNode.properties.unpackedInputValues = {
    ...unpackedInputValues(targetNode),
    [targetInput.name]: value,
  }
}
