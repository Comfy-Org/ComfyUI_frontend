import type { INodeInputSlot } from '@comfyorg/graph-model/slots'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import type { DynamicComboSelection } from '@/stores/nodeDefStore'

import { growAutogrowInput, liveAutogrowGroupOf } from './dynamicWidgets'

/** A node's slot names in document order; an unnamed slot is `undefined`. */
export type DocumentSlotNames = readonly (string | undefined)[]

type InputGrow = {
  name: string
  type: string
  widget?: string
  promoted?: true
}

/** Where a live input lands in the document's input list. */
export type DocumentInputSlot =
  | { kind: 'slot'; slot: number }
  | { kind: 'grow'; grow: InputGrow; selection?: DynamicComboSelection }
  | { kind: 'absent' }

type DocumentInputBinding = {
  names: DocumentSlotNames
  inputs: readonly INodeInputSlot[]
}

const documentInputBindings = new WeakMap<LGraphNode, DocumentInputBinding>()

function sameNames(a: DocumentSlotNames, b: DocumentSlotNames): boolean {
  return a.length === b.length && a.every((name, index) => name === b[index])
}

function alignsWithDocument(
  live: readonly INodeInputSlot[],
  documentNames: DocumentSlotNames,
): boolean {
  return (
    live.length >= documentNames.length &&
    documentNames.every((name, index) => live[index].name === (name ?? ''))
  )
}

/**
 * The live input objects standing for each document input of a node whose
 * document inputs include unnamed ones, bound while the live inputs line up
 * with the document and kept while any of them survives a live layout change.
 */
function documentInputBinding(
  node: LGraphNode,
  documentNames: DocumentSlotNames,
): readonly INodeInputSlot[] | undefined {
  if (!documentNames.includes(undefined)) return undefined
  const live = node.inputs
  const existing = documentInputBindings.get(node)
  if (
    existing &&
    sameNames(existing.names, documentNames) &&
    existing.inputs.some((input) => live.includes(input))
  )
    return existing.inputs
  if (!alignsWithDocument(live, documentNames)) {
    documentInputBindings.delete(node)
    return undefined
  }
  const inputs = live.slice(0, documentNames.length)
  documentInputBindings.set(node, { names: [...documentNames], inputs })
  return inputs
}

/**
 * The live index of the input bound to a document input of a node with
 * unnamed document inputs; -1 when that input is gone, undefined when the
 * node has no binding.
 */
export function placeholderInputSlot(
  target: LGraphNode,
  documentNames: DocumentSlotNames | null | undefined,
  documentSlot: number,
): number | undefined {
  if (!documentNames) return undefined
  if (documentSlot < 0 || documentSlot >= documentNames.length) return undefined
  const bound = documentInputBinding(target, documentNames)
  if (!bound) return undefined
  return target.inputs.indexOf(bound[documentSlot])
}

/**
 * The document index of a live input: the bound input for a node with
 * unnamed document inputs, else the same name at the same occurrence. The live
 * index stands in while the document holds no such node or the input is
 * unknown.
 */
export function documentInputIndex(
  documentNames: DocumentSlotNames | null,
  input: Pick<INodeInputSlot, 'name'> | undefined,
  liveSlot: number,
  node: LGraphNode | null | undefined,
): number | undefined {
  if (documentNames === null || input === undefined) return liveSlot
  const liveInput = node?.inputs[liveSlot]
  if (node && liveInput && input.name === '') {
    const bound = documentInputBinding(node, documentNames)
    if (bound) {
      const slot = bound.indexOf(liveInput)
      return slot === -1 ? undefined : slot
    }
  }
  const occurrence = liveInput
    ? node.inputs
        .slice(0, liveSlot)
        .filter((candidate) => candidate.name === input.name).length
    : 0
  const slot = nthIndexOf(documentNames, input.name, occurrence)
  return slot === -1 ? undefined : slot
}

/**
 * The document slot a live input addresses, or the grow that appends it when
 * the document lacks it and the node grows that input dynamically.
 */
export function documentInputSlot(
  documentNames: DocumentSlotNames | null,
  node: LGraphNode | null | undefined,
  input: INodeInputSlot | undefined,
  liveSlot: number,
  isDocumentDeclared: (name: string) => boolean,
): DocumentInputSlot {
  const slot = documentInputIndex(documentNames, input, liveSlot, node)
  if (slot !== undefined) return { kind: 'slot', slot }
  if (!node || !input) return { kind: 'absent' }
  return inputGrowth(node, input, isDocumentDeclared)
}

function inputGrowth(
  node: LGraphNode,
  input: INodeInputSlot,
  isDocumentDeclared: (name: string) => boolean,
): DocumentInputSlot {
  if (
    node.isSubgraphNode() &&
    isDocumentDeclared(input.name) &&
    node.subgraph.inputs.some((declared) => declared.name === input.name)
  )
    return {
      kind: 'grow',
      grow: {
        name: input.name,
        type: String(input.type),
        ...(input.widget ? { widget: input.widget.name } : {}),
        promoted: true,
      },
    }
  const widgetBacked = !!input.widget && !node.isSubgraphNode()
  const selection = useNodeDefStore().getDynamicComboSelectionForInput(
    node,
    input.name,
  )
  if (!widgetBacked && !liveAutogrowGroupOf(node, input.name) && !selection)
    return { kind: 'absent' }
  return {
    kind: 'grow',
    grow: {
      name: input.name,
      type: String(input.type),
      ...(input.widget ? { widget: input.widget.name } : {}),
    },
    ...(selection ? { selection } : {}),
  }
}

/**
 * The live input a document slot names, growing a missing autogrow member; a
 * named slot never falls back to its index, and -1 means unresolved.
 */
export function resolveLiveInputSlot(
  node: LGraphNode,
  documentNames: DocumentSlotNames | null | undefined,
  documentSlot: number,
): number {
  const documentName = documentNames?.[documentSlot]
  const slot = findLiveInputSlot(node, documentNames, documentSlot)
  if (slot >= 0 || documentName === undefined) return slot
  return growAutogrowInput(node, documentName) ?? slot
}

/** {@link resolveLiveInputSlot} without growing a missing input. */
export function findLiveInputSlot(
  node: LGraphNode,
  documentNames: DocumentSlotNames | null | undefined,
  documentSlot: number,
): number {
  return liveSlot(
    node.inputs.map((input) => input.name),
    documentNames,
    documentSlot,
    'none',
  )
}

/**
 * The live output a document output slot names, by name first and by index
 * when the name is stale; -1 when unresolved.
 */
export function liveOutputSlot(
  node: LGraphNode,
  documentNames: DocumentSlotNames | null | undefined,
  documentSlot: number,
): number {
  return liveSlot(
    node.outputs.map((output) => output.name),
    documentNames,
    documentSlot,
    'positional',
  )
}

/**
 * Slots resolve by name and occurrence: the Nth document slot with a name maps
 * to the Nth live slot with that name, so same-named outputs stay distinct.
 */
function liveSlot(
  liveNames: readonly string[],
  documentNames: DocumentSlotNames | null | undefined,
  documentSlot: number,
  fallback: 'positional' | 'none',
): number {
  const documentName = documentNames?.[documentSlot]
  const byName =
    documentName === undefined
      ? -1
      : nthIndexOf(
          liveNames,
          documentName,
          documentNames!
            .slice(0, documentSlot)
            .filter((name) => name === documentName).length,
        )
  if (byName >= 0 || (documentName !== undefined && fallback === 'none'))
    return byName
  return documentSlot < liveNames.length ? documentSlot : -1
}

function nthIndexOf(
  names: readonly (string | undefined)[],
  name: string,
  occurrence: number,
): number {
  let seen = 0
  for (let i = 0; i < names.length; i++) {
    if (names[i] !== name) continue
    if (seen === occurrence) return i
    seen++
  }
  return -1
}
