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
  live: readonly { name: string }[],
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
 * Binds a node built from the document to its document inputs while its
 * live inputs still line up with them, so a later layout change cannot
 * rebind them to whichever inputs then sit at the document's indexes.
 */
export function bindDocumentInputs(
  node: LGraphNode,
  documentNames: DocumentSlotNames,
): void {
  documentInputBindings.delete(node)
  documentInputBinding(node, documentNames)
}

/**
 * Binds a node that already exists, such as one loaded from a saved file or
 * rebuilt by an undo, when the document is first applied to it. A binding
 * that still holds is kept, and nothing is bound while the live inputs do not
 * line up with the document.
 */
export function ensureDocumentInputBinding(
  node: LGraphNode,
  documentNames: DocumentSlotNames | null | undefined,
): void {
  if (documentNames) documentInputBinding(node, documentNames)
}

/**
 * The live index of the input bound to a document input of a node with
 * unnamed document inputs; -1 when that input is gone, undefined when the
 * node has no binding. A bound input that is gone and carried a name unique
 * to both the document and the live node resolves to the one unbound live
 * input with that name, so a custom node that replaces it keeps its cable.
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
  const slot = target.inputs.indexOf(bound[documentSlot])
  if (slot !== -1) return slot
  return uniqueNamedReplacement(target, bound, documentNames, documentSlot)
}

function uniqueNamedReplacement(
  target: LGraphNode,
  bound: readonly INodeInputSlot[],
  documentNames: DocumentSlotNames,
  documentSlot: number,
): number {
  const name = documentNames[documentSlot]
  if (!name) return -1
  if (documentNames.filter((candidate) => candidate === name).length !== 1)
    return -1
  const live = target.inputs.flatMap((input, index) =>
    input.name === name ? [index] : [],
  )
  if (live.length !== 1 || bound.includes(target.inputs[live[0]])) return -1
  return live[0]
}

/**
 * The document index of a live input: the bound input for a node with
 * unnamed document inputs, else the same name at the same occurrence. The live
 * index stands in while the document holds no such node or the input is
 * unknown.
 *
 * An input object captured when an edit fired is followed by identity, so a
 * layout change before the edit flushes cannot redirect it to whatever input
 * now sits at `liveSlot`; a captured bound input that is gone is refused.
 * An input that is no longer live resolves against `layout`, the input list
 * `liveSlot` indexes, when one is given. Only a name without either falls back
 * to `liveSlot` in the node's current inputs.
 */
export function documentInputIndex(
  documentNames: DocumentSlotNames | null,
  input: Pick<INodeInputSlot, 'name'> | undefined,
  liveSlot: number,
  node: LGraphNode | null | undefined,
  layout?: readonly Pick<INodeInputSlot, 'name'>[],
): number | undefined {
  if (documentNames === null || input === undefined) return liveSlot
  const captured = node ? node.inputs.indexOf(input as INodeInputSlot) : -1
  if (captured === -1 && layout)
    return layoutInputIndex(documentNames, input.name, layout, liveSlot)
  const slot = captured === -1 ? liveSlot : captured
  if (node && input.name === '') {
    const bound = documentInputBinding(node, documentNames)
    if (bound) return boundInputIndex(node, bound, input, slot, captured !== -1)
  }
  return namedInputIndex(documentNames, input.name, node, slot)
}

function boundInputIndex(
  node: LGraphNode,
  bound: readonly INodeInputSlot[],
  input: Pick<INodeInputSlot, 'name'>,
  slot: number,
  isLive: boolean,
): number | undefined {
  const capturedSlot = bound.indexOf(input as INodeInputSlot)
  if (capturedSlot !== -1) return isLive ? capturedSlot : undefined
  // A live input outside the binding has no document input; only a bare
  // name stands in by the input now at its index.
  const standIn = isLive ? undefined : node.inputs[slot]
  const index = standIn ? bound.indexOf(standIn) : -1
  return index === -1 ? undefined : index
}

function layoutInputIndex(
  documentNames: DocumentSlotNames,
  name: string,
  layout: readonly Pick<INodeInputSlot, 'name'>[],
  slot: number,
): number | undefined {
  if (layout[slot]?.name !== name) return undefined
  if (slot < documentNames.length && alignsWithDocument(layout, documentNames))
    return slot
  const occurrence = layout
    .slice(0, slot)
    .filter((candidate) => candidate.name === name).length
  const index = nthIndexOf(documentNames, name, occurrence)
  return index === -1 ? undefined : index
}

function namedInputIndex(
  documentNames: DocumentSlotNames,
  name: string,
  node: LGraphNode | null | undefined,
  slot: number,
): number | undefined {
  const occurrence = node?.inputs[slot]
    ? node.inputs.slice(0, slot).filter((candidate) => candidate.name === name)
        .length
    : 0
  const index = nthIndexOf(documentNames, name, occurrence)
  return index === -1 ? undefined : index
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
 * when the name is stale; -1 when unresolved. A node whose document outputs
 * include unnamed ones configures them named '', so while its live outputs
 * line up with the document the slot resolves by position: '' alone cannot
 * tell an unnamed output from the empty-named one after it.
 */
export function liveOutputSlot(
  node: LGraphNode,
  documentNames: DocumentSlotNames | null | undefined,
  documentSlot: number,
): number {
  if (
    documentNames?.includes(undefined) &&
    documentSlot >= 0 &&
    documentSlot < documentNames.length &&
    alignsWithDocument(node.outputs, documentNames)
  )
    return documentSlot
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

// On a name collision the host numbers the empty autogrow family .0, .1, ...
// The name alone never identifies the input. Callers must match the link too.
export function isNumberedBlankGrow(name: string | undefined): boolean {
  return name !== undefined && /^\.\d+$/.test(name)
}
