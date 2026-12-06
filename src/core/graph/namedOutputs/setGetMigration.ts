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
  return typeof value === 'string' ? value : ''
}

function consumers(graph: LGraph, node: LGraphNode): SlotRef[] {
  return outputLinks(graph, node.id, 0).flatMap((link) => {
    const target = graph.getNodeById(link.target_id)
    return target ? [{ node: target, slot: link.target_slot }] : []
  })
}

function uniqueSetter(
  setters: LGraphNode[],
  name: string
): LGraphNode | undefined {
  const matching = setters.filter((setter) => setGetName(setter) === name)
  return matching.length === 1 ? matching[0] : undefined
}

function sourceOf(
  graph: LGraph,
  setters: LGraphNode[],
  setter: LGraphNode,
  visited = new Set<LGraphNode>()
): SlotRef | undefined {
  const link = inputLink(graph, setter.id, 0)
  const origin = link && graph.getNodeById(link.origin_id)
  if (!link || !origin || visited.has(setter)) return undefined
  visited.add(setter)
  const upstream =
    origin.type === 'GetNode'
      ? uniqueSetter(setters, setGetName(origin))
      : origin.type === 'SetNode'
        ? origin
        : undefined
  if (upstream) return sourceOf(graph, setters, upstream, visited)
  return canHoldOutputName(origin) && !isSetGetNode(origin)
    ? { node: origin, slot: link.origin_slot }
    : undefined
}

function isSetGetNode(node: LGraphNode): boolean {
  return node.type === 'SetNode' || node.type === 'GetNode'
}

function pairsIn(graph: LGraph): SetGetPair[] {
  const named = (type: string) =>
    graph.nodes.filter((node) => node.type === type && setGetName(node))
  const setters = named('SetNode')
  const getters = named('GetNode')
  return setters.flatMap((setter): SetGetPair[] => {
    const name = setGetName(setter)
    const source =
      uniqueSetter(setters, name) && sourceOf(graph, setters, setter)
    if (!source) return []
    const own = getters.filter((getter) => setGetName(getter) === name)
    const pair = {
      name,
      source,
      removed: [setter, ...own],
      getters: own.flatMap((getter) => consumers(graph, getter)),
      passthrough: consumers(graph, setter)
    }
    return [...pair.getters, ...pair.passthrough].every((target) =>
      canFeed(source, target)
    )
      ? [pair]
      : []
  })
}

function canFeed(source: SlotRef, target: SlotRef): boolean {
  return source.node.canConnectTo(
    target.node,
    target.node.inputs[target.slot],
    source.node.outputs[source.slot]
  )
}

function connectPlain(source: SlotRef, target: SlotRef): void {
  source.node.connectSlots(
    source.node.outputs[source.slot],
    target.node,
    target.node.inputs[target.slot],
    undefined
  )
}

function isFedBy(graph: LGraph, source: SlotRef, target: SlotRef): boolean {
  const link = inputLink(graph, target.node.id, target.slot)
  return link?.origin_id === source.node.id && link.origin_slot === source.slot
}

function relinkPair(graph: LGraph, pair: SetGetPair): boolean {
  addName(graph, pair.source, pair.name)
  for (const target of pair.getters) {
    if (canHoldOutputName(target.node))
      connectGetter(graph, pair.source, target, pair.name)
    else connectPlain(pair.source, target)
  }
  for (const target of pair.passthrough) connectPlain(pair.source, target)
  return [...pair.getters, ...pair.passthrough].every((target) =>
    isFedBy(graph, pair.source, target)
  )
}

/**
 * Replaces each KJNodes SetNode/GetNode pair with its source output named after it and hidden links from that output, in every graph, as one undo step.
 * Set nodes without an input, names set twice in one graph, Get nodes with no Set node in their own graph, and pairs with a refused replacement link stay.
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
  let converted = 0
  mutateLink(host, () => {
    for (const { graph, pairs } of work) {
      const relinked = pairs.filter((pair) => relinkPair(graph, pair))
      for (const pair of relinked)
        for (const node of pair.removed) graph.remove(node)
      converted += relinked.length
    }
  })
  return converted > 0
}
