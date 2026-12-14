import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { NodeProperty } from '@comfyorg/graph-model/nodeProperty'
import type { IBaseWidget, TWidgetValue } from '@comfyorg/graph-model/widgets'
import { reportError } from '@comfyorg/telemetry/reportError'

import { carryOutputName } from '@/core/graph/namedOutputs/namedOutputs'
import { growAutogrowInput } from '@/core/graph/widgets/dynamicWidgets'
import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import type { GraphRemoveOptions } from '@/lib/litegraph/src/LGraph'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LGraphEventMode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LLink } from '@/lib/litegraph/src/LLink'
import { slotFloatingLinks } from '@/lib/litegraph/src/LLink'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import type { EndpointUpdate } from '@/stores/linkStore'
import { useLinkStore } from '@/stores/linkStore'

interface RewriteNode {
  key: string
  type: string
  pos: readonly [number, number]
  widgets: Readonly<Record<string, TWidgetValue>>
  properties?: Readonly<Record<string, NodeProperty>>
}

/** An output of an added node, by name. */
export interface OutputEnd {
  key: string
  output: string
}

/** An input of an added node, by name. */
export interface InputEnd {
  key: string
  input: string
}

/** A link kept across a rewrite: the end that sat on a removed node moves to an added node. */
export type RewiredLink =
  | { link: LLink; target: InputEnd }
  | { link: LLink; origin: OutputEnd }

/** The nodes a rewrite removes, the nodes that take their place, the links it draws between them, and where each kept link lands. */
export interface GraphRewrite {
  remove: readonly LGraphNode[]
  add: readonly RewriteNode[]
  connect: readonly { origin: OutputEnd; target: InputEnd }[]
  rewire: readonly RewiredLink[]
}

interface PlacedConnection {
  origin: LGraphNode
  output: number
  target: LGraphNode
  input: number
}

export type RewriteBlocker =
  | 'bypassed'
  | 'locked'
  | 'floatingLink'
  | 'subgraphIO'
  | 'virtualSource'

function hasFloatingLink(graph: LGraph, node: LGraphNode): boolean {
  return (
    node.inputs.some(
      (_, slot) => slotFloatingLinks(graph, 'input', node.id, slot).length,
    ) ||
    node.outputs.some(
      (_, slot) => slotFloatingLinks(graph, 'output', node.id, slot).length,
    )
  )
}

/** Why a rewrite must leave `node` in place, or undefined when it may replace it. */
export function rewriteBlocker(
  graph: LGraph,
  node: LGraphNode,
): RewriteBlocker | undefined {
  if (node.mode !== LGraphEventMode.ALWAYS) return 'bypassed'
  if (node.removable === false || node.block_delete || node.ignore_remove)
    return 'locked'
  if (hasFloatingLink(graph, node)) return 'floatingLink'
  const inputs = node.inputs.flatMap(
    (_, slot) => inputLink(graph, node.id, slot) ?? [],
  )
  if (
    inputs.some((link) => link.origin_id === SUBGRAPH_INPUT_ID) ||
    node.outputs.some((_, slot) =>
      outputLinks(graph, node.id, slot).some(
        (link) => link.target_id === SUBGRAPH_OUTPUT_ID,
      ),
    )
  )
    return 'subgraphIO'
  if (inputs.some((link) => graph.getNodeById(link.origin_id)?.isVirtualNode))
    return 'virtualSource'
  return undefined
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
    Object.assign(node.properties, spec.properties)
    created.set(spec.key, node)
  }
  return created
}

function outputSlot(node: LGraphNode | undefined, name: string): number {
  return node?.outputs.findIndex((output) => output.name === name) ?? -1
}

function inputSlot(node: LGraphNode | undefined, name: string): number {
  return node?.inputs.findIndex((input) => input.name === name) ?? -1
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
    const node = created.get(
      'origin' in rewired ? rewired.origin.key : rewired.target.key,
    )
    const slot =
      'origin' in rewired
        ? outputSlot(node, rewired.origin.output)
        : inputSlot(node, rewired.target.input)
    return node && slot !== -1 ? [{ rewired, node, slot }] : []
  })
  return placed.length === rewrite.rewire.length ? placed : undefined
}

function placeConnections(
  rewrite: GraphRewrite,
  created: ReadonlyMap<string, LGraphNode>,
): PlacedConnection[] | undefined {
  const placed = rewrite.connect.flatMap(({ origin, target }) => {
    const originNode = created.get(origin.key)
    const targetNode = created.get(target.key)
    const output = outputSlot(originNode, origin.output)
    const input = inputSlot(targetNode, target.input)
    return originNode && targetNode && output !== -1 && input !== -1
      ? [{ origin: originNode, output, target: targetNode, input }]
      : []
  })
  return placed.length === rewrite.connect.length ? placed : undefined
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

function connectAddedNodes(connections: readonly PlacedConnection[]): boolean {
  try {
    if (
      connections.every(({ origin, output, target, input }) =>
        origin.connect(output, target, input),
      )
    )
      return true
    reportError('link refused', {
      surface: 'graph',
      errorType: 'failure_connecting_graph_rewrite_nodes',
    })
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_connecting_graph_rewrite_nodes',
    })
  }
  return false
}

function addAndConnect(
  graph: LGraph,
  created: ReadonlyMap<string, LGraphNode>,
  connections: readonly PlacedConnection[],
  placed: readonly PlacedLink[],
): boolean {
  const nodes = [...created.values()]
  if (
    addNodes(graph, nodes) &&
    connectAddedNodes(connections) &&
    moveLinks(graph, placed)
  )
    return true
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
 * Applies a rewrite: adds its nodes, links them to each other, moves each kept link onto them, then removes the old nodes.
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
  const connections = created && placeConnections(rewrite, created)
  if (!created || !placed || !connections) return false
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
  if (!addAndConnect(graph, created, connections, placed)) return false
  for (const { from, to, presentation } of outputNameMoves)
    carryOutputName(graph, presentation, from, to)
  notifyPlacedLinks(graph, placed)
  removeNodes(graph, rewrite.remove)
  graph.incrementVersion()
  return true
}
