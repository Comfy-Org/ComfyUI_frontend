import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'

import { mutateLink } from '@/lib/litegraph/src/canvas/linkVisibility'
import type { LinkMutationHost } from '@/lib/litegraph/src/canvas/linkVisibility'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'

import { addName, canHoldOutputName, connectGetter } from './namedOutputs'
import type { SlotRef } from './namedOutputs'

interface SetGetPair {
  name: string
  source: SlotRef
  removed: LGraphNode[]
  getters: SlotRef[]
  passthrough: SlotRef[]
}

function setGetName(node: LGraphNode): string {
  const value =
    node.widgets?.[0]?.value ?? node.last_serialization?.widgets_values?.[0]
  return typeof value === 'string' ? value.trim() : ''
}

function consumers(graph: LGraph, node: LGraphNode): SlotRef[] {
  return outputLinks(graph, node.id, 0).flatMap((link) => {
    const target = graph.getNodeById(link.target_id)
    return target ? [{ node: target, slot: link.target_slot }] : []
  })
}

function pairsIn(graph: LGraph): SetGetPair[] {
  const named = (type: string) =>
    graph.nodes.filter((node) => node.type === type && setGetName(node))
  const setters = named('SetNode')
  const getters = named('GetNode')
  return setters.flatMap((setter): SetGetPair[] => {
    const name = setGetName(setter)
    if (setters.some((other) => other !== setter && setGetName(other) === name))
      return []
    const link = inputLink(graph, setter.id, 0)
    const origin = link && graph.getNodeById(link.origin_id)
    if (!link || !origin || !canHoldOutputName(origin)) return []
    const own = getters.filter((getter) => setGetName(getter) === name)
    return [
      {
        name,
        source: { node: origin, slot: link.origin_slot },
        removed: [setter, ...own],
        getters: own.flatMap((getter) => consumers(graph, getter)),
        passthrough: consumers(graph, setter)
      }
    ]
  })
}

function connectPlain(source: SlotRef, target: SlotRef): void {
  source.node.connectSlots(
    source.node.outputs[source.slot],
    target.node,
    target.node.inputs[target.slot],
    undefined
  )
}

function migratePair(graph: LGraph, pair: SetGetPair): void {
  for (const node of pair.removed) graph.remove(node)
  addName(graph, pair.source, pair.name)
  for (const target of pair.getters) {
    if (canHoldOutputName(target.node))
      connectGetter(graph, pair.source, target, pair.name)
    else connectPlain(pair.source, target)
  }
  for (const target of pair.passthrough) connectPlain(pair.source, target)
}

/**
 * Replaces each KJNodes SetNode/GetNode pair with its source output named after it and hidden links from that output, in every graph, as one undo step.
 * Set nodes without an input, names set twice in one graph, and Get nodes with no Set node in their own graph stay.
 */
export function convertSetGetNodesToNamedLinks(
  host: LinkMutationHost,
  root: LGraph
): boolean {
  const work = [root, ...root.subgraphs.values()].map((graph) => ({
    graph,
    pairs: pairsIn(graph)
  }))
  if (!work.some(({ pairs }) => pairs.length)) return false
  mutateLink(host, () => {
    for (const { graph, pairs } of work)
      for (const pair of pairs) migratePair(graph, pair)
  })
  return true
}
