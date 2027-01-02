import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { IBaseWidget, TWidgetValue } from '@comfyorg/graph-model/widgets'
import { reportError } from '@comfyorg/telemetry/reportError'

import { carryOutputName } from '@/core/graph/namedOutputs/namedOutputs'
import { growAutogrowInput } from '@/core/graph/widgets/dynamicWidgets'
import type { GraphRemoveOptions } from '@/lib/litegraph/src/LGraph'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LLink } from '@/lib/litegraph/src/LLink'
import { outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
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

function notifyConnected(
  node: LGraphNode | null,
  type: NodeSlotType,
  slot: number,
  link: LLink,
) {
  if (!node) return
  const slots = type === NodeSlotType.INPUT ? node.inputs : node.outputs
  try {
    node.onConnectionsChange?.(type, slot, true, link, slots[slot])
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_notifying_graph_rewrite',
    })
  }
}

function notifyPlacedLinks(graph: LGraph, placed: readonly PlacedLink[]) {
  for (const { rewired } of placed) {
    const { link } = rewired
    notifyConnected(
      graph.getNodeById(link.origin_id),
      NodeSlotType.OUTPUT,
      link.origin_slot,
      link,
    )
    notifyConnected(
      graph.getNodeById(link.target_id),
      NodeSlotType.INPUT,
      link.target_slot,
      link,
    )
  }
}

function addNodes(graph: LGraph, nodes: readonly LGraphNode[]): boolean {
  try {
    for (const node of nodes) graph.add(node)
    return true
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_adding_graph_rewrite_node',
    })
    return false
  }
}

function removePastThrowingCallbacks(
  graph: LGraph,
  node: LGraphNode,
  options: GraphRemoveOptions,
) {
  const linksBefore = graph.links.size
  try {
    graph.remove(node, options)
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_removing_graph_rewrite_node',
    })
  }
  const severedLink = graph.links.size < linksBefore
  if (node.graph === graph && severedLink)
    removePastThrowingCallbacks(graph, node, options)
}

function removeNodes(
  graph: LGraph,
  nodes: readonly LGraphNode[],
  options: GraphRemoveOptions = {},
) {
  for (const node of nodes) removePastThrowingCallbacks(graph, node, options)
}

function moveLinks(graph: LGraph, placed: readonly PlacedLink[]): boolean {
  const updates = endpointUpdates(graph, placed)
  const result =
    updates.length === placed.length
      ? useLinkStore().updateEndpoints(graphScopeOf(graph), updates)
      : undefined
  if (result?.ok) return true
  reportError(result?.error ?? 'missing link topology', {
    surface: 'graph',
    errorType: 'failure_applying_graph_rewrite',
  })
  return false
}

function addAndConnect(
  graph: LGraph,
  created: ReadonlyMap<string, LGraphNode>,
  placed: readonly PlacedLink[],
): boolean {
  const nodes = [...created.values()]
  if (addNodes(graph, nodes) && moveLinks(graph, placed)) return true
  removeNodes(
    graph,
    nodes.filter((node) => node.graph === graph),
    { force: true },
  )
  return false
}

function setWidget(widget: IBaseWidget, value: TWidgetValue): boolean {
  try {
    widget.value = value
    return true
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_setting_graph_rewrite_widget',
    })
    return false
  }
}

function setWidgets(
  rewrite: GraphRewrite,
  created: ReadonlyMap<string, LGraphNode>,
): boolean {
  return rewrite.add.every((spec) =>
    (created.get(spec.key)?.widgets ?? [])
      .filter((widget) => Object.hasOwn(spec.widgets, widget.name))
      .every((widget) => setWidget(widget, spec.widgets[widget.name])),
  )
}

/**
 * Applies a rewrite: adds its nodes, moves each kept link onto them, then removes the old nodes.
 * Returns false and leaves the graph unchanged when the rewrite no longer fits the graph, or a new node cannot be added or given its widget values.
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
  if (!setWidgets(rewrite, created)) return false

  const outputNameMoves = placed.flatMap(({ rewired, node, slot }) => {
    if (!('origin' in rewired)) return []
    const from = graph.getNodeById(rewired.link.origin_id)
    return from
      ? [
          {
            from: { node: from, slot: rewired.link.origin_slot },
            to: { node, slot },
            presentation: useLinkPresentationStore().getPresentation(
              graphScopeOf(graph),
              rewired.link.id,
            ),
          },
        ]
      : []
  })
  if (!addAndConnect(graph, created, placed)) return false
  for (const { from, to, presentation } of outputNameMoves)
    carryOutputName(graph, presentation, from, to)
  notifyPlacedLinks(graph, placed)
  removeNodes(graph, rewrite.remove)
  graph.incrementVersion()
  return true
}
