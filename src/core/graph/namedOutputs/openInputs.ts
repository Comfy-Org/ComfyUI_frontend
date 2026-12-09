import type { LGraph } from '@comfyorg/graph-model/entityRegistry'
import { RenderShape } from '@comfyorg/graph-model/globalEnums'
import type { ISlotType } from '@comfyorg/graph-model/interfaces'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { reportError } from '@comfyorg/telemetry/reportError'

import { mutateLink } from '@/lib/litegraph/src/canvas/linkVisibility'
import type { LinkMutationHost } from '@/lib/litegraph/src/canvas/linkVisibility'
import { inputHasLink, inputLink } from '@/lib/litegraph/src/node/slotLinks'
import { parseSlotTypes } from '@/lib/litegraph/src/strings'

import { connectGetter, getOutputLabels } from './namedOutputs'
import type { SlotRef } from './namedOutputs'

function connectsDespiteNodeErrors(connect: () => unknown): boolean {
  try {
    return Boolean(connect())
  } catch (cause) {
    reportError(cause, {
      surface: 'graph',
      errorType: 'failure_connecting_open_input'
    })
    return false
  }
}

function isWildcard(type: ISlotType): boolean {
  return !type || parseSlotTypes(type).includes('*')
}

function isRequiredWithoutValue(input: INodeInputSlot): boolean {
  return (
    !input.widget &&
    input.shape !== RenderShape.HollowCircle &&
    !isWildcard(input.type)
  )
}

function upstreamNodeIds(graph: LGraph, start: NodeId): Set<NodeId> {
  const seen = new Set<NodeId>([start])
  const pending = [start]
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    const node = graph.getNodeById(id)
    for (const slot of node?.inputs.keys() ?? []) {
      const origin = inputLink(graph, id, slot)?.origin_id
      if (origin === undefined || seen.has(origin)) continue
      seen.add(origin)
      pending.push(origin)
    }
  }
  return seen
}

/** Required, unconnected inputs without a widget that `output` can feed, excluding any whose link would close a cycle. */
export function getOpenInputs(graph: LGraph, output: SlotRef): SlotRef[] {
  const outputSlot = output.node.outputs[output.slot]
  if (isWildcard(outputSlot.type)) return []
  const upstream = upstreamNodeIds(graph, output.node.id)
  return graph.nodes.flatMap((node) =>
    upstream.has(node.id)
      ? []
      : node.inputs.flatMap((input, slot) =>
          isRequiredWithoutValue(input) &&
          !inputHasLink(graph, node.id, slot) &&
          output.node.canConnectTo(node, input, outputSlot)
            ? [{ node, slot }]
            : []
        )
  )
}

/** Connects `output` to every open input as one undo step: getters of `label` from a named output, plain links otherwise. Counts the inputs offered and the ones the nodes accepted. */
export function connectToOpenInputs(
  host: LinkMutationHost,
  graph: LGraph,
  output: SlotRef,
  label = getOutputLabels(graph, output)[0]
): { offered: number; connected: number } {
  const targets = getOpenInputs(graph, output)
  if (!targets.length) return { offered: 0, connected: 0 }
  const outputSlot = output.node.outputs[output.slot]
  const connected = mutateLink(
    host,
    () =>
      targets.filter((input) =>
        connectsDespiteNodeErrors(() =>
          label
            ? connectGetter(graph, output, input, label)
            : output.node.connectSlots(
                outputSlot,
                input.node,
                input.node.inputs[input.slot],
                undefined
              )
        )
      ).length
  )
  return { offered: targets.length, connected }
}
