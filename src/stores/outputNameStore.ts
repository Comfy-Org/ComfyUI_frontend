import { z } from 'zod'

import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { nextUniqueName } from '@/lib/litegraph/src/strings'
import type { UUID } from '@/utils/uuid'

import { defineWidgetComponentStore } from './widgetComponentStore'

/** Names given to output slots, kept in `properties.outputNames` keyed by output name. */
export const useOutputNameStore = defineWidgetComponentStore({
  id: 'outputName',
  wireKey: 'outputNames',
  schema: z
    .string()
    .trim()
    .min(1)
    .transform((name) => ({ name })),
  encode: ({ name }) => name
})

/** The component key of an output slot. */
export function outputNameId(
  rootGraphId: UUID,
  nodeId: NodeId,
  outputName: string
): WidgetId {
  return widgetId(rootGraphId, nodeId, outputName)
}

function storedName(
  graph: Pick<LGraph, 'rootGraph'>,
  node: Pick<LGraphNode, 'id' | 'outputs'>,
  slot: number
): string | undefined {
  const output = node.outputs.at(slot)
  if (!output) return
  return useOutputNameStore().get(
    outputNameId(graph.rootGraph.id, node.id, output.name)
  )?.name
}

/** The name stored for an output, if any. */
export function getStoredOutputName(
  graph: Pick<LGraph, 'rootGraph' | 'getNodeById'>,
  nodeId: NodeId,
  slot: number
): string | undefined {
  const node = graph.getNodeById(nodeId)
  return node ? storedName(graph, node, slot) : undefined
}

function namesTakenFor(
  graph: Pick<LGraph, 'rootGraph' | 'nodes'>,
  node: LGraphNode,
  slot: number
): string[] {
  const type = String(node.outputs.at(slot)?.type)
  return [...new Set([...graph.nodes, node])].flatMap((other) =>
    other.outputs.flatMap((output, otherSlot) => {
      if (other === node && otherSlot === slot) return []
      if (String(output.type) !== type) return []
      const name = storedName(graph, other, otherSlot)
      return name ? [name] : []
    })
  )
}

/**
 * Names an output, or clears it for a blank name. A name another output of the
 * same type already holds gets a numeric suffix. Returns the stored name.
 */
export function setStoredOutputName(
  graph: Pick<LGraph, 'rootGraph' | 'nodes'>,
  node: LGraphNode,
  slot: number,
  value: string | undefined
): string | undefined {
  const output = node.outputs.at(slot)
  if (!output) return
  const trimmed = value?.trim()
  const name = trimmed
    ? nextUniqueName(trimmed, namesTakenFor(graph, node, slot))
    : undefined
  useOutputNameStore().set(
    outputNameId(graph.rootGraph.id, node.id, output.name),
    name === undefined ? undefined : { name }
  )
  return name
}

/** Renames a node's outputs whose names another output of the same type in the graph already holds. */
export function claimOutputNames(
  graph: Pick<LGraph, 'rootGraph' | 'nodes'>,
  node: LGraphNode
): void {
  for (const slot of node.outputs.keys()) {
    const name = storedName(graph, node, slot)
    if (name) setStoredOutputName(graph, node, slot, name)
  }
}
