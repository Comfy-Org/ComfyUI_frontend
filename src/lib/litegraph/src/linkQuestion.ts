import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { ISlotType } from '@comfyorg/graph-model/interfaces'

/** The key of the method the node API puts on a node class to answer whether one of its slots may link to a peer. */
export const linkQuestion: unique symbol = Symbol('linkQuestion')

/** One end of a link the host asks about; a subgraph's own input or output has no node and no index. */
export interface LinkEnd {
  readonly node: LGraphNode | undefined
  readonly index: number | undefined
  readonly type: ISlotType
}

/** Answers, changing nothing, whether a node's slot may link to `peer`; `false` refuses. */
export type LinkQuestion = (
  side: 'input' | 'output',
  index: number,
  peer: LinkEnd
) => boolean

/** One end of a link between two node slots. */
export interface NodeLinkEnd extends LinkEnd {
  readonly node: LGraphNode
  readonly index: number
}

/** Answers, changing nothing, whether `output` may link to `input`; `false` refuses. */
export type LinkRule = (output: NodeLinkEnd, input: NodeLinkEnd) => boolean

interface SlotLike {
  readonly type: ISlotType
}

let remembered: Map<object, Map<string, boolean>> | undefined
let restoring = 0
const linkRules = new Set<LinkRule>()

/** Asks `rule` about each link between two node slots that {@link linkAllowed} is asked about, until the returned disposer runs. */
export function registerLinkRule(rule: LinkRule): () => void {
  linkRules.add(rule)
  return () => {
    linkRules.delete(rule)
  }
}

/** Starts a link drag: each slot is asked once, and its answer kept until {@link forgetLinkAnswers}. */
export function rememberLinkAnswers(): void {
  remembered = new Map()
}

/** Ends a link drag. */
export function forgetLinkAnswers(): void {
  remembered = undefined
}

/** Runs `restore`, which brings links back as they were (a paste, a subgraph conversion), asking no node. */
export function restoringLinks<T>(restore: () => T): T {
  restoring++
  try {
    return restore()
  } finally {
    restoring--
  }
}

function answer(
  end: LinkEnd,
  side: 'input' | 'output',
  peer: LinkEnd
): boolean {
  const { node, index } = end
  const question = node?.[linkQuestion]
  if (!node || index === undefined || !question) return true
  const key = [side, index, peer.node?.id, peer.index, peer.type].join('|')
  const answers = remembered?.get(node)
  const known = answers?.get(key)
  if (known !== undefined) return known
  const allowed = question.call(node, side, index, peer)
  if (remembered) {
    remembered.set(node, (answers ?? new Map()).set(key, allowed))
  }
  return allowed
}

/** Whether the nodes at both ends let `output` link to `input`. Never asked while links are restored. */
export function linkAllowed(output: LinkEnd, input: LinkEnd): boolean {
  if (restoring > 0) return true
  return (
    answer(output, 'output', input) &&
    answer(input, 'input', output) &&
    rulesAllow(output, input)
  )
}

function isNodeEnd(end: LinkEnd): end is NodeLinkEnd {
  return end.node !== undefined && end.index !== undefined
}

function rulesAllow(output: LinkEnd, input: LinkEnd): boolean {
  if (!isNodeEnd(output) || !isNodeEnd(input)) return true
  return [...linkRules].every((rule) => rule(output, input))
}

function isGraphNode(node: unknown): node is LGraphNode {
  return (
    typeof node === 'object' &&
    node !== null &&
    'outputs' in node &&
    'inputs' in node &&
    Array.isArray(node.inputs)
  )
}

function endOf(
  nodes: readonly unknown[],
  side: 'inputs' | 'outputs',
  slot: SlotLike
): LinkEnd {
  for (const node of nodes) {
    if (!isGraphNode(node)) continue
    const index = (node[side] as readonly SlotLike[]).indexOf(slot)
    if (index !== -1) return { node, index, type: slot.type }
  }
  return { node: undefined, index: undefined, type: slot.type }
}

/** {@link linkAllowed} for an input and an output of `nodes`, whichever owns each; a subgraph's own slot has no node. */
export function slotsMayLink(
  nodes: readonly unknown[],
  input: SlotLike,
  output: SlotLike
): boolean {
  return linkAllowed(
    endOf(nodes, 'outputs', output),
    endOf(nodes, 'inputs', input)
  )
}

/**
 * For a search of `node`'s slots on `side`: whether the slot at an index may link to the end a link is dragged from.
 * A floating link's own slot end, moved to another slot of its side, links no two slots, so nothing is asked.
 */
export function mayLinkFrom(
  from: { readonly node: unknown; readonly fromSlot: SlotLike },
  node: LGraphNode,
  side: 'input' | 'output'
): (index: number) => boolean {
  const own = isGraphNode(from.node) ? from.node[`${side}s`] : []
  if ((own as readonly SlotLike[]).includes(from.fromSlot)) return () => true
  return (index) => {
    const slot: SlotLike | undefined =
      side === 'input' ? node.inputs.at(index) : node.outputs.at(index)
    if (!slot) return false
    return side === 'input'
      ? slotsMayLink([node, from.node], slot, from.fromSlot)
      : slotsMayLink([node, from.node], from.fromSlot, slot)
  }
}

/** Whether the node a dragged slot belongs to lets it link to a subgraph's own input (which acts as an output) or output. */
export function mayLinkToSubgraphSlot(
  io: SlotLike,
  fromSlot: SlotLike,
  ioActsAs: 'input' | 'output'
): boolean {
  const owner = 'node' in fromSlot ? fromSlot.node : undefined
  return ioActsAs === 'output'
    ? slotsMayLink([owner], fromSlot, io)
    : slotsMayLink([owner], io, fromSlot)
}
