import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'
import { reportError } from '@comfyorg/telemetry/reportError'

import type { LLink } from './LLink'
import { LiteGraph } from './litegraphInstance'
import { outputHasLinks } from './node/slotLinks'
import { legacyArrayItem } from './utils/collections'

const reportedMissingTargets = new WeakMap<LGraph, Set<string>>()

function shouldReportMissingTarget(graph: LGraph, key: string): boolean {
  let seen = reportedMissingTargets.get(graph)
  if (!seen) reportedMissingTargets.set(graph, (seen = new Set()))
  if (seen.has(key)) return false
  seen.add(key)
  return true
}

export function connect(
  node: LGraphNode,
  slot: number | string,
  target_node: LGraphNode | NodeId | number | null,
  target_slot: number | string,
  afterRerouteId?: RerouteId,
  options?: { requestedId: LinkId }
): LLink | null {
  const { graph, outputs } = node
  if (!graph) {
    reportError(new Error('Connect: source node does not belong to a graph'), {
      errorType: 'error_connecting_node',
      surface: 'graph',
      context: {
        sourceNodeId: node.id,
        sourceNodeType: node.type,
        requestedOutputSlot: slot,
        targetNodeId:
          typeof target_node === 'object' ? target_node?.id : target_node,
        requestedInputSlot: target_slot
      }
    })
    return null
  }

  const outputIndex = resolveOutputIndex(node, slot, outputs)
  if (outputIndex === null) return null

  const targetNode = resolveTargetNode(graph, node, target_node)
  if (!targetNode) return null
  if (targetNode == node) return null

  const inputIndex = resolveInputIndex(targetNode, target_slot)
  if (inputIndex === null) return null

  const targetIndex = targetNode.onBeforeConnectInput
    ? targetNode.onBeforeConnectInput(inputIndex, target_slot)
    : inputIndex

  if (
    typeof targetIndex !== 'number' ||
    targetIndex >= targetNode.inputs.length
  ) {
    reportError(new Error('Connect: input slot unavailable'), {
      errorType: 'error_connecting_node',
      surface: 'graph',
      context: {
        graphId: graph.id,
        sourceNodeId: node.id,
        sourceNodeType: node.type,
        requestedOutputSlot: slot,
        targetNodeId: targetNode.id,
        targetNodeType: targetNode.type,
        requestedInputSlot: target_slot,
        resolvedInputIndex: targetIndex,
        inputCount: targetNode.inputs.length
      }
    })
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

function resolveOutputIndex(
  node: LGraphNode,
  slot: number | string,
  outputs: LGraphNode['outputs']
): number | null {
  const outputIndex =
    typeof slot === 'string' ? node.findOutputSlot(slot) : slot
  if (typeof slot === 'string') {
    if (outputIndex == -1) {
      reportError(new Error('Connect: output slot name not found'), {
        errorType: 'error_connecting_node',
        surface: 'graph',
        context: {
          graphId: node.graph?.id,
          sourceNodeId: node.id,
          sourceNodeType: node.type,
          requestedOutputSlot: slot,
          resolvedOutputIndex: outputIndex,
          outputCount: outputs.length
        }
      })
      return null
    }
  } else if (outputIndex >= outputs.length) {
    reportError(new Error('Connect: output slot index out of range'), {
      errorType: 'error_connecting_node',
      surface: 'graph',
      context: {
        graphId: node.graph?.id,
        sourceNodeId: node.id,
        sourceNodeType: node.type,
        requestedOutputSlot: slot,
        outputCount: outputs.length
      }
    })
    return null
  }
  return outputIndex
}

function resolveTargetNode(
  graph: LGraph,
  node: LGraphNode,
  target_node: LGraphNode | NodeId | number | null
): LGraphNode | null {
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
        context: {
          graphId: graph.id,
          sourceNodeId: node.id,
          sourceNodeType: node.type,
          targetNodeId: targetId
        }
      }
    )
    return null
  }
  return targetNode
}

function resolveInputIndex(
  targetNode: LGraphNode,
  target_slot: number | string
): number | null {
  let targetIndex: number | null

  if (typeof target_slot === 'string') {
    targetIndex = targetNode.findInputSlot(target_slot)
    if (targetIndex == -1) {
      reportError(new Error('Connect: input slot name not found'), {
        errorType: 'error_connecting_node',
        surface: 'graph',
        context: {
          graphId: targetNode.graph?.id,
          targetNodeId: targetNode.id,
          targetNodeType: targetNode.type,
          requestedInputSlot: target_slot,
          resolvedInputIndex: targetIndex,
          inputCount: targetNode.inputs.length
        }
      })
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

  return targetIndex
}
