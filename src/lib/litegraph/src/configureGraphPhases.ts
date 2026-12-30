import type { LGraph } from '@comfyorg/graph-model/entityRegistry'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { toGroupId } from '@comfyorg/graph-model/groupId'
import { parseLinkId, toLinkId } from '@comfyorg/graph-model/linkId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { toRerouteId } from '@comfyorg/graph-model/rerouteId'
import type {
  ISerialisedGraph,
  ISerialisedNode,
  SerialisableGraph,
  SerialisableReroute,
} from '@comfyorg/graph-model/serialisation'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'

import { restoreShadowedNodeId } from '@/core/graph/nodeShell/nodeShellState'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { useLinkStore } from '@/stores/linkStore'
import type { EndpointUpdate } from '@/stores/linkStore'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { usePreviewExposureStore } from '@/stores/previewExposureStore'
import { useRerouteStore } from '@/stores/rerouteStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

import {
  observeGroupId,
  observeLinkId,
  observeNodeId,
  observeRerouteId,
} from './idAllocation'
import type { LGraphState } from './idAllocation'
import { LGraphNode } from './LGraphNode'
import { LiteGraph } from './litegraphInstance'
import { LLink } from './LLink'
import { snapPoint } from './measure'
import { captureWidgetRestorationSlots } from './node/widgetsView'
import { ownPayload } from './ownedPayload'
import {
  countRequestedNodeIds,
  getRemintedEndpointPatch,
  recordUnambiguousRemint,
} from './remintLinkRemap'
import { runtimeOptional } from './utils/type'

export type ConfiguredGraphData = ISerialisedGraph | SerialisableGraph

export function cloneConfiguredGraphData<T extends ConfiguredGraphData>(
  data: T,
): T {
  return JSON.parse(JSON.stringify(data))
}

interface RestoredLinks {
  addedLinkIds: LinkId[]
  reroutes: SerialisableReroute[] | undefined
}

interface CreatedNodes {
  nodeDataMap: Map<NodeId, ISerialisedNode>
  realignmentDataMap: Map<NodeId, Pick<ISerialisedNode, 'id' | 'inputs'>>
  remintedIds: Map<NodeId, NodeId>
  missingNodeTypes: boolean
}

export function clearConfiguredGraphStores(graph: LGraph): void {
  const topologyScope = graphScopeOf(graph)
  if (graph.isRootGraph) {
    useLinkStore().clearGraph(topologyScope.rootGraphId)
    useLinkPresentationStore().clearGraph(topologyScope.rootGraphId)
    useRerouteStore().clearGraph(topologyScope.rootGraphId)
    useNodeDataStore().clearGraph(graph.id)
    useWidgetValueStore().clearGraph(graph.id)
    usePreviewExposureStore().clearGraph(graph.id)
    layoutStore.clearGraph(graph.id)
    return
  }
  useLinkStore().clearOwner(topologyScope)
  useLinkPresentationStore().clearOwner(topologyScope)
  useRerouteStore().clearOwner(topologyScope)
  useNodeDataStore().clearOwner(topologyScope)
}

export function restoreLinks(
  graph: LGraph,
  data: ConfiguredGraphData,
): RestoredLinks {
  return data.version === 0.4
    ? restoreLegacyLinks(graph, data)
    : restoreLinksWithState(graph, data)
}

function restoreLegacyLinks(
  graph: LGraph,
  data: ISerialisedGraph,
): RestoredLinks {
  const { extra } = data
  const addedLinkIds: LinkId[] = []
  if (Array.isArray(data.links)) {
    for (const linkData of data.links) {
      const link = LLink.createFromArray(linkData)
      if (graph._addLink(link)) addedLinkIds.push(link.id)
    }
  }
  restoreLegacyLinkExtras(graph, extra)
  return { addedLinkIds, reroutes: extra?.reroutes }
}

function restoreLegacyLinkExtras(
  graph: LGraph,
  extra: ISerialisedGraph['extra'],
): void {
  if (Array.isArray(extra?.linkExtensions)) {
    for (const linkEx of extra.linkExtensions) {
      const link = graph.links.get(linkEx.id)
      if (link) link.parentId = linkEx.parentId
    }
  }

  for (const [linkId, presentation] of Object.entries(
    extra?.linkPresentation ?? {},
  )) {
    const id = parseLinkId(linkId)
    if (id === undefined || !graph.links.has(id)) continue
    useLinkPresentationStore().patch(graphScopeOf(graph), id, presentation)
  }
}

function restoreLinksWithState(
  graph: LGraph,
  data: SerialisableGraph,
): RestoredLinks {
  observeSavedIdState(graph.state, runtimeOptional(data.state))

  const addedLinkIds: LinkId[] = []
  if (Array.isArray(data.links)) {
    for (const linkData of data.links) {
      const link = LLink.create(linkData)
      if (!graph._addLink(link)) continue
      addedLinkIds.push(link.id)
      useLinkPresentationStore().patch(graphScopeOf(graph), link.id, {
        hidden: linkData.hidden,
        label: linkData.label,
      })
    }
  }

  return { addedLinkIds, reroutes: data.reroutes }
}

function observeSavedIdState(
  state: LGraphState,
  saved: SerialisableGraph['state'] | undefined,
): void {
  if (!saved) return
  const lastGroupId = runtimeOptional(saved.lastGroupId)
  const lastLinkId = runtimeOptional(saved.lastLinkId)
  const lastNodeId = runtimeOptional(saved.lastNodeId)
  const lastRerouteId = runtimeOptional(saved.lastRerouteId)
  if (lastGroupId != null) observeGroupId(state, toGroupId(lastGroupId))
  if (lastLinkId != null) observeLinkId(state, toLinkId(lastLinkId))
  if (lastNodeId != null) observeNodeId(state, toNodeId(lastNodeId))
  if (lastRerouteId != null) observeRerouteId(state, toRerouteId(lastRerouteId))
}

export function restoreReroutes(
  graph: LGraph,
  reroutes: SerialisableReroute[] | undefined,
): void {
  if (!Array.isArray(reroutes)) return
  for (const rerouteData of reroutes) graph.setReroute(rerouteData)
}

export function observeSavedLastNodeId(
  graph: LGraph,
  data: ConfiguredGraphData,
): void {
  const savedLastNodeId =
    'last_node_id' in data ? runtimeOptional(data.last_node_id) : undefined
  if (savedLastNodeId != null)
    observeNodeId(graph.state, toNodeId(savedLastNodeId))
}

export function createConfiguredNodes(
  graph: LGraph,
  nodesData: ConfiguredGraphData['nodes'],
): CreatedNodes {
  const created: CreatedNodes = {
    nodeDataMap: new Map(),
    realignmentDataMap: new Map(),
    remintedIds: new Map(),
    missingNodeTypes: false,
  }
  graph._nodes = []
  if (!nodesData) return created

  const requestedIdCounts = countRequestedNodeIds(nodesData)
  for (const nodeInfo of nodesData) {
    ownPayload(nodeInfo)
    const createdNode = LiteGraph.createNode(nodeInfo.type, nodeInfo.title, {
      targetGraph: graph,
    })
    if (!createdNode) created.missingNodeTypes = true
    const requestedId = toNodeId(nodeInfo.id)
    const node = addLoadedNodeOrPlaceholder(
      graph,
      createdNode,
      nodeInfo,
      requestedId,
    )
    if (node.id !== requestedId) {
      recordUnambiguousRemint(
        created.remintedIds,
        requestedIdCounts,
        requestedId,
        node.id,
      )
    }
    created.nodeDataMap.set(node.id, nodeInfo)
    created.realignmentDataMap.set(node.id, {
      id: nodeInfo.id,
      inputs: nodeInfo.inputs?.map((input) => ({ ...input })),
    })
  }
  return created
}

function addLoadedNodeOrPlaceholder(
  graph: LGraph,
  createdNode: LGraphNode | null,
  nodeInfo: ISerialisedNode,
  requestedId: NodeId,
): LGraphNode {
  if (createdNode) {
    if (restoreShadowedNodeId(createdNode)) createdNode.id = requestedId
    captureWidgetRestorationSlots(createdNode)
    if (graph.add(createdNode, true)) return createdNode
  }
  const placeholder = createPlaceholderNode(nodeInfo)
  placeholder.id = requestedId
  captureWidgetRestorationSlots(placeholder)
  graph.add(placeholder, true)
  return placeholder
}

function createPlaceholderNode(nodeInfo: ISerialisedNode): LGraphNode {
  if (LiteGraph.debug)
    console.warn('Node not found or has errors:', nodeInfo.type)
  const placeholder = new LGraphNode('', nodeInfo.type)
  placeholder.last_serialization = nodeInfo
  placeholder.has_errors = true
  return placeholder
}

export function followRemintedLinkEndpoints(
  graph: LGraph,
  addedLinkIds: readonly LinkId[],
  remintedIds: ReadonlyMap<NodeId, NodeId>,
): boolean {
  if (remintedIds.size === 0) return true

  const endpointUpdates: EndpointUpdate[] = []
  for (const linkId of addedLinkIds) {
    const link = graph.links.get(linkId)
    if (!link) continue
    const patch = getRemintedEndpointPatch(link, remintedIds)
    if (patch) endpointUpdates.push({ topology: link._state, patch })
  }
  if (endpointUpdates.length === 0) return true

  const result = useLinkStore().updateEndpoints(
    graphScopeOf(graph),
    endpointUpdates,
  )
  if (result.ok) return true
  console.error('Failed to remap node-id link endpoints', result.error)
  return false
}

export function configureCreatedNodes(
  graph: LGraph,
  nodeDataMap: ReadonlyMap<NodeId, ISerialisedNode>,
): void {
  for (const [id, nodeData] of nodeDataMap) {
    const node = graph.getNodeById(id)
    if (!node) continue
    node.configure(nodeData)
    if (LiteGraph.alwaysSnapToGrid) snapConfiguredNode(graph, node)
  }
}

function snapConfiguredNode(graph: LGraph, node: LGraphNode): void {
  const snapTo = graph.getSnapToGridSize()
  node.snapToGrid(snapTo)

  const snappedSize: Point = [node.size[0], node.size[1]]
  snapPoint(snappedSize, snapTo, 'ceil')
  node.size = snappedSize
}

export function restoreFloatingLinks(
  graph: LGraph,
  floatingLinks: ConfiguredGraphData['floatingLinks'],
  remintedIds: ReadonlyMap<NodeId, NodeId>,
): void {
  if (!Array.isArray(floatingLinks)) return
  for (const linkData of floatingLinks) {
    const floatingLink = LLink.create(linkData)
    const patch = getRemintedEndpointPatch(floatingLink, remintedIds)
    if (patch) Object.assign(floatingLink._state, patch)
    if (
      graph.links.has(floatingLink.id) ||
      graph.floatingLinks.has(floatingLink.id)
    ) {
      floatingLink.id = toLinkId(-1)
    }
    if (!graph.addFloatingLink(floatingLink)) continue
    useLinkPresentationStore().patch(graphScopeOf(graph), floatingLink.id, {
      hidden: linkData.hidden,
      label: linkData.label,
    })
  }
}

export function dropUnusedReroutes(graph: LGraph): void {
  for (const reroute of graph.reroutes.values()) {
    if (reroute.totalLinks === 0) graph._removeReroute(reroute.id)
  }
}

export function restoreGroups(
  graph: LGraph,
  groups: ConfiguredGraphData['groups'],
): void {
  graph._groups.length = 0
  if (!groups) return
  for (const groupData of groups) {
    const group = new LiteGraph.LGraphGroup()
    group.configure(groupData)
    graph.add(group)
  }
}
