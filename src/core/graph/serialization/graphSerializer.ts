import type {
  LGraph,
  LGraphExtra,
  LLink,
  Subgraph,
} from '@comfyorg/graph-model/entityRegistry'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { LinkPresentation } from '@comfyorg/graph-model/linkPresentation'
import { isFloatingTopology } from '@comfyorg/graph-model/linkTopology'
import { compareNodeIds, serializeNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeProperty } from '@comfyorg/graph-model/nodeProperty'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import type {
  ExportedSubgraph,
  ISerialisedGraph,
  SerialisableGraph,
  SerialisableReroute,
} from '@comfyorg/graph-model/serialisation'
import { reportError } from '@comfyorg/telemetry/reportError'
import { omit } from 'es-toolkit'

import { legacyFavoritedWidgets } from '@/core/graph/favoritedWidgets'
import {
  GRAPH_CANONICAL_FIELDS,
  runExtensionSerializeHook,
} from '@/lib/litegraph/src/extensionPersistence'
import { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { LiteGraph } from '@/lib/litegraph/src/litegraphInstance'
import { serializableLinkType } from '@/lib/litegraph/src/LLink'
import { findUsedSubgraphIds } from '@/lib/litegraph/src/subgraph/subgraphUtils'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { useLinkStore } from '@/stores/linkStore'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import {
  subgraphInputOwner,
  useSubgraphInputNameStore,
} from '@/stores/outputNameStore'
import { useWidgetFavoriteStore } from '@/stores/widgetFavoriteStore'

type GraphDocumentParts = Required<
  Pick<SerialisableGraph, 'nodes' | 'groups' | 'extra'>
>

/** The current `version` of serialized graph and subgraph documents. */
export const GRAPH_SCHEMA_VERSION = 1

export type SerializedGraphDocument = SerialisableGraph & GraphDocumentParts

export type SerializedSubgraphDocument = ExportedSubgraph & GraphDocumentParts

export interface GraphSerializeOptions {
  sortNodes: boolean
}

function serializeOwnedTopology(owner: LGraph) {
  const scope = graphScopeOf(owner)
  const topologies = [...useLinkStore().graphTopologies(scope)]
  const presentationStore = useLinkPresentationStore()
  const serializeLink = (link: (typeof topologies)[number]) => {
    const presentation = presentationStore.getPresentation(scope, link.id)
    return {
      id: link.id,
      origin_id: serializeNodeId(link.originNodeId),
      origin_slot: link.originSlot,
      target_id: serializeNodeId(link.targetNodeId),
      target_slot: link.targetSlot,
      type: serializableLinkType(link.type),
      ...(link.parentId !== undefined && { parentId: link.parentId }),
      ...presentation,
    }
  }
  const links = topologies.filter((link) => !isFloatingTopology(link))
  const floatingLinks = topologies.filter(isFloatingTopology)
  const reroutes = [...owner.reroutes.values()].map((reroute) =>
    reroute.asSerialisable(),
  )
  return {
    links: links.length ? links.map(serializeLink) : undefined,
    floatingLinks: floatingLinks.length
      ? floatingLinks.map(serializeLink)
      : undefined,
    reroutes: reroutes.length ? reroutes : undefined,
  }
}

function sortedByNodeId<T extends { id: NodeId }>(
  items: readonly T[],
  sortNodes: boolean,
): readonly T[] {
  return sortNodes
    ? [...items].sort((a, b) => compareNodeIds(a.id, b.id))
    : items
}

function storedWithoutLiveAdapter(state: NodeState) {
  return {
    mismatch: `stored node ${state.id} has no live adapter`,
    mismatchKind: 'stored_without_live_adapter',
    nodeId: state.id,
    stateGraphId: state.graphId,
  }
}

function liveWithoutStoredState(node: LGraphNode) {
  return {
    mismatch: `live node ${node.id} has no stored state`,
    mismatchKind: 'live_without_stored_state',
    nodeId: node.id,
    nodeGraphId: node.graph?.id ?? null,
    stateGraphId: node._state.graphId,
    registrationRootGraphId: node._graphScope?.rootGraphId ?? null,
    registrationOwningGraphId: node._graphScope?.owningGraphId ?? null,
  }
}

function storedAndLiveDiverged(state: NodeState, node: LGraphNode) {
  return {
    mismatch: `stored node ${state.id} has no live adapter; live node ${node.id} has no stored state`,
    mismatchKind: 'stored_and_live_diverged',
    storedOnlyNodeId: state.id,
    storedOnlyStateGraphId: state.graphId,
    liveOnlyNodeId: node.id,
    liveOnlyNodeGraphId: node.graph?.id ?? null,
    liveOnlyStateGraphId: node._state.graphId,
    liveOnlyRegistrationRootGraphId: node._graphScope?.rootGraphId ?? null,
    liveOnlyRegistrationOwningGraphId: node._graphScope?.owningGraphId ?? null,
  }
}

function describeNodeStateMismatch(
  states: readonly NodeState[],
  liveNodes: readonly LGraphNode[],
) {
  const liveIds = new Set(liveNodes.map((node) => node.id))
  const stateIds = new Set(states.map((state) => state.id))
  const storedOnly = states.find((state) => !liveIds.has(state.id))
  const liveOnly = liveNodes.find((node) => !stateIds.has(node.id))
  if (storedOnly && liveOnly) return storedAndLiveDiverged(storedOnly, liveOnly)
  if (storedOnly) return storedWithoutLiveAdapter(storedOnly)
  if (liveOnly) return liveWithoutStoredState(liveOnly)
  return {
    mismatch: `${states.length} stored nodes do not match ${liveNodes.length} live nodes`,
    mismatchKind: 'count_mismatch',
  }
}

const reportedMismatches = new Set<string>()
const MAX_REPORTED_MISMATCHES = 200

function isFirstReportOf(key: string): boolean {
  if (reportedMismatches.has(key)) return false
  if (reportedMismatches.size >= MAX_REPORTED_MISMATCHES) return false
  reportedMismatches.add(key)
  return true
}

function serializeLiveNodesAfterMismatch(
  owner: LGraph,
  states: readonly NodeState[],
  liveNodes: readonly LGraphNode[],
  sortNodes: boolean,
) {
  const description = describeNodeStateMismatch(states, liveNodes)
  const graphId = owner.id
  const rootGraphId = owner.rootGraph.id
  if (isFirstReportOf(`${rootGraphId}|${graphId}|${description.mismatch}`)) {
    reportError(new Error('Graph serialization state mismatch'), {
      surface: 'graph',
      errorType: 'graph_serialization_state_mismatch',
      sentryMode: 'once_per_page',
      tags: { outcome: 'degraded', mismatch_kind: description.mismatchKind },
      context: { graphId, rootGraphId, ...description },
    })
  }
  return sortedByNodeId(liveNodes, sortNodes).map((node) => node.serialize())
}

function serializeStoredNodes(owner: LGraph, sortNodes: boolean) {
  const adapters = new Map(owner._nodes.map((node) => [node.id, node]))
  const states = sortedByNodeId(
    useNodeDataStore().getGraphNodesFor(owner.rootGraph.id, owner.id),
    sortNodes,
  )
  const serializers = states.flatMap((state) => {
    const adapter = adapters.get(state.id)
    return adapter ? [{ adapter, state }] : []
  })
  if (serializers.length !== states.length || states.length !== adapters.size)
    return serializeLiveNodesAfterMismatch(
      owner,
      states,
      [...adapters.values()],
      sortNodes,
    )
  return serializers.map(({ adapter, state }) =>
    adapter.serialize === LGraphNode.prototype.serialize
      ? adapter.serializeFromStoreState(state)
      : adapter.serialize(),
  )
}

function serializeStoredGroups(owner: LGraph) {
  return owner._groups.map((group) => group.serialize())
}

function writeViewport(extra: LGraphExtra, graph: LGraph): LGraphExtra {
  const canvasDs = graph.list_of_graphcanvas?.at(0)?.ds
  const ds = LiteGraph.saveViewportWithGraph
    ? canvasDs && { scale: canvasDs.scale, offset: canvasDs.offset }
    : extra.ds
  return ds ? { ...extra, ds } : omit(extra, ['ds'])
}

function writeLegacyFavoritedWidgets(
  extra: LGraphExtra,
  graph: LGraph,
): LGraphExtra {
  if (!graph.isRootGraph) return extra
  const favoritedWidgets = legacyFavoritedWidgets(
    graph,
    useWidgetFavoriteStore().entries(graph.id),
  )
  return favoritedWidgets
    ? { ...extra, favoritedWidgets }
    : omit(extra, ['favoritedWidgets'])
}

function writeLinkExtensions(
  extra: LGraphExtra,
  links: LLink[],
  reroutes: SerialisableReroute[] | undefined,
): LGraphExtra {
  if (!reroutes?.length) return extra
  return {
    ...extra,
    linkExtensions: links
      .filter((link) => link.parentId !== undefined)
      .map((link) => ({ id: link.id, parentId: link.parentId })),
  }
}

function writeSubgraphInputNames(subgraph: Subgraph): LGraphExtra {
  const names: Record<string, NodeProperty | undefined> = {}
  useSubgraphInputNameStore().writeNode(
    subgraph.rootGraph.id,
    subgraphInputOwner(subgraph),
    names,
  )
  return { ...omit(subgraph.extra, ['outputNames']), ...names }
}

function writeLinkPresentation(
  extra: LGraphExtra,
  graph: LGraph,
  links: LLink[],
): LGraphExtra {
  const presentationStore = useLinkPresentationStore()
  const scope = graphScopeOf(graph)
  const linkPresentation = Object.fromEntries(
    links.flatMap((link): [string, LinkPresentation][] => {
      const presentation = presentationStore.getPresentation(scope, link.id)
      return presentation ? [[String(link.id), { ...presentation }]] : []
    }),
  )
  if (!Object.keys(linkPresentation).length) return extra
  return { ...extra, linkPresentation }
}

function writeReroutes(
  extra: LGraphExtra,
  reroutes: SerialisableReroute[] | undefined,
): LGraphExtra {
  return { ...extra, reroutes: reroutes?.length ? reroutes : undefined }
}

/** Builds the current-schema workflow document for a root graph. */
export function serializeGraphDocument(
  graph: LGraph,
  options?: GraphSerializeOptions,
): SerializedGraphDocument {
  const { id, revision, config, state } = graph

  const nodes = serializeStoredNodes(graph, options?.sortNodes ?? false)
  const groups = serializeStoredGroups(graph)
  const topology = serializeOwnedTopology(graph)
  const extra = writeLegacyFavoritedWidgets(
    writeViewport({ ...graph.extra }, graph),
    graph,
  )

  const data: SerializedGraphDocument = {
    id,
    revision,
    version: GRAPH_SCHEMA_VERSION,
    config,
    state,
    groups,
    nodes,
    ...topology,
    extra,
  }

  if (graph.isRootGraph && graph._subgraphs.size) {
    const usedSubgraphIds = findUsedSubgraphIds(graph, graph._subgraphs)
    const usedSubgraphs = [...graph._subgraphs.values()]
      .filter((subgraph) => usedSubgraphIds.has(subgraph.id))
      .map((subgraph) => subgraph.asSerialisable())
    if (usedSubgraphs.length > 0) {
      data.definitions = { subgraphs: usedSubgraphs }
    }
  }

  return runExtensionSerializeHook(
    graph,
    data,
    GRAPH_CANONICAL_FIELDS,
    graph.onSerialize?.bind(graph),
  )
}

/** Builds the 0.4-schema workflow JSON for a root graph. */
export function serializeWorkflow(
  graph: LGraph,
  options?: GraphSerializeOptions,
): ISerialisedGraph {
  const {
    config,
    state,
    groups,
    nodes,
    reroutes,
    extra: documentExtra,
    extensions,
    floatingLinks,
    definitions,
  } = graph.asSerialisable(options)
  const linkArray = [...graph.links.values()]
  const withLinkExtensions = writeLinkExtensions(
    documentExtra,
    linkArray,
    reroutes,
  )
  const withPresentation = writeLinkPresentation(
    withLinkExtensions,
    graph,
    linkArray,
  )
  const extra = writeReroutes(withPresentation, reroutes)

  return {
    id: graph.id,
    revision: graph.revision,
    last_node_id: state.lastNodeId,
    last_link_id: state.lastLinkId,
    nodes,
    links: linkArray.map((link) => link.serialize()),
    floatingLinks,
    groups,
    definitions,
    config,
    extra,
    ...(extensions && { extensions }),
    version: LiteGraph.VERSION,
  }
}

/** Builds the document for a subgraph definition. */
export function serializeSubgraphDocument(
  subgraph: Subgraph,
): SerializedSubgraphDocument {
  const topology = serializeOwnedTopology(subgraph)
  return {
    id: subgraph.id,
    version: GRAPH_SCHEMA_VERSION,
    state: subgraph.state,
    revision: subgraph.revision,
    config: subgraph.config,
    name: subgraph.name,
    ...(subgraph.description && { description: subgraph.description }),
    inputNode: subgraph.inputNode.asSerialisable(),
    outputNode: subgraph.outputNode.asSerialisable(),
    inputs: subgraph.inputs.map((input) => input.asSerialisable()),
    outputs: subgraph.outputs.map((output) => output.asSerialisable()),
    widgets: [...subgraph.widgets],
    nodes: serializeStoredNodes(subgraph, false),
    groups: serializeStoredGroups(subgraph),
    ...topology,
    links: topology.links ?? [],
    extra: writeSubgraphInputNames(subgraph),
  }
}
