import { isString } from 'es-toolkit/predicate'

import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { slotFloatingLinks } from '@/lib/litegraph/src/LLink'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { WidgetVisibilityComponent } from '@/types/widgetVisibility'

import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'

/**
 * Node property that saves which promoted inputs the user hid on a subgraph
 * node instance (Hide input). Stored as an array of input names.
 */
export const HIDDEN_INPUTS_PROPERTY = 'hiddenInputs'

function hostWidgetVisibility(
  input: INodeInputSlot | undefined
): WidgetVisibilityComponent | undefined {
  if (!input?.widgetId) return undefined
  return useWidgetValueStore().getWidgetVisibility(input.widgetId)
}

function findInput(node: LGraphNode, name: string): INodeInputSlot | undefined {
  return node.inputs.find((candidate) => candidate.name === name)
}

function hasCable(node: LGraphNode, slot: number): boolean {
  if (node.inputs[slot]?.link != null) return true
  return (
    !!node.graph &&
    slotFloatingLinks(node.graph, 'input', node.id, slot).length > 0
  )
}

interface SetInputHiddenOptions {
  node: LGraphNode
  input: INodeInputSlot | undefined
  hidden: boolean
}

function setInputHidden({
  node,
  input,
  hidden
}: SetInputHiddenOptions): boolean {
  const visibility = hostWidgetVisibility(input)
  if (!visibility || visibility.suppression.byUser === hidden) return false
  visibility.suppression.byUser = hidden
  node.setDirtyCanvas(true, true)
  return true
}

function inputName(input: INodeInputSlot): string {
  return input.name
}

export function isInputHidden(node: LGraphNode, name: string): boolean {
  return (
    hostWidgetVisibility(findInput(node, name))?.suppression.byUser ?? false
  )
}

/** @returns `true` when the input is now hidden by this call. */
export function hideInput(node: LGraphNode, name: string): boolean {
  const index = node.inputs.findIndex((candidate) => candidate.name === name)
  if (index < 0 || hasCable(node, index)) return false
  return setInputHidden({ node, input: node.inputs[index], hidden: true })
}

/** @returns `true` when the input was hidden and is now shown. */
export function showInput(node: LGraphNode, name: string): boolean {
  return setInputHidden({ node, input: findInput(node, name), hidden: false })
}

/** Clears Hide on an input that has just gained a cable, floating or not. */
export function showInputIfCabled(node: LGraphNode, slot: number): void {
  if (hasCable(node, slot))
    setInputHidden({ node, input: node.inputs[slot], hidden: false })
}

export function clearInputHidden(
  node: LGraphNode,
  input: INodeInputSlot
): void {
  setInputHidden({ node, input, hidden: false })
}

export function parseHiddenInputNames(value: unknown): ReadonlySet<string> {
  if (!Array.isArray(value)) return new Set()
  return new Set(value.filter(isString))
}

export function applyHiddenInputNames(
  node: LGraphNode,
  names: ReadonlySet<string>
): void {
  for (const [index, input] of node.inputs.entries())
    setInputHidden({
      node,
      input,
      hidden: names.has(input.name) && !hasCable(node, index)
    })
}

function isUserHiddenInput(input: INodeInputSlot): boolean {
  return hostWidgetVisibility(input)?.suppression.byUser ?? false
}

export function hiddenInputNames(node: LGraphNode): string[] {
  return node.inputs.filter(isUserHiddenInput).map(inputName)
}
