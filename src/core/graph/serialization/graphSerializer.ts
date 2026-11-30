import { omit } from 'es-toolkit'

import { legacyFavoritedWidgets } from '@/core/graph/favoritedWidgets'
import {
  GRAPH_CANONICAL_FIELDS,
  runExtensionSerializeHook
} from '@/lib/litegraph/src/extensionPersistence'
import { GRAPH_SCHEMA_VERSION } from '@/lib/litegraph/src/constants'
import { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { LiteGraph } from '@/lib/litegraph/src/litegraphInstance'
import { findUsedSubgraphIds } from '@/lib/litegraph/src/subgraph/subgraphUtils'
import type {
  LGraph,
  LGraphExtra,
  LLink,
  Subgraph
} from '@comfyorg/graph-model/entityRegistry'
import { serialisableLinkType } from '@/lib/litegraph/src/LLink'
import {
  compactLinkPresentation,
  useLinkPresentationStore
} from '@/stores/linkPresentationStore'
import { useLinkStore } from '@/stores/linkStore'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { useWidgetFavoriteStore } from '@/stores/widgetFavoriteStore'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { LinkPresentation } from '@comfyorg/graph-model/linkPresentation'
import type {
  ExportedSubgraph,
  ISerialisedGraph,
  SerialisableGraph,
  SerialisableLLink,
  SerialisableReroute
} from '@comfyorg/graph-model/serialisation'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { isFloatingTopology } from '@comfyorg/graph-model/linkTopology'
import { compareNodeIds, serializeNodeId } from '@comfyorg/graph-model/nodeId'
import { reportError } from '@comfyorg/telemetry/reportError'

type GraphDocumentParts = Required<
  Pick<SerialisableGraph, 'nodes' | 'groups' | 'extra'>
>

export type SerialisedGraphDocument = SerialisableGraph & GraphDocumentParts

export type SerialisedSubgraphDocument = ExportedSubgraph & GraphDocumentParts

export interface GraphSerializeOptions {
  sortNodes: boolean
}

function serialiseOwnedTopology(owner: LGraph) {
  const scope = graphScopeOf(owner)
  const topologies = [...useLinkStore().graphTopologies(scope)]
  const presentationStore = useLinkPresentationStore()
  const serialiseLink = (link: (typeof topologies)[number]) => {
    const presentation = presentationStore.getPresentation(scope, link.id)
    return {
      id: link.id,
      origin_id: serializeNodeId(link.originNodeId),
      origin_slot: link.originSlot,
      target_id: serializeNodeId(link.targetNodeId),
      target_slot: link.targetSlot,
      type: serialisableLinkType(link.type),
      ...(link.parentId !== undefined && { parentId: link.parentId }),
      ...presentation
    }
  }
  const links = topologies.filter((link) => !isFloatingTopology(link))
  const floatingLinks = topologies.filter(isFloatingTopology)
  const reroutes = [...owner.reroutes.values()].map((reroute) =>
    reroute.asSerialisable()
  )
  return {
    links: links.length ? links.map(serialiseLink) : undefined,
    floatingLinks: floatingLinks.length
      ? floatingLinks.map(serialiseLink)
      : undefined,
    reroutes: reroutes.length ? reroutes : undefined
  }
}

function serialiseStoredNodes(owner: LGraph, sortNodes: boolean) {
  const adapters = new Map(owner._nodes.map((node) => [node.id, node]))
  const states = useNodeDataStore().getGraphNodesFor(
    owner.rootGraph.id,
    owner.id
  )
  const ordered = sortNodes
    ? [...states].sort((a, b) => compareNodeIds(a.id, b.id))
    : states
  const serialisers = ordered.flatMap((state) => {
    const adapter = adapters.get(state.id)
    return adapter ? [{ adapter, state }] : []
  })
  if (
    serialisers.length !== ordered.length ||
    ordered.length !== adapters.size
  ) {
    const liveNodes = [...adapters.values()]
    const stateIds = new Set(ordered.map((state) => state.id))
    const storedOnlyState = ordered.find((state) => !adapters.has(state.id))
    const liveOnlyAdapter = liveNodes.find(
      (adapter) => !stateIds.has(adapter.id)
    )
    const mismatchDetails = storedOnlyState
      ? liveOnlyAdapter
        ? {
            mismatch: `stored node ${storedOnlyState.id} has no live adapter; live node ${liveOnlyAdapter.id} has no stored state`,
            mismatchKind: 'stored_and_live_diverged',
            storedOnlyNodeId: storedOnlyState.id,
            storedOnlyStateGraphId: storedOnlyState.graphId,
            liveOnlyNodeId: liveOnlyAdapter.id,
            liveOnlyNodeGraphId: liveOnlyAdapter.graph?.id ?? null,
            liveOnlyStateGraphId: liveOnlyAdapter._state.graphId,
            liveOnlyRegistrationRootGraphId:
              liveOnlyAdapter._graphScope?.rootGraphId ?? null,
            liveOnlyRegistrationOwningGraphId:
              liveOnlyAdapter._graphScope?.owningGraphId ?? null
          }
        : {
            mismatch: `stored node ${storedOnlyState.id} has no live adapter`,
            mismatchKind: 'stored_without_live_adapter',
            nodeId: storedOnlyState.id,
            stateGraphId: storedOnlyState.graphId
          }
      : liveOnlyAdapter
        ? {
            mismatch: `live node ${liveOnlyAdapter.id} has no stored state`,
            mismatchKind: 'live_without_stored_state',
            nodeId: liveOnlyAdapter.id,
            nodeGraphId: liveOnlyAdapter.graph?.id ?? null,
            stateGraphId: liveOnlyAdapter._state.graphId,
            registrationRootGraphId:
              liveOnlyAdapter._graphScope?.rootGraphId ?? null,
            registrationOwningGraphId:
              liveOnlyAdapter._graphScope?.owningGraphId ?? null
          }
        : {
            mismatch: `${ordered.length} stored nodes do not match ${adapters.size} live nodes`,
            mismatchKind: 'count_mismatch'
          }
    reportError(new Error('Graph serialization state mismatch'), {
      surface: 'graph',
      errorType: 'graph_serialization_state_mismatch',
      sentryMode: 'once_per_page',
      tags: { outcome: 'degraded' },
      context: {
        graphId: owner.id,
        rootGraphId: owner.rootGraph.id,
        ...mismatchDetails
      }
    })
    const nodes = sortNodes
      ? [...liveNodes].sort((a, b) => compareNodeIds(a.id, b.id))
      : liveNodes
    return nodes.map((node) => node.serialize())
  }
  return serialisers.map(({ adapter, state }) =>
    adapter.serialize === LGraphNode.prototype.serialize
      ? adapter.serializeFromStoreState(state)
      : adapter.serialize()
  )
}

function serialiseStoredGroups(owner: LGraph) {
  return owner._groups.map((group) => group.serialize())
}

function writeViewport(extra: LGraphExtra, graph: LGraph): LGraphExtra {
  const canvasDs = graph.list_of_graphcanvas?.at(0)?.ds
  const ds = LiteGraph.saveViewportWithGraph
    ? canvasDs && { scale: canvasDs.scale, offset: canvasDs.offset }
    : extra.ds
  return ds ? { ...extra, ds } : omit(extra, ['ds'])
}

function writeLegacyFavorites(extra: LGraphExtra, graph: LGraph): LGraphExtra {
  if (!graph.isRootGraph) return extra
  const favoritedWidgets = legacyFavoritedWidgets(
    graph,
    useWidgetFavoriteStore().entries(graph.id)
  )
  return favoritedWidgets
    ? { ...extra, favoritedWidgets }
    : omit(extra, ['favoritedWidgets'])
}

function writeLinkExtensions(
  extra: LGraphExtra,
  links: LLink[],
  reroutes: SerialisableReroute[] | undefined
): LGraphExtra {
  if (!reroutes?.length) return extra
  return {
    ...extra,
    linkExtensions: links
      .filter((link) => link.parentId !== undefined)
      .map((link) => ({ id: link.id, parentId: link.parentId }))
  }
}

function writeLinkPresentation(
  extra: LGraphExtra,
  documentLinks: SerialisableLLink[] | undefined,
  linkIds: ReadonlySet<LinkId>
): LGraphExtra {
  const linkPresentation = Object.fromEntries(
    (documentLinks ?? []).flatMap((link): [string, LinkPresentation][] => {
      const presentation = compactLinkPresentation(link)
      return presentation && linkIds.has(toLinkId(link.id))
        ? [[String(link.id), presentation]]
        : []
    })
  )
  if (!Object.keys(linkPresentation).length) return extra
  return { ...extra, linkPresentation }
}

function writeReroutes(
  extra: LGraphExtra,
  reroutes: SerialisableReroute[] | undefined
): LGraphExtra {
  return { ...extra, reroutes: reroutes?.length ? reroutes : undefined }
}

/** Builds the current-schema workflow document for a root graph. */
export function serializeGraphDocument(
  graph: LGraph,
  options?: GraphSerializeOptions
): SerialisedGraphDocument {
  const { id, revision, config, state } = graph

  const nodes = serialiseStoredNodes(graph, options?.sortNodes ?? false)
  const groups = serialiseStoredGroups(graph)
  const topology = serialiseOwnedTopology(graph)
  const withViewport = writeViewport({ ...graph.extra }, graph)
  const extra = writeLegacyFavorites(withViewport, graph)

  const data: SerialisedGraphDocument = {
    id,
    revision,
    version: GRAPH_SCHEMA_VERSION,
    config,
    state,
    groups,
    nodes,
    ...topology,
    extra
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
    graph.onSerialize?.bind(graph)
  )
}

/** Builds the 0.4-schema workflow JSON for a root graph. */
export function serializeWorkflow(
  graph: LGraph,
  options?: GraphSerializeOptions
): ISerialisedGraph {
  const {
    config,
    state,
    groups,
    nodes,
    links: documentLinks,
    reroutes,
    extra: documentExtra,
    extensions,
    floatingLinks,
    definitions
  } = graph.asSerialisable(options)
  const linkArray = [...graph.links.values()]
  const withLinkExtensions = writeLinkExtensions(
    documentExtra,
    linkArray,
    reroutes
  )
  const withPresentation = writeLinkPresentation(
    withLinkExtensions,
    documentLinks,
    new Set(graph.links.keys())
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
    version: LiteGraph.VERSION
  }
}

/** Builds the document for a subgraph definition. */
export function serializeSubgraphDocument(
  subgraph: Subgraph
): SerialisedSubgraphDocument {
  const topology = serialiseOwnedTopology(subgraph)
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
    nodes: serialiseStoredNodes(subgraph, false),
    groups: serialiseStoredGroups(subgraph),
    ...topology,
    links: topology.links ?? [],
    extra: subgraph.extra
  }
}
