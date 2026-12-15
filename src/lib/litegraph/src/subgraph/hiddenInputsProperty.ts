import { isString } from 'es-toolkit/predicate'

import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { slotFloatingLinks } from '@/lib/litegraph/src/LLink'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { WidgetVisibilityComponent } from '@/types/widgetVisibility'

import type { SubgraphNode } from './SubgraphNode'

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

function findInput(
  node: SubgraphNode,
  name: string
): INodeInputSlot | undefined {
  return node.inputs.find((candidate) => candidate.name === name)
}

function hasCable(node: SubgraphNode, slot: number): boolean {
  if (node.inputs[slot]?.link != null) return true
  return (
    !!node.graph &&
    slotFloatingLinks(node.graph, 'input', node.id, slot).length > 0
  )
}

function setInputHidden(
  node: SubgraphNode,
  input: INodeInputSlot | undefined,
  hidden: boolean
): boolean {
  const visibility = hostWidgetVisibility(input)
  if (!visibility || visibility.suppression.byUser === hidden) return false
  visibility.suppression.byUser = hidden
  node.setDirtyCanvas(true, true)
  return true
}

function inputName(input: INodeInputSlot): string {
  return input.name
}

export function isInputHidden(node: SubgraphNode, name: string): boolean {
  return (
    hostWidgetVisibility(findInput(node, name))?.suppression.byUser ?? false
  )
}

/** @returns `true` when the input is now hidden by this call. */
export function hideInput(node: SubgraphNode, name: string): boolean {
  const index = node.inputs.findIndex((candidate) => candidate.name === name)
  if (index < 0 || hasCable(node, index)) return false
  return setInputHidden(node, node.inputs[index], true)
}

/** @returns `true` when the input was hidden and is now shown. */
export function showInput(node: SubgraphNode, name: string): boolean {
  return setInputHidden(node, findInput(node, name), false)
}

/** Clears Hide on an input that has just gained a cable, floating or not. */
export function showInputIfCabled(node: SubgraphNode, slot: number): void {
  if (hasCable(node, slot)) setInputHidden(node, node.inputs[slot], false)
}

/** Clears Hide on a demoted or rewired input. */
export function clearInputHidden(
  node: SubgraphNode,
  input: INodeInputSlot
): void {
  setInputHidden(node, input, false)
}

export function parseHiddenInputNames(value: unknown): ReadonlySet<string> {
  if (!Array.isArray(value)) return new Set()
  return new Set(value.filter(isString))
}

export function applyHiddenInputNames(
  node: SubgraphNode,
  names: ReadonlySet<string>
): void {
  for (const [index, input] of node.inputs.entries())
    setInputHidden(node, input, names.has(input.name) && !hasCable(node, index))
}

export function hiddenInputNames(node: SubgraphNode): string[] {
  return node.inputs
    .filter((input) => hostWidgetVisibility(input)?.suppression.byUser)
    .map(inputName)
}
