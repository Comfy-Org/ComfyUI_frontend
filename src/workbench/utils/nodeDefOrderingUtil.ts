import type { InputSpec } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { TWidgetValue } from '@/lib/litegraph/src/litegraph'

export function getOrderedInputSpecs(
  nodeDefImpl: Pick<ComfyNodeDefImpl, 'input_order'>,
  inputs: Partial<Record<string, InputSpec>>,
): InputSpec[] {
  const orderedInputSpecs: InputSpec[] = []

  if (!nodeDefImpl.input_order) {
    return Object.values(inputs).filter((input) => input !== undefined)
  }

  const requiredOrder = Object.hasOwn(nodeDefImpl.input_order, 'required')
    ? nodeDefImpl.input_order.required
    : []
  for (const name of requiredOrder) {
    const inputSpec = inputs[name]
    if (inputSpec && !inputSpec.isOptional) {
      orderedInputSpecs.push(inputSpec)
    }
  }

  const optionalOrder = Object.hasOwn(nodeDefImpl.input_order, 'optional')
    ? nodeDefImpl.input_order.optional
    : []
  for (const name of optionalOrder) {
    const inputSpec = inputs[name]
    if (inputSpec?.isOptional) {
      orderedInputSpecs.push(inputSpec)
    }
  }

  const processedNames = new Set(orderedInputSpecs.map((spec) => spec.name))
  for (const inputSpec of Object.values(inputs)) {
    if (inputSpec && !processedNames.has(inputSpec.name)) {
      orderedInputSpecs.push(inputSpec)
    }
  }

  return orderedInputSpecs
}

export function sortWidgetValuesByInputOrder(
  widgetValues: TWidgetValue[],
  currentWidgetOrder: string[],
  inputOrder: string[],
): TWidgetValue[] {
  if (inputOrder.length === 0) {
    return widgetValues
  }

  const widgetIndexByName = new Map<string, number>()
  currentWidgetOrder.forEach((name, index) => {
    if (index < widgetValues.length) {
      widgetIndexByName.set(name, index)
    }
  })

  const reordered: TWidgetValue[] = []
  const usedNames = new Set<string>()

  for (const name of inputOrder) {
    const index = widgetIndexByName.get(name)
    if (index === undefined) continue
    reordered.push(widgetValues[index])
    usedNames.add(name)
  }

  for (const [name, index] of widgetIndexByName) {
    if (!usedNames.has(name)) {
      reordered.push(widgetValues[index])
    }
  }

  if (widgetValues.length > currentWidgetOrder.length) {
    for (let i = currentWidgetOrder.length; i < widgetValues.length; i++) {
      reordered.push(widgetValues[i])
    }
  }

  return reordered
}
