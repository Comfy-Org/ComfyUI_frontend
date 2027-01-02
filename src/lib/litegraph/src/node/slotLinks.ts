import type {
  LGraph,
  LGraphNode,
  LLink,
} from '@comfyorg/graph-model/entityRegistry'
import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'

import { slotFloatingLinks } from '@/lib/litegraph/src/LLink'
import { useLinkStore } from '@/stores/linkStore'
import type { EndpointPatch, EndpointUpdateError } from '@/stores/linkStore'
/**
 * Store-backed reads over the links attached to a node's slots.
 * These replace the `output.links[]` / `input.link` mirrors: the link
 * store is the source of truth, and floating links are never included.
 */

/** True when a link targets the input slot. */
export function inputHasLink(
  graph: Pick<LGraph, 'rootGraph' | 'id'>,
  nodeId: NodeId,
  slot: number,
): boolean {
  return useLinkStore().isInputSlotConnected(graphScopeOf(graph), nodeId, slot)
}

/** Id of the link targeting an input slot, if any. */
export function inputLinkId(
  graph: Pick<LGraph, 'rootGraph' | 'id'>,
  nodeId: NodeId,
  slot: number,
): LinkId | undefined {
  return useLinkStore().getInputSlotLink(graphScopeOf(graph), nodeId, slot)?.id
}

/** The link targeting an input slot, resolved in the owning graph. */
export function inputLink(
  graph: LGraph,
  nodeId: NodeId,
  slot: number,
): LLink | undefined {
  const id = inputLinkId(graph, nodeId, slot)
  return id === undefined ? undefined : graph.getLink(id)
}

/** True when at least one link leaves the output slot. */
export function outputHasLinks(
  graph: Pick<LGraph, 'rootGraph' | 'id'>,
  nodeId: NodeId,
  slot: number,
): boolean {
  return useLinkStore().isOutputSlotConnected(graphScopeOf(graph), nodeId, slot)
}

/** Ids of the links entering an input slot or leaving an output slot. */
export function slotLinkIds(
  graph: Pick<LGraph, 'rootGraph' | 'id'>,
  nodeId: NodeId,
  direction: SlotDirection,
  slot: number,
): LinkId[] {
  if (direction === 'output') return outputLinkIds(graph, nodeId, slot)
  const linkId = inputLinkId(graph, nodeId, slot)
  return linkId === undefined ? [] : [linkId]
}

/** Ids of the links leaving an output slot, in ascending id order. */
export function outputLinkIds(
  graph: Pick<LGraph, 'rootGraph' | 'id'>,
  nodeId: NodeId,
  slot: number,
): LinkId[] {
  const ids = [
    ...useLinkStore().getOutputSlotLinks(graphScopeOf(graph), nodeId, slot),
  ].map((topology) => topology.id)
  return ids.sort((a, b) => a - b)
}

export function nodeLinkIds(
  graph: Pick<LGraph, 'rootGraph' | 'id'>,
  node: Pick<LGraphNode, 'id' | 'inputs' | 'outputs'>,
): LinkId[] {
  const inputIds = node.inputs.flatMap((_, slot) => {
    const id = inputLinkId(graph, node.id, slot)
    return id === undefined ? [] : [id]
  })
  const outputIds = node.outputs.flatMap((_, slot) =>
    outputLinkIds(graph, node.id, slot),
  )
  return [...inputIds, ...outputIds]
}

/** The links attached to one slot: every link leaving an output, or the one feeding an input. */
export function slotLinks(
  graph: LGraph,
  nodeId: NodeId,
  direction: SlotDirection,
  slot: number,
): LLink[] {
  if (direction === 'output') return outputLinks(graph, nodeId, slot)
  const link = inputLink(graph, nodeId, slot)
  return link ? [link] : []
}

/**
 * Snapshot of the links leaving an output slot, resolved in the owning
 * graph. Safe to disconnect links while iterating the result.
 */
export function outputLinks(
  graph: LGraph,
  nodeId: NodeId,
  slot: number,
): LLink[] {
  const links: LLink[] = []
  for (const id of outputLinkIds(graph, nodeId, slot)) {
    const link = graph.getLink(id)
    if (link) links.push(link)
  }
  return links
}

export interface InputLayoutSnapshot {
  inputs: readonly INodeInputSlot[]
  links: ReadonlyMap<INodeInputSlot, LLink>
}

interface InputReplacement {
  input: INodeInputSlot
  link: LLink
  slot: number
}

export type InputReplacementResult =
  | { ok: true; replacements: InputReplacement[] }
  | { ok: false; error: EndpointUpdateError }

export function finalizeInputLinkRemoval(
  node: LGraphNode,
  input: INodeInputSlot,
  slot: number,
  link: LLink,
  keepReroutes: boolean,
  keepFloatingReroute?: RerouteId,
): void {
  const graph = node.graph
  if (!graph) return
  const connection = link.resolve(graph)
  for (const floatingLink of slotFloatingLinks(graph, 'input', node.id, slot)) {
    if (floatingLink.parentId === keepFloatingReroute) continue
    graph.removeFloatingLink(floatingLink)
  }
  if (connection.subgraphInput && 'inputNode' in graph) {
    graph.inputNode._disconnectNodeInput(node, input, link)
    node.onConnectionsChange?.(
      NodeSlotType.INPUT,
      slot,
      false,
      link,
      connection.subgraphInput,
    )
    return
  }

  link.disconnect(graph, keepReroutes ? 'output' : undefined)
  graph.incrementVersion()
  node.onConnectionsChange?.(NodeSlotType.INPUT, slot, false, link, input)
  if (connection.outputNode && connection.output) {
    connection.outputNode.onConnectionsChange?.(
      NodeSlotType.OUTPUT,
      link.origin_slot,
      false,
      link,
      connection.output,
    )
  }
}
/** Applies every link endpoint patch at once, or none of them. */
export function updateLinkEndpoints(
  graph: Pick<LGraph, 'rootGraph' | 'id'>,
  updates: readonly { link: LLink; patch: EndpointPatch }[],
): boolean {
  const result = useLinkStore().updateEndpoints(
    graphScopeOf(graph),
    updates.map(({ link, patch }) => ({ topology: link._state, patch })),
  )
  if (!result.ok) console.error('Failed to update link endpoints', result.error)
  return result.ok
}

export function captureInputLayout(node: LGraphNode): InputLayoutSnapshot {
  const links = new Map<INodeInputSlot, LLink>()
  if (node.graph) {
    for (const [slot, input] of node.inputs.entries()) {
      const link = inputLink(node.graph, node.id, slot)
      if (link) links.set(input, link)
    }
  }
  return { inputs: [...node.inputs], links }
}

function moveFloatingInputLinks(
  node: LGraphNode,
  previousInputs: readonly INodeInputSlot[],
  finalInputs: readonly INodeInputSlot[]
): void {
  const graph = node.graph
  if (!graph) return
  const finalSlots = new Map(finalInputs.map((input, slot) => [input, slot]))
  for (const floatingLink of graph.floatingLinks.values()) {
    if (floatingLink.target_id !== node.id) continue
    const input = previousInputs[floatingLink.target_slot]
    const slot = input ? finalSlots.get(input) : undefined
    if (slot !== undefined) floatingLink.target_slot = slot
  }
}

export function replaceNodeInputs(
  node: LGraphNode,
  previous: InputLayoutSnapshot,
  finalInputs: readonly INodeInputSlot[],
  assignments: ReadonlyMap<INodeInputSlot, LLink> = previous.links,
  keepReroutes = false,
): InputReplacementResult {
  if (
    node.inputs.length !== previous.inputs.length ||
    node.inputs.some((input, slot) => input !== previous.inputs[slot])
  ) {
    throw new Error('Input layout changed after it was captured')
  }
  if (new Set(finalInputs).size !== finalInputs.length) {
    throw new Error('An input slot may only appear once in the final layout')
  }

  const finalAssignments = finalInputs.flatMap((input, slot) => {
    const link = assignments.get(input)
    return link ? [{ input, link, slot }] : []
  })
  if (
    new Set(finalAssignments.map(({ link }) => link)).size !==
    finalAssignments.length
  ) {
    throw new Error('A link may only be assigned to one input slot')
  }

  const retainedLinks = new Set(finalAssignments.map(({ link }) => link))
  const removals = previous.inputs.flatMap((input, slot) => {
    const link = previous.links.get(input)
    return link && !retainedLinks.has(link) ? [{ link, slot }] : []
  })

  if (node.graph) {
    const store = useLinkStore()
    const updates = finalAssignments.map(({ link, slot }) => ({
      topology: link._state,
      patch: { targetNodeId: node.id, targetSlot: slot },
    }))
    const result = store.updateEndpoints(
      graphScopeOf(node.graph),
      updates,
      removals.map(({ link }) => link._state),
    )
    if (!result.ok) {
      console.error('Failed to replace node inputs', result.error)
      return result
    }
    node.inputs.splice(0, node.inputs.length, ...finalInputs)
    for (const { link, slot } of [...removals].reverse()) {
      finalizeInputLinkRemoval(
        node,
        previous.inputs[slot],
        slot,
        link,
        keepReroutes,
      )
    }
    moveFloatingInputLinks(node, previous.inputs, finalInputs)
  } else if (finalAssignments.length) {
    throw new Error('Cannot assign input links to a node without a graph')
  } else {
    node.inputs.splice(0, node.inputs.length, ...finalInputs)
  }

  const oldInputs = new Set(previous.inputs)
  return {
    ok: true,
    replacements: finalAssignments.filter(({ input }) => !oldInputs.has(input)),
  }
}
