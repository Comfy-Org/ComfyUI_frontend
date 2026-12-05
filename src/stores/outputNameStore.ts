import { z } from 'zod'

import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { freeSuffixedName, widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

import { defineWidgetComponentStore } from './widgetComponentStore'

const outputNameText = z.string().trim().min(1)

/** Names given to output slots, kept in `properties.outputNames` keyed by output name: a unique `name` and the `label` users see. */
export const useOutputNameStore = defineWidgetComponentStore({
  id: 'outputName',
  wireKey: 'outputNames',
  schema: z.object({ name: outputNameText, label: outputNameText }),
  encode: ({ name, label }) => ({ name, label })
})

function outputKey(
  graph: Pick<LGraph, 'rootGraph'>,
  node: Pick<LGraphNode, 'id' | 'outputs'>,
  slot: number
): WidgetId | undefined {
  const name = outputNameKeys(node.outputs).at(slot)
  return name ? widgetId(graph.rootGraph.id, node.id, name) : undefined
}

function outputNameKeys(outputs: readonly { name: string }[]): string[] {
  const reserved = new Set(outputs.map(({ name }) => name))
  const used = new Set<string>()
  return outputs.map(({ name }) => {
    const key = used.has(name)
      ? freeSuffixedName(name, (c) => used.has(c) || reserved.has(c))
      : name
    used.add(key)
    return key
  })
}

function storedName(
  graph: Pick<LGraph, 'rootGraph'>,
  node: Pick<LGraphNode, 'id' | 'outputs'>,
  slot: number
): Readonly<{ name: string; label: string }> | undefined {
  const key = outputKey(graph, node, slot)
  return key ? useOutputNameStore().get(key) : undefined
}

/** The label of an output's name, which its hidden links and the picker show, if any. */
export function getOutputName(
  graph: Pick<LGraph, 'rootGraph' | 'getNodeById'>,
  nodeId: NodeId,
  slot: number
): string | undefined {
  const node = graph.getNodeById(nodeId)
  return node ? storedName(graph, node, slot)?.label : undefined
}

function sameTypeNamedOutputs(
  graph: Pick<LGraph, 'rootGraph' | 'nodes'>,
  node: LGraphNode,
  slot: number
): { node: LGraphNode; slot: number; name: string }[] {
  const type = String(node.outputs.at(slot)?.type)
  return [...new Set([...graph.nodes, node])].flatMap((other) =>
    other.outputs.flatMap((output, otherSlot) => {
      if (other === node && otherSlot === slot) return []
      if (String(output.type) !== type) return []
      const name = storedName(graph, other, otherSlot)?.name
      return name ? [{ node: other, slot: otherSlot, name }] : []
    })
  )
}

function namesTakenFor(
  graph: Pick<LGraph, 'rootGraph' | 'nodes'>,
  node: LGraphNode,
  slot: number
): string[] {
  return sameTypeNamedOutputs(graph, node, slot).map(({ name }) => name)
}

/** The other output of the same type that holds the name, if any. */
export function findOutputHoldingName(
  graph: Pick<LGraph, 'rootGraph' | 'nodes'>,
  node: LGraphNode,
  slot: number,
  name: string
): { node: LGraphNode; slot: number } | undefined {
  return sameTypeNamedOutputs(graph, node, slot).find(
    (holder) => holder.name === name
  )
}

/**
 * Labels an output and gives it a unique name, or clears both for a blank
 * label. A name another output of the same type holds gets the first free `#n` suffix.
 */
export function setStoredOutputName(
  graph: Pick<LGraph, 'rootGraph' | 'nodes'>,
  node: LGraphNode,
  slot: number,
  value: string | undefined
): void {
  const key = outputKey(graph, node, slot)
  if (!key) return
  const trimmed = value?.trim()
  if (!trimmed) {
    useOutputNameStore().set(key, undefined)
    return
  }
  useOutputNameStore().set(key, {
    name: uniqueOutputName(trimmed, namesTakenFor(graph, node, slot)),
    label: trimmed
  })
}

function uniqueOutputName(name: string, taken: readonly string[]): string {
  return taken.includes(name)
    ? freeSuffixedName(name, (candidate) => taken.includes(candidate))
    : name
}

/** Renames a node's outputs whose names another output of the same type in the graph already holds. */
export function claimOutputNames(
  graph: Pick<LGraph, 'rootGraph' | 'nodes'>,
  node: LGraphNode
): void {
  for (const slot of node.outputs.keys()) {
    const key = outputKey(graph, node, slot)
    const stored = storedName(graph, node, slot)
    if (!key || !stored) continue
    useOutputNameStore().set(key, {
      ...stored,
      name: uniqueOutputName(stored.name, namesTakenFor(graph, node, slot))
    })
  }
}

/** Moves an output's name to another output, which takes the first free `#n` when a same-type output already holds it. */
export function moveOutputName(
  graph: Pick<LGraph, 'rootGraph' | 'nodes'>,
  from: { node: LGraphNode; slot: number },
  to: { node: LGraphNode; slot: number }
): void {
  const stored = storedName(graph, from.node, from.slot)
  if (!stored) return
  setStoredOutputName(graph, from.node, from.slot, undefined)
  setStoredOutputName(graph, to.node, to.slot, stored.label)
}
