import type { INodeInputSlot } from '@comfyorg/graph-model/slots'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import type { DynamicComboSelection } from '@/stores/nodeDefStore'

import { growAutogrowInput, liveAutogrowGroupOf } from './dynamicWidgets'

export type DocumentSlotNames = readonly (string | undefined)[]

type InputGrow = {
  name: string
  type: string
  widget?: string
  promoted?: true
}

export type DocumentInputSlot =
  | { kind: 'slot'; slot: number }
  | { kind: 'grow'; grow: InputGrow; selection?: DynamicComboSelection }
  | { kind: 'absent' }

export function documentInputIndex(
  documentNames: DocumentSlotNames | null,
  input: Pick<INodeInputSlot, 'name'> | undefined,
  liveSlot: number,
): number | undefined {
  if (documentNames === null || input === undefined) return liveSlot
  const slot = documentNames.indexOf(input.name)
  return slot === -1 ? undefined : slot
}

export function documentInputSlot(
  documentNames: DocumentSlotNames | null,
  node: LGraphNode | null | undefined,
  input: INodeInputSlot | undefined,
  liveSlot: number,
  isDocumentDeclared: (name: string) => boolean,
): DocumentInputSlot {
  const slot = documentInputIndex(documentNames, input, liveSlot)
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

export function resolveLiveInputSlot(
  node: LGraphNode,
  documentNames: DocumentSlotNames | null | undefined,
  documentSlot: number,
): number {
  const documentName = documentNames?.[documentSlot]
  const slot = liveSlot(
    node.inputs.map((input) => input.name),
    documentNames,
    documentSlot,
    'none',
  )
  if (slot >= 0 || documentName === undefined) return slot
  return growAutogrowInput(node, documentName) ?? slot
}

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
  names: readonly string[],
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
