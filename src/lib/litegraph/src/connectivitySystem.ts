import type {
  LGraph,
  LGraphNode,
  Reroute,
} from '@comfyorg/graph-model/entityRegistry'
import {
  LGraphEventMode,
  NodeSlotType,
} from '@comfyorg/graph-model/globalEnums'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'
import type {
  INodeInputSlot,
  INodeOutputSlot,
} from '@comfyorg/graph-model/slots'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import { reportError } from '@comfyorg/telemetry/reportError'

import { SUBGRAPH_INPUT_ID, SUBGRAPH_OUTPUT_ID } from './constants'
import { idMintModeFor } from './docBoundGraphs'
import { linkIdReservations, mintLinkId } from './idAllocation'
import { NullGraphError } from './infrastructure/NullGraphError'
import { LiteGraph } from './litegraphInstance'
import { LLink, replaceLinkTopology, slotFloatingLinks } from './LLink'
import { NodeOutputSlot } from './node/NodeOutputSlot'
import {
  finalizeInputLinkRemoval,
  inputLink,
  inputLinkId,
  outputHasLinks,
  outputLinks,
} from './node/slotLinks'
import { anchorRerouteChain } from './Reroute'
import { isSubgraph } from './subgraph/subgraphTypeGuards'
import { legacyArrayItem } from './utils/collections'
import { commonType } from './utils/type'

const reportedMissingTargets = new WeakMap<LGraph, Set<string>>()
export const nodesBeingRemoved = new WeakSet<LGraphNode>()

function shouldReportMissingTarget(graph: LGraph, key: string): boolean {
  let seen = reportedMissingTargets.get(graph)
  if (!seen) reportedMissingTargets.set(graph, (seen = new Set()))
  if (seen.has(key)) return false
  seen.add(key)
  return true
}

export interface ConnectSlotsOptions {
  requestedId?: LinkId
  /** Receives the allocated, unregistered link before commit; false vetoes it. */
  beforeCommit?: (link: LLink) => boolean | void
}

export function connect(
  node: LGraphNode,
  slot: number | string,
  target_node: LGraphNode | NodeId | number | null,
  target_slot: number | string,
  afterRerouteId?: RerouteId,
  options?: { requestedId: LinkId },
): LLink | null {
  let targetIndex: number | null

  const { graph, outputs } = node
  if (!graph) {
    console.error(
      "Connect: Error, node doesn't belong to any graph. Nodes must be added first to a graph before connecting them.",
    )
    return null
  }

  const outputIndex =
    typeof slot === 'string' ? node.findOutputSlot(slot) : slot
  if (typeof slot === 'string') {
    if (outputIndex == -1) {
      if (LiteGraph.debug)
        console.error(`Connect: Error, no slot of name ${outputIndex}`)
      return null
    }
  } else if (outputIndex >= outputs.length) {
    if (LiteGraph.debug) console.error('Connect: Error, slot number not found')
    return null
  }

  const targetId =
    typeof target_node === 'number'
      ? toNodeId(target_node)
      : typeof target_node === 'string'
        ? target_node
        : null
  const targetNode =
    typeof target_node === 'object' ? target_node : graph.getNodeById(targetId)
  if (!targetNode) {
    if (!shouldReportMissingTarget(graph, String(targetId))) return null
    reportError(
      new Error(
        targetId === null
          ? 'Connect: target node is null'
          : `Connect: no node with id ${targetId} in this graph`,
      ),
      {
        errorType: 'error_connecting_node',
        surface: 'graph',
        context: { sourceNodeId: node.id, targetNodeId: targetId },
      },
    )
    return null
  }

  if (targetNode == node) return null

  if (typeof target_slot === 'string') {
    targetIndex = targetNode.findInputSlot(target_slot)
    if (targetIndex == -1) {
      if (LiteGraph.debug)
        console.error(`Connect: Error, no slot of name ${targetIndex}`)
      return null
    }
  } else if (target_slot === LiteGraph.EVENT) {
    if (LiteGraph.do_add_triggers_slots) {
      targetNode.changeMode(LGraphEventMode.ON_TRIGGER)
      targetIndex = targetNode.findInputSlot('onTrigger')
    } else {
      return null
    }
  } else if (typeof target_slot === 'number') {
    targetIndex = target_slot
  } else {
    targetIndex = 0
  }

  if (targetNode.onBeforeConnectInput) {
    const requestedIndex = targetNode.onBeforeConnectInput(
      targetIndex,
      target_slot,
    )
    targetIndex = typeof requestedIndex === 'number' ? requestedIndex : null
  }

  if (targetIndex === null || targetIndex >= targetNode.inputs.length) {
    if (LiteGraph.debug) console.error('Connect: Error, slot number not found')
    return null
  }

  const input = targetNode.inputs[targetIndex]
  const output = legacyArrayItem(outputs, outputIndex)

  if (!output) return null

  const replacesEventLink =
    output.type === LiteGraph.EVENT &&
    !LiteGraph.allow_multi_output_for_events &&
    outputHasLinks(graph, node.id, outputIndex)

  const link = node.connectSlots(output, targetNode, input, afterRerouteId, {
    ...options,
    beforeCommit: replacesEventLink
      ? () => {
          node.disconnectOutput(outputIndex)
        }
      : undefined,
  })
  return link ?? null
}

export function connectFloatingReroute(
  node: LGraphNode,
  pos: Point,
  slot: INodeInputSlot | INodeOutputSlot,
  afterRerouteId?: RerouteId,
): Reroute | undefined {
  const { graph, id } = node
  if (!graph) throw new NullGraphError()

  const inputIndex = node.inputs.indexOf(slot)
  const outputIndex = node.outputs.indexOf(slot)
  if (inputIndex === -1 && outputIndex === -1) {
    console.error('Invalid slot')
    return
  }

  const slotType = outputIndex === -1 ? 'input' : 'output'

  const reroute = graph.setReroute({
    pos,
    parentId: afterRerouteId,
    linkIds: [],
    floating: { slotType },
  })
  if (!reroute) return

  const parentReroute = graph.getReroute(afterRerouteId)
  const fromLastFloatingReroute = parentReroute?.floating?.slotType === 'output'

  if (afterRerouteId == null || !fromLastFloatingReroute) {
    const link = new LLink(
      toLinkId(-1),
      slot.type,
      outputIndex === -1 ? -1 : id,
      outputIndex,
      inputIndex === -1 ? -1 : id,
      inputIndex,
    )
    link.parentId = reroute.id
    graph.addFloatingLink(link)
    return reroute
  }

  const link = parentReroute.getFloatingLinks('output')?.[0]
  if (!link) throw new Error('[connectFloatingReroute] Floating link not found')

  link.parentId = reroute.id
  parentReroute.floating = undefined
  return reroute
}

export function connectSlots(
  graph: LGraph,
  outputNode: LGraphNode,
  output: INodeOutputSlot,
  inputNode: LGraphNode,
  input: INodeInputSlot,
  afterRerouteId: RerouteId | undefined,
  options?: ConnectSlotsOptions,
): LLink | null | undefined {
  if (nodesBeingRemoved.has(outputNode) || nodesBeingRemoved.has(inputNode))
    return null
  const link = allocateConnection(
    graph,
    outputNode,
    output,
    inputNode,
    input,
    afterRerouteId,
    options,
  )
  if (!link) return link
  const outputIndex = link.origin_slot
  const inputIndex = link.target_slot

  graph.beforeChange()
  try {
    if (
      options?.beforeCommit?.(link) === false ||
      !connectionStillValid(
        graph,
        outputNode,
        output,
        outputIndex,
        inputNode,
        input,
        inputIndex,
        link,
      )
    )
      return null

    link.type = connectionType(input, output)
    const replacingLink = inputLink(graph, inputNode.id, inputIndex)
    if (!replaceLinkTopology(graph, replacingLink, link)) return
    graph._addLink(link)

    if (replacingLink) {
      finalizeInputLinkRemoval(
        inputNode,
        input,
        inputIndex,
        replacingLink,
        true,
        afterRerouteId,
      )
      if (graph.getLink(link.id) !== link) return
    }

    anchorRerouteChain(graph, link)
    graph.incrementVersion()

    return notifyConnection(
      graph,
      outputNode,
      output,
      outputIndex,
      inputNode,
      input,
      inputIndex,
      link,
    )
  } finally {
    graph.afterChange()
  }
}

function acceptsConnection(
  outputNode: LGraphNode,
  output: INodeOutputSlot,
  outputIndex: number,
  inputNode: LGraphNode,
  input: INodeInputSlot,
  inputIndex: number,
): boolean {
  if (!LiteGraph.isValidConnection(output.type, input.type)) {
    outputNode.setDirtyCanvas(false, true)
    return false
  }
  if (
    inputNode.onConnectInput?.(
      inputIndex,
      output.type,
      output,
      outputNode,
      outputIndex,
    ) === false
  )
    return false
  return (
    outputNode.onConnectOutput?.(
      outputIndex,
      input.type,
      input,
      inputNode,
      inputIndex,
    ) !== false
  )
}

function allocateConnection(
  graph: LGraph,
  outputNode: LGraphNode,
  output: INodeOutputSlot,
  inputNode: LGraphNode,
  input: INodeInputSlot,
  afterRerouteId: RerouteId | undefined,
  options: ConnectSlotsOptions | undefined,
): LLink | null | undefined {
  const outputIndex = outputNode.outputs.indexOf(output)
  if (outputIndex === -1) {
    console.warn('connectSlots: output not found')
    return
  }
  const inputIndex = inputNode.inputs.indexOf(input)
  if (inputIndex === -1) {
    console.warn('connectSlots: input not found')
    return
  }
  if (
    !acceptsConnection(
      outputNode,
      output,
      outputIndex,
      inputNode,
      input,
      inputIndex,
    )
  )
    return null

  const requestedId = options?.requestedId
  if (requestedId !== undefined) {
    if (
      requestedId === toLinkId(-1) ||
      linkIdReservations(graph.rootGraph).has(requestedId)
    )
      return null
  }
  const type = connectionType(input, output)
  const reservedIds = linkIdReservations(graph.rootGraph)
  const linkId =
    requestedId ?? mintLinkId(graph.state, reservedIds, idMintModeFor(graph))
  return new LLink(
    linkId,
    type,
    outputNode.id,
    outputIndex,
    inputNode.id,
    inputIndex,
    afterRerouteId,
  )
}

function connectionType(input: INodeInputSlot, output: INodeOutputSlot) {
  const sharedType =
    input.type && output.type && commonType(input.type, output.type)
  return sharedType || input.type || output.type
}

function connectionStillValid(
  graph: LGraph,
  outputNode: LGraphNode,
  output: INodeOutputSlot,
  outputIndex: number,
  inputNode: LGraphNode,
  input: INodeInputSlot,
  inputIndex: number,
  link: LLink,
): boolean {
  return (
    !nodesBeingRemoved.has(outputNode) &&
    !nodesBeingRemoved.has(inputNode) &&
    outputNode.graph === graph &&
    inputNode.graph === graph &&
    link.origin_id === outputNode.id &&
    link.target_id === inputNode.id &&
    link.origin_slot === outputIndex &&
    link.target_slot === inputIndex &&
    link.id !== toLinkId(-1) &&
    LiteGraph.isValidConnection(output.type, input.type) &&
    outputNode.outputs[outputIndex] === output &&
    inputNode.inputs[inputIndex] === input &&
    !linkIdReservations(graph.rootGraph).has(link.id)
  )
}

function notifyConnection(
  graph: LGraph,
  outputNode: LGraphNode,
  output: INodeOutputSlot,
  outputIndex: number,
  inputNode: LGraphNode,
  input: INodeInputSlot,
  inputIndex: number,
  link: LLink,
): LLink | undefined {
  outputNode.onConnectionsChange?.(
    NodeSlotType.OUTPUT,
    outputIndex,
    true,
    link,
    output,
  )
  if (graph.getLink(link.id) !== link) return
  inputNode.onConnectionsChange?.(
    NodeSlotType.INPUT,
    inputIndex,
    true,
    link,
    input,
  )
  if (graph.getLink(link.id) !== link) return
  outputNode.setDirtyCanvas(false, true)
  return link
}

export function disconnectOutput(
  node: LGraphNode,
  slot: string | number,
  target_node?: LGraphNode,
): boolean {
  return disconnectOutputWithNotifications(node, slot, target_node, (notify) =>
    notify(),
  )
}

function disconnectOutputWithNotifications(
  node: LGraphNode,
  slot: string | number,
  target_node: LGraphNode | undefined,
  notify: (callback: () => void) => void,
): boolean {
  const index = resolveDisconnectSlot(node, slot, 'output')
  if (index === undefined) return false
  slot = index
  const output = legacyArrayItem(node.outputs, slot)
  if (!output) return false

  const removedFloating = !target_node && removeFloatingOutputLinks(node, slot)

  const graph = node.graph
  if (!graph) return false
  if (!outputHasLinks(graph, node.id, slot) && !removedFloating) return false

  const onlyTarget = resolveDisconnectTarget(graph, target_node)
  const disconnected = disconnectOutputLinks(
    graph,
    node,
    output,
    slot,
    onlyTarget,
    notify,
  )
  if (!disconnected && !removedFloating) return false

  node.setDirtyCanvas(false, true)
  return true
}

function resolveDisconnectSlot(
  node: LGraphNode,
  slot: string | number,
  direction: 'input' | 'output',
): number | undefined {
  if (typeof slot === 'string') {
    const index =
      direction === 'input'
        ? node.findInputSlot(slot)
        : node.findOutputSlot(slot)
    if (index !== -1) return index
    if (LiteGraph.debug)
      console.error(`Connect: Error, no slot of name ${index}`)
    return
  }
  const slots = direction === 'input' ? node.inputs : node.outputs
  if (slot >= slots.length) {
    if (LiteGraph.debug) console.error('Connect: Error, slot number not found')
    return
  }
  return slot
}

function removeFloatingOutputLinks(node: LGraphNode, slot: number): boolean {
  if (!node.graph) return false
  let removed = false
  for (const link of slotFloatingLinks(node.graph, 'output', node.id, slot)) {
    node.graph.removeFloatingLink(link)
    removed = true
  }
  return removed
}

function resolveDisconnectTarget(
  graph: LGraph,
  target: LGraphNode | undefined,
) {
  const resolved =
    typeof target === 'number' ? graph.getNodeById(target) : target
  if (target && !resolved) throw 'Target Node not found'
  return resolved
}

function disconnectOutputLinks(
  graph: LGraph,
  node: LGraphNode,
  output: INodeOutputSlot,
  outputIndex: number,
  onlyTarget: LGraphNode | null | undefined,
  notify: (callback: () => void) => void,
): boolean {
  let disconnected = false
  for (const link_info of outputLinks(graph, node.id, outputIndex)) {
    if (onlyTarget && link_info.target_id != onlyTarget.id) continue

    if (!disconnected && output instanceof NodeOutputSlot) {
      output._setLegacyLinksPresent(Boolean(onlyTarget))
    }
    disconnected = true
    disconnectOutputLink(graph, node, output, outputIndex, link_info, notify)
    if (onlyTarget) break
  }
  return disconnected
}

function disconnectOutputLink(
  graph: LGraph,
  node: LGraphNode,
  output: INodeOutputSlot,
  outputIndex: number,
  link: LLink,
  notify: (callback: () => void) => void,
): void {
  if (link.target_id === SUBGRAPH_OUTPUT_ID && isSubgraph(graph)) {
    const targetSlot = legacyArrayItem(graph.outputNode.slots, link.target_slot)
    if (targetSlot) {
      targetSlot.linkIds.length = 0
    } else {
      console.error('Missing subgraphOutput slot when disconnecting link')
    }
  }

  const target = graph.getNodeById(link.target_id)
  const input = target?.inputs[link.target_slot]
  link.disconnect(graph, 'input')
  graph.incrementVersion()
  if (target && input) {
    notify(() => {
      target.onConnectionsChange?.(
        NodeSlotType.INPUT,
        link.target_slot,
        false,
        link,
        input,
      )
    })
  }
  notify(() => {
    node.onConnectionsChange?.(
      NodeSlotType.OUTPUT,
      outputIndex,
      false,
      link,
      output,
    )
  })
}

export function disconnectInput(
  node: LGraphNode,
  slot: number | string,
  options: { keepReroutes?: boolean; keepFloatingReroute?: RerouteId },
): boolean {
  return disconnectInputWithNotifications(node, slot, options, (notify) =>
    notify(),
  )
}

function disconnectInputWithNotifications(
  node: LGraphNode,
  slot: number | string,
  {
    keepReroutes,
    keepFloatingReroute,
  }: { keepReroutes?: boolean; keepFloatingReroute?: RerouteId },
  notify: (callback: () => void) => void,
): boolean {
  const index = resolveDisconnectSlot(node, slot, 'input')
  if (index === undefined) return false
  slot = index
  const input = legacyArrayItem(node.inputs, slot)
  if (!input) {
    console.error('disconnectInput: input not found', slot, node.inputs)
    return false
  }

  const { graph } = node
  if (!graph) throw new NullGraphError()
  removeFloatingInputLinks(graph, node.id, slot, keepFloatingReroute)

  const linkId = inputLinkId(graph, node.id, slot)
  const link = linkId == null ? undefined : graph.links.get(linkId)
  if (link) {
    if (link.origin_id === SUBGRAPH_INPUT_ID && 'inputNode' in graph) {
      graph.inputNode._disconnectNodeInput(node, input, link)
      return true
    }
    if (
      !disconnectInputLink(graph, node, input, slot, link, keepReroutes, notify)
    )
      return false
  }

  node.setDirtyCanvas(false, true)
  return true
}

function removeFloatingInputLinks(
  graph: LGraph,
  nodeId: NodeId,
  slot: number,
  keepFloatingReroute: RerouteId | undefined,
): void {
  for (const link of slotFloatingLinks(graph, 'input', nodeId, slot)) {
    if (
      keepFloatingReroute !== undefined &&
      link.parentId === keepFloatingReroute
    )
      continue
    graph.removeFloatingLink(link)
  }
}

function disconnectInputLink(
  graph: LGraph,
  node: LGraphNode,
  input: INodeInputSlot,
  inputIndex: number,
  link: LLink,
  keepReroutes: boolean | undefined,
  notify: (callback: () => void) => void,
): boolean {
  const origin = graph.getNodeById(link.origin_id)
  if (!origin) {
    console.error('disconnectInput: output not found', link.origin_slot)
    return false
  }
  const output = legacyArrayItem(origin.outputs, link.origin_slot)
  if (!output) return false
  link.disconnect(graph, keepReroutes ? 'output' : undefined)
  graph.incrementVersion()
  notify(() => {
    node.onConnectionsChange?.(
      NodeSlotType.INPUT,
      inputIndex,
      false,
      link,
      input,
    )
  })
  notify(() => {
    origin.onConnectionsChange?.(
      NodeSlotType.OUTPUT,
      link.origin_slot,
      false,
      link,
      output,
    )
  })
  return true
}

export function disconnectNodeForRemoval(node: LGraphNode): unknown[] {
  const errors: unknown[] = []
  const attempt = (callback: () => void) => {
    try {
      callback()
    } catch (error) {
      errors.push(error)
    }
  }
  const { graph } = node
  if (!graph) return errors
  for (const slot of node.inputs.keys()) {
    if (!inputLink(graph, node.id, slot)) continue
    attempt(() => {
      disconnectInputWithNotifications(
        node,
        slot,
        { keepReroutes: true },
        attempt,
      )
    })
  }
  for (const slot of node.outputs.keys()) {
    if (!outputHasLinks(graph, node.id, slot)) continue
    attempt(() => {
      disconnectOutputWithNotifications(node, slot, undefined, attempt)
    })
  }
  return errors
}
