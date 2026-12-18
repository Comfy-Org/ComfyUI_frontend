import type {
  LGraph,
  LGraphNode,
  Reroute
} from '@comfyorg/graph-model/entityRegistry'
import {
  LGraphEventMode,
  NodeSlotType
} from '@comfyorg/graph-model/globalEnums'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import type {
  INodeInputSlot,
  INodeOutputSlot
} from '@comfyorg/graph-model/slots'
import { reportError } from '@comfyorg/telemetry/reportError'

import { SUBGRAPH_INPUT_ID, SUBGRAPH_OUTPUT_ID } from './constants'
import { idMintModeFor } from './docBoundGraphs'
import { linkIdReservations, mintLinkId } from './idAllocation'
import { NullGraphError } from './infrastructure/NullGraphError'
import { LLink, replaceLinkTopology, slotFloatingLinks } from './LLink'
import { linkAllowed } from './linkQuestion'
import { LiteGraph } from './litegraphInstance'
import { NodeOutputSlot } from './node/NodeOutputSlot'
import {
  finalizeInputLinkRemoval,
  inputLink,
  inputLinkId,
  outputHasLinks,
  outputLinks,
  slotStays
} from './node/slotLinks'
import { anchorRerouteChain } from './Reroute'
import { isSubgraph } from './subgraph/subgraphTypeGuards'
import { legacyArrayItem } from './utils/collections'
import { commonType } from './utils/type'

const reportedMissingTargets = new WeakMap<LGraph, Set<string>>()

function shouldReportMissingTarget(graph: LGraph, key: string): boolean {
  let seen = reportedMissingTargets.get(graph)
  if (!seen) reportedMissingTargets.set(graph, (seen = new Set()))
  if (seen.has(key)) return false
  seen.add(key)
  return true
}

export interface ConnectSlotsOptions {
  requestedId?: LinkId
  /** Runs once the connection is accepted, immediately before it commits. */
  beforeCommit?: () => void
}

export function connect(
  node: LGraphNode,
  slot: number | string,
  target_node: LGraphNode | NodeId | number | null,
  target_slot: number | string,
  afterRerouteId?: RerouteId,
  options?: { requestedId: LinkId }
): LLink | null {
  let targetIndex: number | null

  const { graph, outputs } = node
  if (!graph) {
    console.error(
      "Connect: Error, node doesn't belong to any graph. Nodes must be added first to a graph before connecting them."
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
          : `Connect: no node with id ${targetId} in this graph`
      ),
      {
        errorType: 'error_connecting_node',
        surface: 'graph',
        context: { sourceNodeId: node.id, targetNodeId: targetId }
      }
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
      target_slot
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
          graph.beforeChange()
          node.disconnectOutput(outputIndex)
        }
      : undefined
  })
  return link ?? null
}

export function connectFloatingReroute(
  node: LGraphNode,
  pos: Point,
  slot: INodeInputSlot | INodeOutputSlot,
  afterRerouteId?: RerouteId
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
    floating: { slotType }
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
      inputIndex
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
  options?: ConnectSlotsOptions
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

  if (!LiteGraph.isValidConnection(output.type, input.type)) {
    outputNode.setDirtyCanvas(false, true)
    return null
  }

  if (
    !linkAllowed(
      { node: outputNode, index: outputIndex, type: output.type },
      { node: inputNode, index: inputIndex, type: input.type }
    )
  )
    return null
  const outputStays = slotStays(graph, outputNode, 'outputs', outputIndex)
  const inputStays = slotStays(graph, inputNode, 'inputs', inputIndex)
  if (
    inputNode.onConnectInput?.(
      inputIndex,
      output.type,
      output,
      outputNode,
      outputIndex
    ) === false
  )
    return null
  if (
    outputNode.onConnectOutput?.(
      outputIndex,
      input.type,
      input,
      inputNode,
      inputIndex
    ) === false
  )
    return null
  if (!outputStays() || !inputStays()) return null

  const requestedId = options?.requestedId
  if (requestedId !== undefined) {
    if (
      requestedId === toLinkId(-1) ||
      linkIdReservations(graph.rootGraph).has(requestedId)
    )
      return null
  }

  if (options?.beforeCommit) {
    options.beforeCommit()
    // The callback may have removed either endpoint or changed a slot's type
    // in place, so re-check the live facts the earlier validation relied on.
    if (
      outputNode.graph !== graph ||
      inputNode.graph !== graph ||
      !LiteGraph.isValidConnection(output.type, input.type) ||
      outputNode.outputs[outputIndex] !== output ||
      inputNode.inputs[inputIndex] !== input
    ) {
      graph.afterChange()
      return null
    }
  }

  const replacingLink = inputLink(graph, inputNode.id, inputIndex)
  if (replacingLink) {
    graph.beforeChange()
  }

  const maybeCommonType =
    input.type && output.type && commonType(input.type, output.type)

  const reservedIds = linkIdReservations(graph.rootGraph)
  if (requestedId !== undefined && reservedIds.has(requestedId)) {
    if (replacingLink) graph.afterChange()
    return null
  }
  const linkId =
    requestedId ?? mintLinkId(graph.state, reservedIds, idMintModeFor(graph))

  const link = new LLink(
    linkId,
    maybeCommonType || input.type || output.type,
    outputNode.id,
    outputIndex,
    inputNode.id,
    inputIndex,
    afterRerouteId
  )

  if (!replaceLinkTopology(graph, replacingLink, link)) {
    if (replacingLink) graph.afterChange()
    return
  }
  graph._addLink(link)

  if (replacingLink) {
    finalizeInputLinkRemoval(
      inputNode,
      input,
      inputIndex,
      replacingLink,
      true,
      afterRerouteId
    )
    if (graph.getLink(link.id) !== link) {
      graph.afterChange()
      return
    }
  }

  anchorRerouteChain(graph, link)
  graph.incrementVersion()

  outputNode.onConnectionsChange?.(
    NodeSlotType.OUTPUT,
    outputIndex,
    true,
    link,
    output
  )
  if (graph.getLink(link.id) !== link) {
    graph.afterChange()
    return
  }

  inputNode.onConnectionsChange?.(
    NodeSlotType.INPUT,
    inputIndex,
    true,
    link,
    input
  )
  if (graph.getLink(link.id) !== link) {
    graph.afterChange()
    return
  }

  outputNode.setDirtyCanvas(false, true)
  graph.afterChange()

  return link
}

export function disconnectOutput(
  node: LGraphNode,
  slot: string | number,
  target_node?: LGraphNode
): boolean {
  if (typeof slot === 'string') {
    slot = node.findOutputSlot(slot)
    if (slot == -1) {
      if (LiteGraph.debug)
        console.error(`Connect: Error, no slot of name ${slot}`)
      return false
    }
  } else if (slot >= node.outputs.length) {
    if (LiteGraph.debug) console.error('Connect: Error, slot number not found')
    return false
  }

  const output = legacyArrayItem(node.outputs, slot)
  if (!output) return false

  let removedFloating = false
  if (!target_node && node.graph) {
    for (const link of slotFloatingLinks(node.graph, 'output', node.id, slot)) {
      node.graph.removeFloatingLink(link)
      removedFloating = true
    }
  }

  const graph = node.graph
  if (!graph) return false
  if (!outputHasLinks(graph, node.id, slot) && !removedFloating) return false

  const onlyTarget =
    typeof target_node === 'number'
      ? graph.getNodeById(target_node)
      : target_node
  if (target_node && !onlyTarget) throw 'Target Node not found'
  let disconnected = false
  for (const link_info of outputLinks(graph, node.id, slot)) {
    if (onlyTarget && link_info.target_id != onlyTarget.id) continue

    if (!disconnected && output instanceof NodeOutputSlot) {
      output._setLegacyLinksPresent(Boolean(onlyTarget))
    }
    disconnected = true

    if (link_info.target_id === SUBGRAPH_OUTPUT_ID && isSubgraph(graph)) {
      const targetSlot = legacyArrayItem(
        graph.outputNode.slots,
        link_info.target_slot
      )
      if (targetSlot) {
        targetSlot.linkIds.length = 0
      } else {
        console.error('Missing subgraphOutput slot when disconnecting link')
      }
    }

    const target = graph.getNodeById(link_info.target_id)
    const input = target?.inputs[link_info.target_slot]

    link_info.disconnect(graph, 'input')
    graph.incrementVersion()

    if (target && input) {
      target.onConnectionsChange?.(
        NodeSlotType.INPUT,
        link_info.target_slot,
        false,
        link_info,
        input
      )
    }
    node.onConnectionsChange?.(
      NodeSlotType.OUTPUT,
      slot,
      false,
      link_info,
      output
    )

    if (onlyTarget) break
  }

  if (!disconnected && !removedFloating) return false

  node.setDirtyCanvas(false, true)
  return true
}

export function disconnectInput(
  node: LGraphNode,
  slot: number | string,
  {
    keepReroutes,
    keepFloatingReroute
  }: { keepReroutes?: boolean; keepFloatingReroute?: RerouteId }
): boolean {
  if (typeof slot === 'string') {
    slot = node.findInputSlot(slot)
    if (slot == -1) {
      if (LiteGraph.debug)
        console.error(`Connect: Error, no slot of name ${slot}`)
      return false
    }
  } else if (slot >= node.inputs.length) {
    if (LiteGraph.debug) {
      console.error('Connect: Error, slot number not found')
    }
    return false
  }

  const input = legacyArrayItem(node.inputs, slot)
  if (!input) {
    console.error('disconnectInput: input not found', slot, node.inputs)
    return false
  }

  const { graph } = node
  if (!graph) throw new NullGraphError()

  for (const link of slotFloatingLinks(graph, 'input', node.id, slot)) {
    if (
      keepFloatingReroute !== undefined &&
      link.parentId === keepFloatingReroute
    )
      continue
    graph.removeFloatingLink(link)
  }

  const link_id = inputLinkId(graph, node.id, slot) ?? null
  if (link_id !== null) {
    const link_info = graph.links.get(link_id)
    if (link_info) {
      if (link_info.origin_id === SUBGRAPH_INPUT_ID && 'inputNode' in graph) {
        graph.inputNode._disconnectNodeInput(node, input, link_info)
        return true
      }

      const target_node = graph.getNodeById(link_info.origin_id)
      if (!target_node) {
        console.error(
          'disconnectInput: output not found',
          link_info.origin_slot
        )
        return false
      }

      const output = legacyArrayItem(target_node.outputs, link_info.origin_slot)
      if (!output) {
        return false
      }

      link_info.disconnect(graph, keepReroutes ? 'output' : undefined)
      graph.incrementVersion()

      node.onConnectionsChange?.(
        NodeSlotType.INPUT,
        slot,
        false,
        link_info,
        input
      )
      target_node.onConnectionsChange?.(
        NodeSlotType.OUTPUT,
        link_info.origin_slot,
        false,
        link_info,
        output
      )
    }
  }

  node.setDirtyCanvas(false, true)
  return true
}
