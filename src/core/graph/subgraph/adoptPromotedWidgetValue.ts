import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { isWidgetValue } from '@comfyorg/graph-model/widgets'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import { cloneDeep, isEqual, isPlainObject } from 'es-toolkit'

import { litegraph } from '@/lib/litegraph/src/litegraphInstance'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

type PromptOnlyInput = {
  value: WidgetValue
  type: string
  widget?: { name: string; initialValue: WidgetValue }
}

const promptOnlyInputs = new WeakMap<LGraphNode, Map<string, PromptOnlyInput>>()

export function copyPromptOnlyInputs(source: LGraphNode, target: LGraphNode) {
  const inputs = promptOnlyInputs.get(source)
  if (inputs) promptOnlyInputs.set(target, new Map(inputs))
}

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
  const baseline = transient?.widget
  const widget = node.widgets?.find((w) => w.name === (baseline?.name ?? name))
  if (baseline) {
    if (!widget || !isEqual(widget.value, baseline.initialValue)) {
      promptOnlyInputs.get(node)?.delete(name)
      return
    }
    if (widget.options.serialize === false) return
  } else if (widget) return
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

export function getHostInput(host: LGraphNode, input: INodeInputSlot) {
  const registered = input.widgetId
    ? useWidgetValueStore().getWidget(input.widgetId)
    : undefined
  const widget = registered ?? host.getWidgetFromSlot(input)
  const retained =
    !widget || promptOnlyInputs.get(host)?.has(input.name)
      ? retainedInput(host, input)
      : undefined
  const source = retained ?? widget
  if (!source) return
  return {
    value: source.value,
    type: retained?.type ?? String(input.type),
    promptOnly: source.serialize === false,
    exportPrompt: widget?.options.serialize !== false,
  }
}

export function adoptPromotedWidgetValue(
  host: LGraphNode,
  hostInput: INodeInputSlot,
  targetNode: LGraphNode,
  targetSlot: number,
): void {
  const source = getHostInput(host, hostInput)
  if (!source) return
  const { value, type, promptOnly, exportPrompt } = source
  if (value === undefined || !isWidgetValue(value)) return

  if (targetSlot < 0 || targetSlot >= targetNode.inputs.length) return
  const targetInput = targetNode.inputs[targetSlot]

  const widget =
    targetNode.getWidgetFromSlot(targetInput) ??
    targetNode.widgets?.find((widget) => widget.name === targetInput.name)
  if (widget && !promptOnly) {
    promptOnlyInputs.get(targetNode)?.delete(targetInput.name)
    widget.value = value
    return
  }

  if (!exportPrompt) return
  if (promptOnly) {
    const inputs =
      promptOnlyInputs.get(targetNode) ?? new Map<string, PromptOnlyInput>()
    inputs.set(targetInput.name, {
      value,
      type,
      widget: widget && {
        name: widget.name,
        initialValue: cloneDeep(widget.value),
      },
    })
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
