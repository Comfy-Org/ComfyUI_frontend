import type {
  LGraph,
  LGraphNode,
  Subgraph,
} from '@comfyorg/graph-model/entityRegistry'
import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { LinkTopology } from '@comfyorg/graph-model/linkTopology'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'
import type { RefusedWidget } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget, TWidgetValue } from '@comfyorg/graph-model/widgets'
import { reportError } from '@comfyorg/telemetry/reportError'

import {
  claimOutputNames,
  followOutputMoves,
  readOutputNames,
} from '@/core/graph/namedOutputs/namedOutputs'
import { graphNodeEvents } from '@/lib/litegraph/src/graphNodeEvents'
import type { LLink } from '@/lib/litegraph/src/LLink'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'
import type { WidgetRefusalReport } from '@/lib/litegraph/src/node/widgetsView'
import { refuseAmbiguousNodeWidgets } from '@/lib/litegraph/src/node/widgetsView'
import { isNodeBindable } from '@/lib/litegraph/src/utils/type'
import { getWidgetIds } from '@/lib/litegraph/src/utils/widget'
import { clearNodeOwnedStoreState } from '@/stores/clearNodeOwnedStoreState'
import type { EndpointUpdate } from '@/stores/linkStore'
import { useLinkStore } from '@/stores/linkStore'
import { usePreviewExposureStore } from '@/stores/previewExposureStore'
import { useWidgetComponents } from '@/stores/widgetComponents'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { UUID } from '@/utils/uuid'

import {
  canTransferReplacementOwnership,
  registerNodeState,
  transferReplacementOwnership,
  unregisterNodeState,
} from './nodeShellState'

const REFUSAL_TEARDOWN_ERROR_TYPE = 'failure_tearing_down_refused_widget'

const REFUSAL_ALERTS: Record<
  RefusedWidget<IBaseWidget>['cause'],
  {
    errorType: string
    message: (nodeId: LGraphNode['id'], name: string | undefined) => string
  }
> = {
  'unreadable-name': {
    errorType: 'failure_reading_widget_name',
    message: (nodeId) =>
      `Refused a widget on node ${nodeId}: no widget identity can be derived from its name`,
  },
  'unresolved-duplicate': {
    errorType: 'failure_resolving_widget_duplicate_name',
    message: (nodeId, name) =>
      `Kept a widget named "${name}" that node ${nodeId} already has under that name: the rename was declined rather than impossible, so the widget is left in place and the pair is unresolved for now`,
  },
  'duplicate-name': {
    errorType: 'failure_renaming_widget_duplicate_name',
    message: (nodeId, name) =>
      `Refused a widget named "${name}": node ${nodeId} already has a widget of that name and the duplicate cannot be renamed`,
  },
}

function safeRead(read: () => unknown): string | undefined {
  try {
    const value = read()
    return value === undefined ? undefined : String(value)
  } catch {
    return undefined
  }
}

function reportWidgetRefusal(
  node: LGraphNode,
  report: WidgetRefusalReport,
): void {
  if (report.kind === 'teardown-failure') {
    reportError(report.error, {
      errorType: REFUSAL_TEARDOWN_ERROR_TYPE,
      surface: 'graph',
      level: 'warning',
      tags: { node_type: node.type },
      context: { nodeId: String(node.id) },
    })
    return
  }

  const { widget, cause, name } = report.finding
  const alert = REFUSAL_ALERTS[cause]
  reportError(new Error(alert.message(node.id, name)), {
    errorType: alert.errorType,
    surface: 'graph',
    level: 'warning',
    tags: { node_type: node.type },
    context: {
      nodeId: String(node.id),
      widgetName: name,
      widgetType: safeRead(() => widget.type),
    },
  })
}

/** Loads a node's saved components into their stores, renaming any output name another output in the graph already holds. */
export function adoptNodeComponents(
  graph: LGraph | Subgraph,
  node: LGraphNode,
): void {
  useWidgetComponents().adoptNode(graph.rootGraph.id, node.id, node.properties)
  claimOutputNames(graph, node)
}

/**
 * Registers a node's shell state and its widget bindings with the app
 * stores. Call once the node has a valid id and graph reference. Retries
 * with a freshly minted id on a registration collision.
 */
export function attachNodeToStores(
  graph: LGraph | Subgraph,
  node: LGraphNode,
  mintId: () => NodeId,
): void {
  while (!registerNodeState(graph, node)) {
    const collidedId = node.id
    node.id = mintId()
    console.warn(
      `[nodeShell] Node id ${collidedId} is already registered in root graph ${graph.rootGraph.id}; reminted as ${node.id}.`,
    )
  }

  adoptNodeComponents(graph, node)
  refuseAmbiguousNodeWidgets(node, (report) =>
    reportWidgetRefusal(node, report),
  )
  if (!node.widgets) return
  for (const widget of node.widgets) {
    if (isNodeBindable(widget)) widget.setNodeId(node.id)
  }
  useWidgetValueStore().setNodeWidgetOrder(
    graph.rootGraph.id,
    node.id,
    getWidgetIds(node.widgets),
  )
}

/**
 * Whether a detached node's widget values leave the store with it. A node that
 * may come back — undo of a deletion — keeps its values and drops only its
 * ordering; a node whose whole graph is going away takes its values along.
 */
type WidgetDetachMode = 'keep-values' | 'discard-values'

function releaseNodePreviewExposures(
  rootGraphId: UUID,
  node: LGraphNode,
): void {
  const previewExposureStore = usePreviewExposureStore()
  const hostNodeLocator = String(node.id)
  if (!previewExposureStore.getExposures(rootGraphId, hostNodeLocator).length) {
    return
  }
  previewExposureStore.setExposures(rootGraphId, hostNodeLocator, [])
}

/**
 * The inverse of {@link attachNodeToStores}: drops the node's shell state, the
 * widget order it registered, and the preview exposures it hosts.
 */
export function detachNodeFromStores(
  graph: Pick<LGraph, 'rootGraph'>,
  node: LGraphNode,
  mode: WidgetDetachMode = 'keep-values',
): void {
  const rootGraphId = graph.rootGraph.id
  useWidgetComponents().detachNode(rootGraphId, node.id, node.properties)
  unregisterNodeState(node)
  useWidgetValueStore().releaseNodeWidgets(rootGraphId, node.id, {
    discardValues: mode === 'discard-values',
  })
  releaseNodePreviewExposures(rootGraphId, node)
}

/**
 * Detaches every node a graph owns, including those inside the subgraph
 * definitions it holds. Used when a graph's nodes leave the stores without a
 * whole-bucket wipe: subgraph-definition removal, and clearing a graph that
 * shares its bucket with other graphs. The graph is going away, so its nodes'
 * widget values go with it — the same reach as the wipe a root graph performs.
 */
export function detachAllNodesFromStores(
  graph: Pick<LGraph, '_nodes' | '_subgraphs' | 'rootGraph'>,
): void {
  for (const node of graph._nodes) {
    detachNodeFromStores(graph, node, 'discard-values')
  }
  for (const subgraph of graph._subgraphs.values()) {
    detachAllNodesFromStores(subgraph)
  }
}

interface PreparedNodeReplacement {
  readonly node: LGraphNode
  readonly newNode: LGraphNode
  readonly graph: LGraph
  readonly idx: number
}

interface NodeReplacementCommit {
  readonly editorOnly: boolean
  readonly assignedWidgets: readonly Readonly<{
    name: string
    value: TWidgetValue
  }>[]
  readonly outputSources: readonly (number | undefined)[]
  readonly topologyPlan: Readonly<{
    error?: string
    updates: readonly EndpointUpdate[]
    removals: readonly Readonly<{
      link: LLink
      topology: LinkTopology
      connection: Readonly<
        Pick<
          ReturnType<LLink['resolve']>,
          'input' | 'inputNode' | 'output' | 'outputNode'
        >
      >
    }>[]
  }>
}

export function prepareNodeReplacement(
  node: LGraphNode,
  newNode: LGraphNode,
  snapshot?: ISerialisedNode,
): PreparedNodeReplacement | undefined {
  const nodeGraph = node.graph
  if (!nodeGraph) return undefined

  const idx = nodeGraph._nodes.indexOf(node)
  if (idx === -1) return undefined

  newNode.id = node.id
  newNode.order = node.order
  newNode.mode = node.mode
  newNode.flags = { ...node.flags }

  if (
    nodeGraph._nodes[idx] !== node ||
    nodeGraph._nodes_by_id[node.id] !== node ||
    !canTransferReplacementOwnership(node, newNode)
  ) {
    console.error(`Cannot replace node ${node.id}: ownership is invalid`)
    return undefined
  }

  const serialized = snapshot ?? node.last_serialization ?? node.serialize()
  if (serialized.title != null) newNode.title = serialized.title
  if (serialized.properties)
    newNode.properties = { ...newNode.properties, ...serialized.properties }
  newNode.has_errors = false

  return { node, newNode, graph: nodeGraph, idx }
}

function transferPreparedOwnership(
  { node, newNode, graph: nodeGraph, idx }: PreparedNodeReplacement,
  editorOnly: boolean,
): boolean {
  if (editorOnly) {
    delete newNode.properties.cnr_id
    delete newNode.properties.aux_id
    delete newNode.properties.ver
  }
  if ('Node name for S&R' in newNode.properties)
    newNode.properties['Node name for S&R'] = newNode.type

  if (
    node.graph !== nodeGraph ||
    nodeGraph._nodes[idx] !== node ||
    nodeGraph._nodes_by_id[node.id] !== node ||
    !canTransferReplacementOwnership(node, newNode) ||
    !transferReplacementOwnership(node, newNode)
  ) {
    console.error(
      `Cannot replace node ${node.id}: ownership changed during removal`,
    )
    return false
  }
  return true
}

function notifyDisconnectedLink({
  connection,
  link,
  topology,
}: NodeReplacementCommit['topologyPlan']['removals'][number]): void {
  if (connection.inputNode && connection.input) {
    try {
      connection.inputNode.onConnectionsChange?.(
        NodeSlotType.INPUT,
        topology.targetSlot,
        false,
        link,
        connection.input,
      )
    } catch (error) {
      console.error(`Failed to notify disconnected link ${link.id}`, error)
    }
  }
  if (connection.outputNode && connection.output) {
    try {
      connection.outputNode.onConnectionsChange?.(
        NodeSlotType.OUTPUT,
        topology.originSlot,
        false,
        link,
        connection.output,
      )
    } catch (error) {
      console.error(`Failed to notify disconnected link ${link.id}`, error)
    }
  }
}

function attachReplacementNode({
  prepared: { node, newNode, graph: nodeGraph, idx },
  scope,
  outputSources,
}: {
  prepared: PreparedNodeReplacement
  scope: ReturnType<typeof graphScopeOf>
  outputSources: NodeReplacementCommit['outputSources']
}): void {
  try {
    node.onRemoved?.()
  } catch (error) {
    console.error(`Failed to remove replaced node ${node.id}`, error)
  }
  const components = useWidgetComponents()
  components.writeNode(scope.rootGraphId, node.id, newNode.properties)
  clearNodeOwnedStoreState(node)

  nodeGraph._nodes[idx] = newNode
  newNode.graph = nodeGraph
  node.graph = null
  nodeGraph._nodes_by_id[newNode.id] = newNode
  nodeGraph.incrementVersion()
  components.adoptNode(scope.rootGraphId, newNode.id, newNode.properties)
  followOutputMoves(
    nodeGraph,
    newNode,
    readOutputNames(nodeGraph, node),
    outputSources,
  )
  claimOutputNames(nodeGraph, newNode)
  try {
    newNode.onAdded?.(nodeGraph)
  } catch (error) {
    console.error(`Failed to add replacement node ${newNode.id}`, error)
  }
}

function restoreReplacementWidgetValues(
  newNode: LGraphNode,
  assignedWidgets: NodeReplacementCommit['assignedWidgets'],
): void {
  for (const { name, value } of assignedWidgets) {
    const widget = newNode.widgets?.find((w) => w.name === name)
    if (!widget) continue
    try {
      if (widget.value !== value) widget.value = value
      widget.callback?.(value)
    } catch (error) {
      reportError(error, {
        surface: 'graph',
        errorType: 'failure_invoking_replacement_widget_callback',
        tags: { node_type: newNode.type, widget_name: name },
      })
    }
  }
}

function bindReplacementWidgets(newNode: LGraphNode): void {
  for (const widget of newNode.widgets ?? []) {
    if (!isNodeBindable(widget)) continue
    try {
      widget.setNodeId(newNode.id)
    } catch (error) {
      console.error(`Failed to bind replacement widget ${widget.name}`, error)
    }
  }
}

function notifyReplacementInputConnections(
  newNode: LGraphNode,
  nodeGraph: LGraph,
): void {
  const connectedInputs = newNode.inputs.flatMap((input, slot) => {
    const link = inputLink(nodeGraph, newNode.id, slot)
    return link ? [{ input, link }] : []
  })
  for (const { input, link } of connectedInputs) {
    try {
      newNode.onConnectionsChange?.(
        NodeSlotType.INPUT,
        newNode.inputs.indexOf(input),
        true,
        link,
        input,
      )
    } catch (error) {
      reportError(error, {
        surface: 'graph',
        errorType: 'failure_notifying_replacement_input_connection',
        tags: { node_type: newNode.type, input_name: input.name },
      })
    }
  }
}

function notifyReplacementNodeAdded(
  newNode: LGraphNode,
  nodeGraph: LGraph,
): void {
  try {
    nodeGraph.onNodeAdded?.(newNode)
  } catch (error) {
    console.error(`Failed to notify replacement node ${newNode.id}`, error)
  }
  try {
    nodeGraph.events.dispatch('node:added', { node: newNode })
  } catch (error) {
    console.error(`Failed to dispatch replacement node ${newNode.id}`, error)
  }
  graphNodeEvents.dispatch('node:attached', { node: newNode })
}

export function commitNodeReplacement(
  prepared: PreparedNodeReplacement,
  {
    editorOnly,
    assignedWidgets,
    outputSources,
    topologyPlan,
  }: NodeReplacementCommit,
): boolean {
  const { node, newNode, graph } = prepared
  if (editorOnly && topologyPlan.removals.length) return false
  if (topologyPlan.error) {
    console.error(`Cannot replace node ${node.id}: ${topologyPlan.error}`)
    return false
  }
  const linkStore = useLinkStore()
  const scope = graphScopeOf(graph)
  const removalTopologies = topologyPlan.removals.map(
    ({ topology }) => topology,
  )
  const endpointError = linkStore.validateEndpointUpdates(
    scope,
    topologyPlan.updates,
    removalTopologies,
  )
  if (endpointError) {
    console.error(`Cannot replace node ${node.id}: ${endpointError.message}`)
    return false
  }
  if (!transferPreparedOwnership(prepared, editorOnly)) return false

  const topologyResult = linkStore.updateEndpoints(
    scope,
    topologyPlan.updates,
    removalTopologies,
  )
  if (!topologyResult.ok) {
    transferReplacementOwnership(newNode, node)
    console.error(
      `Cannot replace node ${node.id}: ${topologyResult.error.message}`,
    )
    return false
  }

  for (const removal of topologyPlan.removals) {
    removal.link.disconnect(graph)
    graph.incrementVersion()
    notifyDisconnectedLink(removal)
  }
  attachReplacementNode({ prepared, scope, outputSources })
  restoreReplacementWidgetValues(newNode, assignedWidgets)
  bindReplacementWidgets(newNode)
  notifyReplacementInputConnections(newNode, graph)
  notifyReplacementNodeAdded(newNode, graph)
  return true
}
