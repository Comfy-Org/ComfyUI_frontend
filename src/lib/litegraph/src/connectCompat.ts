import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'

import { refuseConnection } from './connectionDiagnostics'
import { LiteGraph } from './litegraphInstance'
import type { LLink } from './LLink'
import { outputHasLinks } from './node/slotLinks'
import { legacyArrayItem } from './utils/collections'

const reportedMissingTargets = new WeakMap<LGraph, Set<string>>()
const reportedDetachedSources = new WeakSet<LGraphNode>()

function diagnosticSlot(value: unknown): number | string {
  if (typeof value === 'string') return value.slice(0, 256)
  if (typeof value === 'number') return value
  return value === null ? '[null]' : `[${typeof value}]`
}

function shouldReportMissingTarget(graph: LGraph, key: string): boolean {
  let seen = reportedMissingTargets.get(graph)
  if (!seen) reportedMissingTargets.set(graph, (seen = new Set()))
  if (seen.has(key)) return false
  seen.add(key)
  return true
}

export function connect(
  sourceNode: LGraphNode,
  outputSlot: number | string,
  target: LGraphNode | NodeId | number | null,
  inputSlot: number | string,
  afterRerouteId?: RerouteId,
  options?: { requestedId: LinkId },
): LLink | null {
  const { graph, outputs } = sourceNode
  if (!graph) {
    return refuseDetachedSource(sourceNode, outputSlot, target, inputSlot)
  }

  const outputIndex = resolveOutputIndex(sourceNode, outputSlot, outputs, graph)
  if (outputIndex === null) return null

  const targetNode = resolveTargetNode(graph, sourceNode, target)
  if (!targetNode || targetNode === sourceNode) return null

  const inputIndex = resolveInputIndex(targetNode, inputSlot, graph)
  if (inputIndex === null) return null

  const targetIndex = targetNode.onBeforeConnectInput
    ? targetNode.onBeforeConnectInput(inputIndex, inputSlot)
    : inputIndex

  if (typeof targetIndex !== 'number') return null

  const input =
    Number.isInteger(targetIndex) && targetIndex >= 0
      ? legacyArrayItem(targetNode.inputs, targetIndex)
      : undefined

  if (!input) {
    return refuseConnection(
      'Connect: input slot unavailable',
      {
        graphId: graph.id,
        sourceNodeId: sourceNode.id,
        sourceNodeType: sourceNode.type,
        requestedOutputSlot: diagnosticSlot(outputSlot),
        targetNodeId: targetNode.id,
        targetNodeType: targetNode.type,
        requestedInputSlot: diagnosticSlot(inputSlot),
        resolvedInputIndex: targetIndex,
        inputCount: targetNode.inputs.length,
      },
      graph,
    )
  }

  const output = legacyArrayItem(outputs, outputIndex)

  if (!output) {
    return refuseConnection(
      'Connect: output slot unavailable',
      {
        graphId: graph.id,
        sourceNodeId: sourceNode.id,
        sourceNodeType: sourceNode.type,
        targetNodeId: targetNode.id,
        targetNodeType: targetNode.type,
        requestedOutputSlot: diagnosticSlot(outputSlot),
        resolvedOutputIndex: outputIndex,
        outputCount: outputs.length,
      },
      graph,
    )
  }

  const replacesEventLink =
    output.type === LiteGraph.EVENT &&
    !LiteGraph.allow_multi_output_for_events &&
    outputHasLinks(graph, sourceNode.id, outputIndex)

  const link = sourceNode.connectSlots(
    output,
    targetNode,
    input,
    afterRerouteId,
    {
      ...options,
      beforeCommit: replacesEventLink
        ? () => {
            graph.beforeChange()
            sourceNode.disconnectOutput(outputIndex)
          }
        : undefined,
    },
  )
  return link ?? null
}

function refuseDetachedSource(
  sourceNode: LGraphNode,
  outputSlot: number | string,
  target: LGraphNode | NodeId | number | null,
  inputSlot: number | string,
): null {
  if (reportedDetachedSources.has(sourceNode)) return null
  reportedDetachedSources.add(sourceNode)
  return refuseConnection('Connect: source node does not belong to a graph', {
    sourceNodeId: sourceNode.id,
    sourceNodeType: sourceNode.type,
    requestedOutputSlot: diagnosticSlot(outputSlot),
    targetNodeId: typeof target === 'object' ? target?.id : target,
    requestedInputSlot: diagnosticSlot(inputSlot),
  })
}

function resolveOutputIndex(
  sourceNode: LGraphNode,
  outputSlot: number | string,
  outputs: LGraphNode['outputs'],
  graph: LGraph,
): number | null {
  const outputIndex =
    typeof outputSlot === 'string'
      ? sourceNode.findOutputSlot(outputSlot)
      : outputSlot
  if (
    Number.isInteger(outputIndex) &&
    outputIndex >= 0 &&
    outputIndex < outputs.length
  )
    return outputIndex

  return refuseConnection(
    typeof outputSlot === 'string'
      ? 'Connect: output slot name not found'
      : 'Connect: output slot index out of range',
    {
      graphId: graph.id,
      sourceNodeId: sourceNode.id,
      sourceNodeType: sourceNode.type,
      requestedOutputSlot: diagnosticSlot(outputSlot),
      resolvedOutputIndex: diagnosticSlot(outputIndex),
      outputCount: outputs.length,
    },
    graph,
  )
}

function resolveTargetNode(
  graph: LGraph,
  sourceNode: LGraphNode,
  target: LGraphNode | NodeId | number | null,
): LGraphNode | null {
  if (target !== null && typeof target === 'object') return target

  const targetId =
    typeof target === 'string'
      ? target
      : typeof target === 'number'
        ? toNodeId(target)
        : null
  const targetNode = targetId === null ? null : graph.getNodeById(targetId)
  if (targetNode) return targetNode
  if (!shouldReportMissingTarget(graph, String(targetId))) return null

  return refuseConnection(
    targetId === null
      ? 'Connect: target node is null'
      : `Connect: no node with id ${targetId} in this graph`,
    {
      graphId: graph.id,
      sourceNodeId: sourceNode.id,
      sourceNodeType: sourceNode.type,
      targetNodeId: targetId,
    },
  )
}

function resolveInputIndex(
  targetNode: LGraphNode,
  inputSlot: number | string,
  graph: LGraph,
): number | null {
  if (typeof inputSlot === 'string') {
    const inputIndex = targetNode.findInputSlot(inputSlot)
    if (inputIndex === -1) {
      return refuseConnection(
        'Connect: input slot name not found',
        {
          graphId: graph.id,
          targetGraphId: targetNode.graph?.id,
          targetNodeId: targetNode.id,
          targetNodeType: targetNode.type,
          requestedInputSlot: diagnosticSlot(inputSlot),
          resolvedInputIndex: inputIndex,
          inputCount: targetNode.inputs.length,
        },
        graph,
      )
    }
    return inputIndex
  }

  if (inputSlot === LiteGraph.EVENT) {
    if (!LiteGraph.do_add_triggers_slots) return null
    targetNode.changeMode(LGraphEventMode.ON_TRIGGER)
    return targetNode.findInputSlot('onTrigger')
  }

  return typeof inputSlot === 'number' ? inputSlot : 0
}
