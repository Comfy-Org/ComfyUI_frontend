import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { NodeProperty } from '@comfyorg/graph-model/nodeProperty'
import type {
  INodeInputSlot,
  INodeOutputSlot,
} from '@comfyorg/graph-model/slots'
import type { IBaseWidget, TWidgetValue } from '@comfyorg/graph-model/widgets'
import { reportError } from '@comfyorg/telemetry/reportError'

import { carryOutputName } from '@/core/graph/namedOutputs/namedOutputs'
import {
  commitNodeReplacement,
  prepareNodeReplacement,
} from '@/core/graph/nodeShell/nodeShellLifecycle'
import { growAutogrowInput } from '@/core/graph/widgets/dynamicWidgets'
import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import type { GraphRemoveOptions } from '@/lib/litegraph/src/LGraph'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LGraphEventMode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LLink } from '@/lib/litegraph/src/LLink'
import { overlapBounding } from '@/lib/litegraph/src/measure'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import type { EndpointUpdate } from '@/stores/linkStore'
import { useLinkStore } from '@/stores/linkStore'

export interface RewriteNode {
  type: string
  replaces?: LGraphNode
  pos?: readonly [number, number]
  widgets: Readonly<Record<string, TWidgetValue>>
  properties?: Readonly<Record<string, NodeProperty>>
}

export type OutputEnd = ExistingOutput | { node: RewriteNode; output: string }

export type InputEnd = ExistingInput | { node: RewriteNode; input: string }

export interface ExistingInput {
  node: LGraphNode
  slot: INodeInputSlot
}

interface ExistingOutput {
  node: LGraphNode
  slot: INodeOutputSlot
}

interface RetainedLink {
  link: LLink
  from: OutputEnd
  to: InputEnd
}

export interface GraphRewrite {
  remove: readonly LGraphNode[]
  nodes: readonly RewriteNode[]
  inputs?: readonly { from: ExistingInput; to: InputEnd | null }[]
  outputs?: readonly { from: ExistingOutput; to: OutputEnd }[]
  connect?: readonly { from: OutputEnd; to: InputEnd }[]
}

interface CompiledRewrite {
  remove: readonly LGraphNode[]
  nodes: readonly RewriteNode[]
  connect: readonly { from: OutputEnd; to: InputEnd }[]
  outputs: NonNullable<GraphRewrite['outputs']>
  rewire: readonly RetainedLink[]
  links: ReadonlySet<LLink>
}

interface PlacedConnection {
  origin: LGraphNode
  output: INodeOutputSlot
  target: LGraphNode
  input: INodeInputSlot
}

interface PlacedLink extends PlacedConnection {
  link: LLink
}

export type RewriteBlocker =
  | 'bypassed'
  | 'locked'
  | 'floatingLink'
  | 'subgraphIO'
  | 'virtualSource'

function hasFloatingLink(graph: LGraph, node: LGraphNode): boolean {
  for (const link of graph.floatingLinks.values()) {
    if (link.origin_id === node.id || link.target_id === node.id) return true
  }
  return false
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

function boundaryMap<Slot, End>(
  routes: readonly { from: { node: LGraphNode; slot: Slot }; to: End }[],
  removed: ReadonlySet<LGraphNode>,
  slots: (node: LGraphNode) => readonly Slot[],
) {
  const mapped = new Map<Slot, End>()
  for (const { from, to } of routes) {
    if (
      !removed.has(from.node) ||
      !slots(from.node).includes(from.slot) ||
      mapped.has(from.slot)
    )
      return undefined
    mapped.set(from.slot, to)
  }
  return mapped
}

function compileLink(
  graph: LGraph,
  link: LLink,
  removed: ReadonlySet<LGraphNode>,
  maps: {
    inputs: ReadonlyMap<INodeInputSlot, InputEnd | null>
    outputs: ReadonlyMap<INodeOutputSlot, OutputEnd>
  },
): RetainedLink[] | undefined {
  const origin = graph.getNodeById(link.origin_id)
  const target = graph.getNodeById(link.target_id)
  if (!origin || !target) return undefined
  const from = removed.has(origin)
    ? maps.outputs.get(origin.outputs[link.origin_slot])
    : { node: origin, slot: origin.outputs[link.origin_slot] }
  const to = removed.has(target)
    ? maps.inputs.get(target.inputs[link.target_slot])
    : { node: target, slot: target.inputs[link.target_slot] }
  if (to === null) return []
  if (to === undefined) return removed.has(origin) ? [] : undefined
  if (!from) return undefined
  return [{ link, from, to }]
}

function removedNodes(graph: LGraph, rewrite: GraphRewrite) {
  const replaced = rewrite.nodes.flatMap((node) => node.replaces ?? [])
  if (
    (replaced.length > 0 &&
      (rewrite.nodes.length !== 1 ||
        rewrite.remove.length > 0 ||
        rewrite.connect?.length)) ||
    replaced.some(
      (node) => node.graph !== graph || rewrite.remove.includes(node),
    )
  )
    return undefined
  return new Set([...rewrite.remove, ...replaced])
}

function compileRewrite(
  graph: LGraph,
  rewrite: GraphRewrite,
): CompiledRewrite | undefined {
  const { inputs: inputRoutes = [], outputs: outputRoutes = [] } = rewrite
  const removed = removedNodes(graph, rewrite)
  if (!removed) return undefined
  const inputs = boundaryMap(inputRoutes, removed, (node) => node.inputs)
  const outputs = boundaryMap(outputRoutes, removed, (node) => node.outputs)
  if (!inputs || !outputs) return undefined
  const links = connectedLinks(graph, removed)
  const rewire: RetainedLink[] = []
  for (const link of links) {
    const compiled = compileLink(graph, link, removed, { inputs, outputs })
    if (!compiled) return undefined
    rewire.push(...compiled)
  }
  if (
    rewrite.nodes.some((node) => node.replaces) &&
    rewire.length !== links.size
  )
    return undefined
  return {
    remove: [...removed],
    nodes: rewrite.nodes,
    connect: rewrite.connect ?? [],
    outputs: outputRoutes,
    rewire,
    links,
  }
}

function connectedLinks(
  graph: LGraph,
  nodes: Iterable<LGraphNode>,
): Set<LLink> {
  return new Set(
    [...nodes].flatMap((node) => [
      ...node.inputs.flatMap(
        (_, slot) => inputLink(graph, node.id, slot) ?? [],
      ),
      ...node.outputs.flatMap((_, slot) => outputLinks(graph, node.id, slot)),
    ]),
  )
}

function hasRoomFor(graph: LGraph, rewrite: CompiledRewrite): boolean {
  return (
    graph.nodes.length +
      rewrite.nodes.filter((node) => !node.replaces).length <=
    LiteGraph.MAX_NUMBER_OF_NODES
  )
}

function createNodes(
  graph: LGraph,
  rewrite: CompiledRewrite,
): Map<RewriteNode, LGraphNode> | undefined {
  const created = new Map<RewriteNode, LGraphNode>()
  for (const spec of rewrite.nodes) {
    if (created.has(spec)) return undefined
    const node = LiteGraph.createNode(
      spec.type,
      undefined,
      spec.replaces ? { targetGraph: graph } : undefined,
    )
    if (!node) return undefined
    const widgetNames = new Set(node.widgets?.map((widget) => widget.name))
    if (Object.keys(spec.widgets).some((name) => !widgetNames.has(name)))
      return undefined
    if (!spec.replaces) Object.assign(node.properties, spec.properties)
    created.set(spec, node)
  }
  return created
}

function namedSlot<Slot extends { name: string }>(
  slots: readonly Slot[],
  name: string,
): Slot | undefined {
  const matches = slots.filter((slot) => slot.name === name)
  return matches.length === 1 ? matches[0] : undefined
}

function placeLinks(
  graph: LGraph,
  rewrite: CompiledRewrite,
  created: ReadonlyMap<RewriteNode, LGraphNode>,
): PlacedLink[] | undefined {
  const placed = rewrite.rewire.flatMap(({ link, from, to }): PlacedLink[] => {
    const origin = resolveOutput(graph, rewrite, created, from)
    const target = resolveInput(graph, rewrite, created, to)
    return origin && target
      ? [
          {
            link,
            origin: origin.node,
            output: origin.slot,
            target: target.node,
            input: target.slot,
          },
        ]
      : []
  })
  return placed.length === rewrite.rewire.length ? placed : undefined
}

function nodeBelongsToGraph(graph: LGraph, node: LGraphNode): boolean {
  return node.graph === graph && graph.getNodeById(node.id) === node
}

function resolveInput(
  graph: LGraph,
  rewrite: CompiledRewrite,
  created: ReadonlyMap<RewriteNode, LGraphNode>,
  end: InputEnd,
): ExistingInput | undefined {
  if ('slot' in end) {
    return nodeBelongsToGraph(graph, end.node) &&
      !rewrite.remove.includes(end.node) &&
      end.node.inputs.includes(end.slot)
      ? end
      : undefined
  }
  const node = created.get(end.node)
  if (!node) return undefined
  growAutogrowInput(node, end.input)
  const slot = namedSlot(node.inputs, end.input)
  return slot ? { node, slot } : undefined
}

function resolveOutput(
  graph: LGraph,
  rewrite: CompiledRewrite,
  created: ReadonlyMap<RewriteNode, LGraphNode>,
  end: OutputEnd,
): ExistingOutput | undefined {
  if ('slot' in end) {
    return nodeBelongsToGraph(graph, end.node) &&
      !rewrite.remove.includes(end.node) &&
      end.node.outputs.includes(end.slot)
      ? end
      : undefined
  }
  const node = created.get(end.node)
  if (!node) return undefined
  const slot = namedSlot(node.outputs, end.output)
  return slot ? { node, slot } : undefined
}

function placeConnections(
  graph: LGraph,
  rewrite: CompiledRewrite,
  created: ReadonlyMap<RewriteNode, LGraphNode>,
): PlacedConnection[] | undefined {
  const placed = rewrite.connect.flatMap(({ from, to }) => {
    const origin = resolveOutput(graph, rewrite, created, from)
    const target = resolveInput(graph, rewrite, created, to)
    return origin && target
      ? [
          {
            origin: origin.node,
            output: origin.slot,
            target: target.node,
            input: target.slot,
          },
        ]
      : []
  })
  const destinations = new Set<INodeInputSlot>()
  for (const { target, input } of placed) {
    if (
      destinations.has(input) ||
      (target.graph === graph &&
        inputLink(graph, target.id, target.inputs.indexOf(input)))
    )
      return undefined
    destinations.add(input)
  }
  return placed.length === rewrite.connect.length ? placed : undefined
}

function endpointUpdates(
  graph: LGraph,
  placed: readonly PlacedLink[],
): EndpointUpdate[] {
  const linkStore = useLinkStore()
  const { rootGraphId } = graphScopeOf(graph)
  const updates: EndpointUpdate[] = []
  for (const { link, origin, output, target, input } of placed) {
    const topology = linkStore.getTopology(rootGraphId, link.id)
    if (!topology) return []
    updates.push({
      topology,
      patch: {
        originNodeId: origin.id,
        originSlot: origin.outputs.indexOf(output),
        targetNodeId: target.id,
        targetSlot: target.inputs.indexOf(input),
      },
    })
  }
  return updates
}

function notifyConnection(
  node: LGraphNode | null,
  type: NodeSlotType,
  slot: number,
  link: LLink,
  connected: boolean,
) {
  if (!node) return
  const slots = type === NodeSlotType.INPUT ? node.inputs : node.outputs
  try {
    node.onConnectionsChange?.(type, slot, connected, link, slots[slot])
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_notifying_graph_rewrite',
    })
  }
}

function notifyPlacedLinks(
  graph: LGraph,
  placed: readonly PlacedLink[],
  notifiedInput?: LGraphNode,
) {
  for (const connection of placed) {
    const { link, origin, target } = connection
    if (!isLiveConnection(graph, connection, link)) continue
    notifyConnection(origin, NodeSlotType.OUTPUT, link.origin_slot, link, true)
    if (target !== notifiedInput && isLiveConnection(graph, connection, link))
      notifyConnection(target, NodeSlotType.INPUT, link.target_slot, link, true)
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

function removeNodes(
  graph: LGraph,
  nodes: readonly LGraphNode[],
  options: GraphRemoveOptions = {},
) {
  for (const node of nodes) {
    try {
      graph.remove(node, options)
    } catch (error) {
      reportError(error, {
        surface: 'graph',
        errorType: 'failure_removing_graph_rewrite_node',
      })
    }
  }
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

function acceptsInputSlot(node: LGraphNode, slot: number): boolean {
  return (
    !node.onBeforeConnectInput || node.onBeforeConnectInput(slot, slot) === slot
  )
}

function acceptsRetainedInput({
  origin,
  output,
  target,
  input,
}: PlacedConnection): boolean {
  const inputIndex = target.inputs.indexOf(input)
  return (
    acceptsInputSlot(target, inputIndex) &&
    target.onConnectInput?.(
      inputIndex,
      output.type,
      output,
      origin,
      origin.outputs.indexOf(output),
    ) !== false
  )
}

function acceptsPlacedLinks(
  graph: LGraph,
  placed: readonly PlacedLink[],
  created: ReadonlyMap<RewriteNode, LGraphNode>,
  vacated: ReadonlySet<LLink>,
): boolean {
  const fresh = new Set(created.values())
  const ports = placed.map(({ origin, output, target, input }) => ({
    outputIndex: origin.outputs.indexOf(output),
    inputIndex: target.inputs.indexOf(input),
  }))
  try {
    if (
      !placed.every((connection) =>
        acceptsRetainedConnection(connection, fresh),
      )
    )
      return false
    const registered = (node: LGraphNode) =>
      nodeBelongsToGraph(graph, node) ||
      [...created].some(
        ([spec, replacement]) =>
          replacement === node &&
          spec.replaces?.graph === graph &&
          spec.replaces.id === node.id &&
          graph.getNodeById(node.id) === spec.replaces,
      )
    return placed.every((connection, index) => {
      const { link, origin, output, target, input } = connection
      const { outputIndex, inputIndex } = ports[index]
      if (
        graph.getLink(link.id) !== link ||
        !registered(origin) ||
        !registered(target) ||
        !hasExactPorts(connection) ||
        origin.outputs[outputIndex] !== output ||
        target.inputs[inputIndex] !== input ||
        !LiteGraph.isValidConnection(output.type, input.type)
      )
        return false
      if (
        output.type !== LiteGraph.EVENT ||
        LiteGraph.allow_multi_output_for_events
      )
        return true
      const retained = placed.filter(
        (connection) =>
          connection.origin === origin && connection.output === output,
      ).length
      const incumbent = outputLinks(graph, origin.id, outputIndex).filter(
        (current) =>
          fresh.has(origin)
            ? origin.graph === graph && !vacated.has(current)
            : current !== link,
      ).length
      return retained + incumbent <= 1
    })
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_connecting_graph_rewrite_nodes',
    })
    return false
  }
}

function hasExactPorts({
  origin,
  output,
  target,
  input,
}: PlacedConnection): boolean {
  return (
    origin !== target &&
    origin.outputs.includes(output) &&
    target.inputs.includes(input)
  )
}

function isLiveConnection(
  graph: LGraph,
  { origin, output, target, input }: PlacedConnection,
  link: LLink,
): boolean {
  return (
    graph.getLink(link.id) === link &&
    nodeBelongsToGraph(graph, origin) &&
    nodeBelongsToGraph(graph, target) &&
    link.origin_id === origin.id &&
    link.target_id === target.id &&
    origin.outputs[link.origin_slot] === output &&
    target.inputs[link.target_slot] === input &&
    LiteGraph.isValidConnection(output.type, input.type)
  )
}

function acceptsRetainedConnection(
  connection: PlacedConnection,
  fresh: ReadonlySet<LGraphNode>,
): boolean {
  const { origin, output, target, input } = connection
  if (
    !hasExactPorts(connection) ||
    !LiteGraph.isValidConnection(output.type, input.type)
  )
    return false
  if (!fresh.has(target) && !acceptsRetainedInput(connection)) return false
  return (
    fresh.has(origin) ||
    origin.onConnectOutput?.(
      origin.outputs.indexOf(output),
      input.type,
      input,
      target,
      target.inputs.indexOf(input),
    ) !== false
  )
}

function connectionIsFree(
  graph: LGraph,
  connection: PlacedConnection,
): boolean {
  const { origin, output, target, input } = connection
  const outputIndex = origin.outputs.indexOf(output)
  const inputIndex = target.inputs.indexOf(input)
  return (
    hasExactPorts(connection) &&
    nodeBelongsToGraph(graph, origin) &&
    nodeBelongsToGraph(graph, target) &&
    !inputLink(graph, target.id, inputIndex) &&
    (output.type !== LiteGraph.EVENT ||
      LiteGraph.allow_multi_output_for_events ||
      !outputLinks(graph, origin.id, outputIndex).length)
  )
}

function connectAddedNodes(
  graph: LGraph,
  connections: readonly PlacedConnection[],
  added: Set<LLink>,
): boolean {
  try {
    for (const connection of connections) {
      const { origin, output, target, input } = connection
      const inputIndex = target.inputs.indexOf(input)
      if (
        !connectionIsFree(graph, connection) ||
        !acceptsInputSlot(target, inputIndex)
      )
        return false
      const link = origin.connectSlots(output, target, input, undefined, {
        beforeCommit: (link) => {
          if (!connectionIsFree(graph, connection)) return false
          added.add(link)
        },
      })
      if (!link) return false
    }
    return true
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
  created: ReadonlyMap<RewriteNode, LGraphNode>,
  connections: readonly PlacedConnection[],
  placed: readonly PlacedLink[],
  vacated: ReadonlySet<LLink>,
): boolean {
  const nodes = [...created.values()]
  const added = new Set<LLink>()
  if (
    addNodes(graph, nodes) &&
    connectAddedNodes(graph, connections, added) &&
    acceptsPlacedLinks(graph, placed, created, vacated) &&
    [...added].every((link, index) =>
      isLiveConnection(graph, connections[index], link),
    ) &&
    moveLinks(graph, placed)
  )
    return true
  for (const link of added) {
    if (graph.links.get(link.id) !== link) continue
    link.disconnect(graph)
    notifyConnection(
      graph.getNodeById(link.origin_id),
      NodeSlotType.OUTPUT,
      link.origin_slot,
      link,
      false,
    )
    notifyConnection(
      graph.getNodeById(link.target_id),
      NodeSlotType.INPUT,
      link.target_slot,
      link,
      false,
    )
  }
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
  rewrite: CompiledRewrite,
  created: ReadonlyMap<RewriteNode, LGraphNode>,
): boolean {
  return rewrite.nodes.every((spec) =>
    (created.get(spec)?.widgets ?? [])
      .filter((widget) => Object.hasOwn(spec.widgets, widget.name))
      .every((widget) => setWidget(widget, spec.widgets[widget.name])),
  )
}

function applyReplacement(
  graph: LGraph,
  rewrite: CompiledRewrite,
  created: ReadonlyMap<RewriteNode, LGraphNode>,
): boolean {
  const [spec] = rewrite.nodes
  const old = spec.replaces
  const node = created.get(spec)
  if (!old || !node) return false
  const prepared = prepareNodeReplacement(old, node)
  if (!prepared) return false
  Object.assign(node.properties, spec.properties)
  if (!setWidgets(rewrite, created)) return false
  const placed = placeLinks(graph, rewrite, created)
  if (!placed || !acceptsPlacedLinks(graph, placed, created, rewrite.links))
    return false
  const live = connectedLinks(graph, [old])
  if (
    live.size !== rewrite.links.size ||
    [...live].some((link) => !rewrite.links.has(link))
  )
    return false
  const outputSources: (number | undefined)[] = node.outputs.map(
    () => undefined,
  )
  for (const { from, to } of rewrite.outputs) {
    const destination = resolveOutput(graph, rewrite, created, to)
    if (from.node !== old || destination?.node !== node) continue
    outputSources[node.outputs.indexOf(destination.slot)] = old.outputs.indexOf(
      from.slot,
    )
  }
  const updates = endpointUpdates(graph, placed)
  if (updates.length !== placed.length) return false
  if (
    !commitNodeReplacement(prepared, {
      editorOnly: true,
      assignedWidgets: Object.entries(spec.widgets).map(([name, value]) => ({
        name,
        value,
      })),
      outputSources,
      topologyPlan: { updates: updates.filter(changesEndpoint), removals: [] },
    })
  )
    return false
  notifyPlacedLinks(graph, placed, node)
  return true
}

function changesEndpoint({ topology, patch }: EndpointUpdate): boolean {
  return (
    (patch.originNodeId ?? topology.originNodeId) !== topology.originNodeId ||
    (patch.originSlot ?? topology.originSlot) !== topology.originSlot ||
    (patch.targetNodeId ?? topology.targetNodeId) !== topology.targetNodeId ||
    (patch.targetSlot ?? topology.targetSlot) !== topology.targetSlot
  )
}

function clearNodeOverlaps(
  node: LGraphNode,
  surviving: readonly LGraphNode[],
): boolean {
  let remaining = surviving.length
  for (;;) {
    const occupied = surviving.find((other) =>
      overlapBounding(
        [node.pos[0], node.pos[1], node.size[0], node.size[1]],
        [other.pos[0], other.pos[1], other.size[0], other.size[1]],
      ),
    )
    if (!occupied) return true
    if (!remaining--) return false
    const previousX = node.pos[0]
    node.pos = [occupied.pos[0] + occupied.size[0] + 60, node.pos[1]]
    if (!Number.isFinite(node.pos[0]) || node.pos[0] <= previousX) return false
  }
}

function positionNodes(
  graph: LGraph,
  rewrite: CompiledRewrite,
  created: ReadonlyMap<RewriteNode, LGraphNode>,
): boolean {
  const surviving = graph.nodes.filter((node) => !rewrite.remove.includes(node))
  const [initialX, y] = rewrite.remove[0]?.pos ?? [0, 0]
  let x = initialX
  for (const [spec, node] of created) {
    node.pos = spec.pos ? [spec.pos[0], spec.pos[1]] : [x, y]
    if (!spec.pos && !clearNodeOverlaps(node, surviving)) return false
    x = node.pos[0] + node.size[0] + 60
  }
  return true
}

export function applyGraphRewrite(
  graph: LGraph,
  rewrite: GraphRewrite,
): boolean {
  if (rewrite.remove.some((node) => node.graph !== graph)) return false
  const compiled = compileRewrite(graph, rewrite)
  if (!compiled || !hasRoomFor(graph, compiled)) return false
  const created = createNodes(graph, compiled)
  if (!created) return false
  if (rewrite.nodes.some((node) => node.replaces))
    return applyReplacement(graph, compiled, created)
  const placed = placeLinks(graph, compiled, created)
  const connections = placeConnections(graph, compiled, created)
  if (!placed || !connections) return false
  if (!setWidgets(compiled, created)) return false
  if (!positionNodes(graph, compiled, created)) return false

  const outputNameMoves = placed.flatMap(({ link, origin, output }) => {
    const from = graph.getNodeById(link.origin_id)
    const slot = origin.outputs.indexOf(output)
    return from && (from !== origin || link.origin_slot !== slot)
      ? [
          {
            from: { node: from, slot: link.origin_slot },
            to: { node: origin, slot },
            presentation: useLinkPresentationStore().getPresentation(
              graphScopeOf(graph),
              link.id,
            ),
          },
        ]
      : []
  })
  if (!addAndConnect(graph, created, connections, placed, compiled.links))
    return false
  for (const { from, to, presentation } of outputNameMoves)
    carryOutputName(graph, presentation, from, to)
  notifyPlacedLinks(graph, placed)
  removeNodes(graph, rewrite.remove)
  graph.incrementVersion()
  return true
}
