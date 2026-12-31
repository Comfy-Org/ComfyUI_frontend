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
function heldBinding(
  node: LGraphNode,
  documentNames: DocumentSlotNames,
): readonly INodeInputSlot[] | undefined {
  const existing = documentInputBindings.get(node)
  return existing &&
    sameNames(existing.names, documentNames) &&
    existing.inputs.some((input) => node.inputs.includes(input))
    ? existing.inputs
    : undefined
}

function documentInputBinding(
  node: LGraphNode,
  documentNames: DocumentSlotNames,
): readonly INodeInputSlot[] | undefined {
  if (!documentNames.includes(undefined)) return undefined
  const live = node.inputs
  const existing = heldBinding(node, documentNames)
  if (existing) return existing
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
 * that still holds is kept. Otherwise a linked input whose link the document
 * places on another slot (`linkSlot`) binds to that slot, since a shifted
 * layout can still line up with the document by name. Failing both, the node
 * binds only while its live inputs line up with the document.
 */
export function ensureDocumentInputBinding(
  node: LGraphNode,
  documentNames: DocumentSlotNames | null | undefined,
  linkSlot?: (linkId: number) => number | undefined,
): void {
  if (!documentNames) return
  if (
    linkSlot &&
    documentNames.includes(undefined) &&
    !heldBinding(node, documentNames)
  ) {
    const slots = linkedInputSlots(node, documentNames, linkSlot)
    if (slots && restoreDocumentInputBinding(node, documentNames, slots)) return
  }
  documentInputBinding(node, documentNames)
}

/**
 * The document slot of each live input, by the document's own record of the
 * link it carries, when that contradicts the slot it lines up with. Other
 * inputs get -1, so they stay unbound rather than guessed.
 */
function linkedInputSlots(
  node: LGraphNode,
  documentNames: DocumentSlotNames,
  linkSlot: (linkId: number) => number | undefined,
): number[] | undefined {
  const slots = node.inputs.map(() => -1)
  let shifted = false
  for (const [index, input] of node.inputs.entries()) {
    const link = node.getInputLink(index)
    if (!link) continue
    const slot = linkSlot(Number(link.id))
    if (slot === undefined || slots.includes(slot)) continue
    if ((documentNames[slot] ?? '') !== input.name) continue
    slots[index] = slot
    if (slot !== index) shifted = true
  }
  return shifted ? slots : undefined
}

/** Whether the node has ever been bound to its document inputs. */
export function hasDocumentInputBinding(node: LGraphNode): boolean {
  return documentInputBindings.has(node)
}

/**
 * The document slot each live input is bound to, -1 for an unbound one;
 * undefined when the node holds no binding against these document names.
 * Reading it never creates a binding.
 */
export function documentInputBindingSlots(
  node: LGraphNode,
  documentNames: DocumentSlotNames | null | undefined,
): number[] | undefined {
  if (!documentNames) return undefined
  const bound = heldBinding(node, documentNames)
  return bound && node.inputs.map((input) => bound.indexOf(input))
}

/**
 * Rebinds a node rebuilt from a recorded state, such as an undo entry, to the
 * document slots its inputs held when that state was recorded (see
 * {@link documentInputBindingSlots}). `slots` is indexed like the node's live
 * inputs; a document slot no live input holds stays bound to nothing. False,
 * binding nothing, when the record does not fit the node.
 */
export function restoreDocumentInputBinding(
  node: LGraphNode,
  documentNames: DocumentSlotNames,
  slots: readonly number[],
): boolean {
  if (!documentNames.includes(undefined)) return false
  if (slots.length !== node.inputs.length) return false
  const inputs = documentNames.map((name, slot): INodeInputSlot => {
    const index = slots.indexOf(slot)
    if (index !== -1) return node.inputs[index]
    // Stands for a document input with no live input: never in node.inputs.
    return {
      name: name ?? '',
      type: '*',
      link: null,
      boundingRect: [0, 0, 0, 0],
    }
  })
  if (!inputs.some((input) => node.inputs.includes(input))) return false
  documentInputBindings.set(node, { names: [...documentNames], inputs })
  return true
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
