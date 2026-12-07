import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { TWidgetValue } from '@comfyorg/graph-model/widgets'
import { reportError } from '@comfyorg/telemetry/reportError'

import { growAutogrowInput } from '@/core/graph/widgets/dynamicWidgets'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LLink } from '@/lib/litegraph/src/LLink'
import { outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import type { EndpointUpdate } from '@/stores/linkStore'
import { useLinkStore } from '@/stores/linkStore'

interface RewriteNode {
  key: string
  type: string
  pos: readonly [number, number]
  widgets: Readonly<Record<string, TWidgetValue>>
}

/** A link kept across a rewrite: the end that sat on a removed node moves to an added node. */
export type RewiredLink =
  | { link: LLink; target: { key: string; input: string } }
  | { link: LLink; origin: { key: string; slot: number } }

/** The nodes a rewrite removes, the nodes that take their place, and where each kept link lands. */
export interface GraphRewrite {
  remove: readonly LGraphNode[]
  add: readonly RewriteNode[]
  rewire: readonly RewiredLink[]
}

interface PlacedLink {
  rewired: RewiredLink
  node: LGraphNode
  slot: number
}

function dropsOutgoingLink(graph: LGraph, rewrite: GraphRewrite): boolean {
  const removed = new Set(rewrite.remove)
  const kept = new Set(rewrite.rewire.map(({ link }) => link))
  return rewrite.remove
    .flatMap((node) =>
      node.outputs.flatMap((_, slot) => outputLinks(graph, node.id, slot)),
    )
    .some((link) => {
      const target = graph.getNodeById(link.target_id)
      return !(target && removed.has(target)) && !kept.has(link)
    })
}

function hasRoomFor(graph: LGraph, rewrite: GraphRewrite): boolean {
  return (
    graph.nodes.length + rewrite.add.length <= LiteGraph.MAX_NUMBER_OF_NODES
  )
}

function createNodes(
  rewrite: GraphRewrite,
): Map<string, LGraphNode> | undefined {
  const created = new Map<string, LGraphNode>()
  for (const spec of rewrite.add) {
    const node = LiteGraph.createNode(spec.type)
    if (!node) return undefined
    const widgetNames = new Set(node.widgets?.map((widget) => widget.name))
    if (Object.keys(spec.widgets).some((name) => !widgetNames.has(name)))
      return undefined
    node.pos = [spec.pos[0], spec.pos[1]]
    created.set(spec.key, node)
  }
  return created
}

function placeLinks(
  rewrite: GraphRewrite,
  created: ReadonlyMap<string, LGraphNode>,
): PlacedLink[] | undefined {
  for (const rewired of rewrite.rewire) {
    if (!('target' in rewired)) continue
    const node = created.get(rewired.target.key)
    if (node) growAutogrowInput(node, rewired.target.input)
  }
  const placed = rewrite.rewire.flatMap((rewired): PlacedLink[] => {
    if ('origin' in rewired) {
      const node = created.get(rewired.origin.key)
      return node?.outputs[rewired.origin.slot]
        ? [{ rewired, node, slot: rewired.origin.slot }]
        : []
    }
    const node = created.get(rewired.target.key)
    const slot =
      node?.inputs.findIndex((input) => input.name === rewired.target.input) ??
      -1
    return node && slot !== -1 ? [{ rewired, node, slot }] : []
  })
  return placed.length === rewrite.rewire.length ? placed : undefined
}

function endpointUpdates(
  graph: LGraph,
  placed: readonly PlacedLink[],
): EndpointUpdate[] {
  const linkStore = useLinkStore()
  const { rootGraphId } = graphScopeOf(graph)
  return placed.flatMap(({ rewired, node, slot }) => {
    const topology = linkStore.getTopology(rootGraphId, rewired.link.id)
    if (!topology) return []
    const patch =
      'target' in rewired
        ? { targetNodeId: node.id, targetSlot: slot }
        : { originNodeId: node.id, originSlot: slot }
    return [{ topology, patch }]
  })
}

function notifyConnected(graph: LGraph, placed: readonly PlacedLink[]) {
  for (const { rewired } of placed) {
    const { link } = rewired
    const source = graph.getNodeById(link.origin_id)
    const target = graph.getNodeById(link.target_id)
    try {
      source?.onConnectionsChange?.(
        NodeSlotType.OUTPUT,
        link.origin_slot,
        true,
        link,
        source.outputs[link.origin_slot],
      )
      target?.onConnectionsChange?.(
        NodeSlotType.INPUT,
        link.target_slot,
        true,
        link,
        target.inputs[link.target_slot],
      )
    } catch (error) {
      reportError(error, {
        surface: 'graph',
        errorType: 'failure_notifying_graph_rewrite',
      })
    }
  }
}

function addAndConnect(
  graph: LGraph,
  created: ReadonlyMap<string, LGraphNode>,
  placed: readonly PlacedLink[],
): boolean {
  for (const node of created.values()) graph.add(node)
  const updates = endpointUpdates(graph, placed)
  const result =
    updates.length === placed.length
      ? useLinkStore().updateEndpoints(graphScopeOf(graph), updates)
      : undefined
  if (result?.ok) return true
  for (const node of created.values()) graph.remove(node)
  reportError(result?.error ?? 'missing link topology', {
    surface: 'graph',
    errorType: 'failure_applying_graph_rewrite',
  })
  return false
}

function setWidgets(
  rewrite: GraphRewrite,
  created: ReadonlyMap<string, LGraphNode>,
) {
  for (const spec of rewrite.add) {
    const widgets = created.get(spec.key)?.widgets ?? []
    for (const widget of widgets)
      if (Object.hasOwn(spec.widgets, widget.name))
        widget.value = spec.widgets[widget.name]
  }
}

/**
 * Applies a rewrite: adds its nodes, moves each kept link onto them, then removes the old nodes.
 * Returns false and leaves the graph unchanged when the rewrite no longer fits the graph.
 */
export function applyGraphRewrite(
  graph: LGraph,
  rewrite: GraphRewrite,
): boolean {
  if (rewrite.remove.some((node) => node.graph !== graph)) return false
  if (dropsOutgoingLink(graph, rewrite)) return false
  if (!hasRoomFor(graph, rewrite)) return false
  const created = createNodes(rewrite)
  const placed = created && placeLinks(rewrite, created)
  if (!created || !placed) return false

  if (!addAndConnect(graph, created, placed)) return false
  setWidgets(rewrite, created)
  notifyConnected(graph, placed)
  for (const node of rewrite.remove) graph.remove(node)
  graph.incrementVersion()
  return true
}
