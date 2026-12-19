import type {
  LGraph,
  LGraphNode,
  Subgraph,
  SubgraphNode
} from '@comfyorg/graph-model/entityRegistry'

import { SUBGRAPH_INPUT_ID } from '@/lib/litegraph/src/constants'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import type {
  NodeExecutionId,
  NodeLocatorId
} from '@comfyorg/graph-model/nodeIdentification'
import {
  createLeafNodeExecutionId,
  createNodeExecutionId,
  createNodeLocatorId,
  getParentExecutionIds,
  parseNodeLocatorId
} from '@comfyorg/graph-model/nodeIdentification'
import { parseNodeId, toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import type { UUID } from '@/utils/uuid'
import type { PromotedWidgetExecutionSource } from '@/core/graph/subgraph/promotedWidgetTypes'

import { isSubgraphIoNode } from './typeGuardUtil'

type RuntimeGraphNode = Omit<LGraphNode, 'isSubgraphNode'> &
  Partial<Pick<LGraphNode, 'isSubgraphNode'>>

export function isSubgraphNode(node: RuntimeGraphNode): node is SubgraphNode {
  return node.isSubgraphNode?.call(node) ?? false
}

export function subgraphIdFromState(
  state: Pick<NodeState, 'graphId'>,
  rootGraphId: UUID | undefined
): UUID | null {
  return rootGraphId && state.graphId !== rootGraphId ? state.graphId : null
}

export function locatorIdFromState(
  state: Pick<NodeState, 'id' | 'graphId'>,
  rootGraphId: UUID | undefined
): NodeLocatorId | null {
  return createNodeLocatorId(subgraphIdFromState(state, rootGraphId), state.id)
}

function parseNodeIdPath(path: string[]): NodeId[] | null {
  const nodeIds = path.map(parseNodeId)
  return nodeIds.every((nodeId): nodeId is NodeId => nodeId !== null)
    ? nodeIds
    : null
}

function createExecutionIdFromPath(
  parentPath: string,
  nodeId: NodeId
): NodeExecutionId | null {
  const parentNodeIds = parseNodeIdPath(parentPath.split(':'))
  if (!parentNodeIds) return null

  return createNodeExecutionId([...parentNodeIds, nodeId])
}

export function parseExecutionId(executionId: string): string[] | null {
  if (!executionId || typeof executionId !== 'string') return null
  return executionId.split(':').filter((part) => part.length > 0)
}

export function getLocalNodeIdFromExecutionId(
  executionId: string
): string | null {
  const parts = parseExecutionId(executionId)
  return parts ? parts[parts.length - 1] : null
}

export function getSubgraphPathFromExecutionId(executionId: string): string[] {
  const parts = parseExecutionId(executionId)
  return parts ? parts.slice(0, -1) : []
}

export function visitGraphNodes(
  graph: LGraph | Subgraph,
  visitor: (node: LGraphNode) => void
): void {
  for (const node of graph.nodes) {
    visitor(node)
  }
}

export function traverseSubgraphPath(
  startGraph: LGraph | Subgraph,
  path: string[]
): LGraph | Subgraph | null {
  let currentGraph: LGraph | Subgraph = startGraph

  for (const nodeId of path) {
    const localNodeId = parseNodeId(nodeId)
    if (!localNodeId) return null

    const node = currentGraph.getNodeById(localNodeId)
    if (!node || !isSubgraphNode(node)) return null
    currentGraph = node.subgraph
  }

  return currentGraph
}

export function triggerCallbackOnAllNodes(
  graph: LGraph | Subgraph,
  callbackProperty: keyof LGraphNode
): void {
  forEachNode(graph, (node) => {
    const callback = node[callbackProperty]
    if (typeof callback === 'function') {
      callback.call(node)
    }
  })
}

export function mapAllNodes<T>(
  graph: LGraph | Subgraph,
  mapFn: (node: LGraphNode) => T | undefined
): T[] {
  return mapAllNodesWithVisited(graph, mapFn, new Set())
}

function mapAllNodesWithVisited<T>(
  graph: LGraph | Subgraph,
  mapFn: (node: LGraphNode) => T | undefined,
  visited: Set<LGraph | Subgraph>
): T[] {
  if (visited.has(graph)) return []
  visited.add(graph)

  const results: T[] = []

  visitGraphNodes(graph, (node) => {
    if (isSubgraphNode(node)) {
      results.push(...mapAllNodesWithVisited(node.subgraph, mapFn, visited))
    }

    const result = mapFn(node)
    if (result !== undefined) {
      results.push(result)
    }
  })

  visited.delete(graph)
  return results
}

export function mapUniqueNodes<T>(
  graph: LGraph | Subgraph,
  mapFn: (node: LGraphNode) => T | undefined
): T[] {
  return mapUnvisitedNodes(graph, mapFn, new Set([graph.id]))
}

function mapUnvisitedNodes<T>(
  graph: LGraph | Subgraph,
  mapFn: (node: LGraphNode) => T | undefined,
  visited: Set<string>
): T[] {
  const results: T[] = []

  visitGraphNodes(graph, (node) => {
    if (isSubgraphNode(node)) {
      const subgraphId = node.subgraph.id
      if (!visited.has(subgraphId)) {
        visited.add(subgraphId)
        results.push(...mapUnvisitedNodes(node.subgraph, mapFn, visited))
      }
    }

    const result = mapFn(node)
    if (result !== undefined) {
      results.push(result)
    }
  })

  return results
}

export function forEachNode(
  graph: LGraph | Subgraph,
  fn: (node: LGraphNode) => void
): void {
  forEachNodeWithVisited(graph, fn, new Set())
}

function forEachNodeWithVisited(
  graph: LGraph | Subgraph,
  fn: (node: LGraphNode) => void,
  visited: Set<LGraph | Subgraph>
): void {
  if (visited.has(graph)) return
  visited.add(graph)

  visitGraphNodes(graph, (node) => {
    if (isSubgraphNode(node)) {
      forEachNodeWithVisited(node.subgraph, fn, visited)
    }

    fn(node)
  })

  visited.delete(graph)
}

export function collectAllNodes(
  graph: LGraph | Subgraph,
  filter?: (node: LGraphNode) => boolean
): LGraphNode[] {
  return mapAllNodes(graph, (node) => {
    if (!filter || filter(node)) {
      return node
    }
    return undefined
  })
}

export function findNodeInHierarchy(
  graph: LGraph | Subgraph,
  nodeId: string | number
): LGraphNode | null {
  const localNodeId = parseNodeId(nodeId)
  if (!localNodeId) return null

  const node = graph.getNodeById(localNodeId)
  if (node) return node

  for (const node of graph.nodes) {
    if (isSubgraphNode(node)) {
      const found = findNodeInHierarchy(node.subgraph, nodeId)
      if (found) return found
    }
  }

  return null
}

export function findSubgraphByUuid(
  graph: LGraph | Subgraph,
  targetUuid: string
): Subgraph | null {
  if ('subgraphs' in graph && graph.subgraphs instanceof Map) {
    return graph.subgraphs.get(targetUuid) ?? null
  }

  for (const node of graph.nodes) {
    if (isSubgraphNode(node)) {
      if (node.subgraph.id === targetUuid) {
        return node.subgraph
      }
      const found = findSubgraphByUuid(node.subgraph, targetUuid)
      if (found) return found
    }
  }
  return null
}

export function findSubgraphPathById(
  rootGraph: LGraph,
  targetId: string
): string[] | null {
  const stack: { graph: LGraph | Subgraph; path: string[] }[] = [
    { graph: rootGraph, path: [] }
  ]

  while (stack.length > 0) {
    const { graph, path } = stack.pop()!

    for (const node of graph._nodes) {
      if (isSubgraphNode(node)) {
        const newPath = [...path, node.subgraph.id]
        if (node.subgraph.id === targetId) {
          return newPath
        }
        stack.push({ graph: node.subgraph, path: newPath })
      }
    }
  }

  return null
}

export function findSubgraphNodePathById(
  rootGraph: LGraph,
  targetUuid: string
): string[] | null {
  const stack: { graph: LGraph | Subgraph; path: string[] }[] = [
    { graph: rootGraph, path: [] }
  ]

  while (stack.length > 0) {
    const { graph, path } = stack.pop()!
    for (const node of graph._nodes) {
      if (isSubgraphNode(node)) {
        const newPath = [...path, String(node.id)]
        if (node.subgraph.id === targetUuid) {
          return newPath
        }
        stack.push({ graph: node.subgraph, path: newPath })
      }
    }
  }

  return null
}

export function getRootParentNode(
  rootGraph: LGraph,
  executionId: string
): LGraphNode | null {
  const parts = parseExecutionId(executionId)
  if (!parts || parts.length < 2) return null

  const parentId = parts[0]
  const localParentId = parseNodeId(parentId)
  if (!localParentId) return null

  return rootGraph.getNodeById(localParentId) || null
}

export function getNodeByExecutionId(
  rootGraph: LGraph,
  executionId: string
): LGraphNode | null {
  return resolveExecutionNode(rootGraph, executionId)?.node ?? null
}

interface ResolvedExecutionNode {
  graph: LGraph | Subgraph
  node: LGraphNode
}

function resolveExecutionNode(
  graph: LGraph | Subgraph,
  executionId: string
): ResolvedExecutionNode | null {
  for (
    let end = executionId.indexOf(':');
    end !== -1;
    end = executionId.indexOf(':', end + 1)
  ) {
    const host = graph.getNodeById(toNodeId(executionId.slice(0, end)))
    if (!host || !isSubgraphNode(host)) continue

    const nested = resolveExecutionNode(
      host.subgraph,
      executionId.slice(end + 1)
    )
    if (nested) return nested
  }

  const node = executionId ? graph.getNodeById(toNodeId(executionId)) : null
  return node ? { graph, node } : null
}

export function getExecutionIdByNode(
  rootGraph: LGraph,
  node: LGraphNode
): NodeExecutionId | null {
  if (!node.graph) return null

  if (node.graph === rootGraph || node.graph.isRootGraph) {
    return createNodeExecutionId([node.id])
  }

  const parentPath = findPartialExecutionPathToGraph(node.graph, rootGraph)
  if (parentPath === undefined) return null

  return createExecutionIdFromPath(parentPath, node.id)
}

export function isAncestorPathActive(
  rootGraph: LGraph | null | undefined,
  executionId: string
): boolean {
  if (!rootGraph) return true
  for (const ancestorId of getParentExecutionIds(executionId)) {
    const ancestor = getNodeByExecutionId(rootGraph, ancestorId)
    if (!ancestor) continue
    if (
      ancestor.mode === LGraphEventMode.NEVER ||
      ancestor.mode === LGraphEventMode.BYPASS
    ) {
      return false
    }
  }
  return true
}

export function isExecutionPathActive(
  rootGraph: LGraph | null | undefined,
  executionId: string
): boolean {
  if (!rootGraph) return true
  const node = getNodeByExecutionId(rootGraph, executionId)
  if (!node) return false
  if (
    node.mode === LGraphEventMode.NEVER ||
    node.mode === LGraphEventMode.BYPASS
  ) {
    return false
  }
  return isAncestorPathActive(rootGraph, executionId)
}

function getCandidateActivityExecutionId(candidate: {
  nodeId?: string | number | null | undefined
  sourceExecutionId?: string | number | null | undefined
}): string | null {
  const executionId = candidate.sourceExecutionId ?? candidate.nodeId
  return executionId == null ? null : String(executionId)
}

export function isCandidateScopeActive(
  rootGraph: LGraph | null | undefined,
  candidate: {
    nodeId?: string | number | null | undefined
    sourceExecutionId?: string | number | null | undefined
    promotedSources?: readonly PromotedWidgetExecutionSource[]
  }
): boolean {
  if (candidate.promotedSources) {
    return candidate.promotedSources.some((source) =>
      isExecutionPathActive(rootGraph, source.executionId)
    )
  }
  const executionId = getCandidateActivityExecutionId(candidate)
  return executionId == null || isExecutionPathActive(rootGraph, executionId)
}

export function isMissingCandidateActive(
  rootGraph: LGraph | null | undefined,
  candidate: {
    nodeId?: string | number | null | undefined
    sourceExecutionId?: string | number | null | undefined
    isMissing?: boolean | undefined
    promotedSources?: readonly PromotedWidgetExecutionSource[]
  }
): boolean {
  if (candidate.isMissing !== true) return false
  return isCandidateScopeActive(rootGraph, candidate)
}

export function getExecutionIdForNodeInGraph(
  rootGraph: LGraph,
  graph: LGraph | Subgraph,
  nodeId: string | number
): NodeExecutionId | null {
  const localNodeId = parseNodeId(nodeId)
  if (!localNodeId) return null

  const localExecutionId = createNodeExecutionId([localNodeId])
  if (graph === rootGraph || graph.isRootGraph) return localExecutionId

  const parentPath = findPartialExecutionPathToGraph(graph, rootGraph)
  if (parentPath === undefined) return localExecutionId

  return createExecutionIdFromPath(parentPath, localNodeId) ?? localExecutionId
}

export function executionIdFromState(
  rootGraph: LGraph,
  state: Pick<NodeState, 'id' | 'graphId'>
): NodeExecutionId | null {
  const localNodeId = parseNodeId(state.id)
  if (!localNodeId) return null

  const fallback = subgraphIdFromState(state, rootGraph.id)
    ? createNodeExecutionId([localNodeId])
    : createLeafNodeExecutionId(localNodeId)

  const locatorId = locatorIdFromState(state, rootGraph.id)
  const node = locatorId && getNodeByLocatorId(rootGraph, locatorId)
  if (!node) return fallback

  return getExecutionIdByNode(rootGraph, node) ?? fallback
}

export function getNodeByState(
  rootGraph: LGraph,
  state: Pick<NodeState, 'id' | 'graphId'>
): LGraphNode | null {
  const graph =
    state.graphId === rootGraph.id
      ? rootGraph
      : findSubgraphByUuid(rootGraph, state.graphId)
  return graph?.getNodeById(state.id) ?? null
}

export function getNodeByLocatorId(
  rootGraph: LGraph,
  locatorId: string
): LGraphNode | null {
  const parsedIds = parseNodeLocatorId(locatorId)
  if (!parsedIds) {
    const leafNodeId = parseNodeId(locatorId)
    return leafNodeId ? rootGraph.getNodeById(leafNodeId) || null : null
  }

  const { subgraphUuid, localNodeId } = parsedIds

  if (!subgraphUuid) {
    return rootGraph.getNodeById(localNodeId) || null
  }

  const targetSubgraph = findSubgraphByUuid(rootGraph, subgraphUuid)
  if (!targetSubgraph) return null

  return targetSubgraph.getNodeById(localNodeId) || null
}

export function executionIdToNodeLocatorId(
  rootGraph: LGraph | undefined,
  nodeId: string | number
): NodeLocatorId | undefined {
  const nodeIdStr = String(nodeId)

  if (!nodeIdStr.includes(':')) {
    const localNodeId = parseNodeId(nodeIdStr)
    if (!localNodeId) return undefined

    return createNodeLocatorId(null, localNodeId)
  }

  if (!rootGraph) return undefined
  const resolved = resolveExecutionNode(rootGraph, nodeIdStr)
  if (!resolved) return undefined

  const subgraphUuid = resolved.graph === rootGraph ? null : resolved.graph.id
  return createNodeLocatorId(subgraphUuid, resolved.node.id)
}

export function getRootGraph(graph: LGraph | Subgraph): LGraph | Subgraph {
  let current: LGraph | Subgraph = graph
  while ('rootGraph' in current) {
    current = current.rootGraph
  }
  return current
}

export function forEachSubgraphNode(
  rootGraph: LGraph | Subgraph | null | undefined,
  subgraphId: string | null | undefined,
  fn: (node: LGraphNode) => void
): void {
  if (!rootGraph || !subgraphId) return

  forEachNode(rootGraph, (node) => {
    if (node.type === subgraphId) {
      fn(node)
    }
  })
}

export function mapSubgraphNodes<T>(
  rootGraph: LGraph | Subgraph | null | undefined,
  subgraphId: string | null | undefined,
  mapFn: (node: LGraphNode) => T
): T[] {
  if (!rootGraph || !subgraphId) return []

  return mapAllNodes(rootGraph, (node) => {
    if (node.type === subgraphId) {
      return mapFn(node)
    }
    return undefined
  })
}

export function getAllNonIoNodesInSubgraph(subgraph: Subgraph): LGraphNode[] {
  return subgraph.nodes.filter((node) => !isSubgraphIoNode(node))
}

interface TraverseNodesOptions<T> {
  visitor?: (node: LGraphNode, context: T) => T
  initialContext?: T
  expandSubgraphs?: boolean
}

export function traverseNodesDepthFirst<T = void>(
  nodes: LGraphNode[],
  options?: TraverseNodesOptions<T>
): void {
  const visitor = options?.visitor ?? (() => undefined as T)
  const initialContext =
    options?.initialContext === undefined
      ? (undefined as T)
      : options.initialContext
  const expandSubgraphs = options?.expandSubgraphs ?? true
  type StackItem = { node: LGraphNode; context: T }
  const stack: StackItem[] = []

  for (const node of nodes) {
    stack.push({ node, context: initialContext })
  }

  while (stack.length > 0) {
    const { node, context } = stack.pop()!

    const childContext = visitor(node, context)

    if (expandSubgraphs && isSubgraphNode(node)) {
      pushChildrenSoFirstChildPopsFirst(
        stack,
        node.subgraph.nodes,
        childContext
      )
    }
  }
}

function pushChildrenSoFirstChildPopsFirst<T>(
  stack: { node: LGraphNode; context: T }[],
  children: readonly LGraphNode[],
  context: T
): void {
  for (let i = children.length - 1; i >= 0; i--) {
    stack.push({ node: children[i], context })
  }
}

export function reduceAllNodes<T>(
  graph: LGraph | Subgraph,
  reducer: (accumulator: T, node: LGraphNode) => T,
  initialValue: T
): T {
  let result = initialValue
  forEachNode(graph, (node) => {
    result = reducer(result, node)
  })
  return result
}

interface CollectFromNodesOptions<T, C> {
  collector?: (node: LGraphNode, context: C) => T | null
  contextBuilder?: (node: LGraphNode, parentContext: C) => C
  initialContext?: C
  expandSubgraphs?: boolean
}

export function collectFromNodes<T = LGraphNode, C = void>(
  nodes: LGraphNode[],
  options?: CollectFromNodesOptions<T, C>
): T[] {
  const {
    collector = (node: LGraphNode) => node as T,
    contextBuilder = () => undefined as C,
    initialContext,
    expandSubgraphs = true
  } = options || {}
  const results: T[] = []

  traverseNodesDepthFirst(nodes, {
    visitor: (node, context) => {
      const data = collector(node, context)
      if (data !== null) {
        results.push(data)
      }
      return contextBuilder(node, context)
    },
    initialContext,
    expandSubgraphs
  })

  return results
}

export function getExecutionIdsForSelectedNodes(
  selectedNodes: LGraphNode[],
  startGraph = selectedNodes[0]?.graph
): NodeExecutionId[] {
  if (!startGraph) return []
  const rootGraph = startGraph.rootGraph
  const parentPath = startGraph.isRootGraph
    ? ''
    : findPartialExecutionPathToGraph(startGraph, rootGraph)
  if (parentPath === undefined) return []

  function buildExecId(
    node: LGraphNode,
    parentExecutionId: string | null
  ): NodeExecutionId | null {
    if (!parentExecutionId) return createLeafNodeExecutionId(node.id)

    return createExecutionIdFromPath(parentExecutionId, node.id)
  }
  return collectFromNodes<NodeExecutionId, string | null>(selectedNodes, {
    collector: buildExecId,
    contextBuilder: buildExecId,
    initialContext: parentPath,
    expandSubgraphs: true
  })
}

export function getActiveGraphNodeIds(
  rootGraph: LGraph,
  activeGraph: LGraph | Subgraph,
  executionIds: Set<NodeExecutionId>
): Set<string> {
  const ids = new Set<string>()
  for (const executionId of executionIds) {
    const graphNode = getNodeByExecutionId(rootGraph, executionId)
    if (graphNode?.graph === activeGraph) {
      ids.add(String(graphNode.id))
    }
  }
  return ids
}

function findPartialExecutionPathToGraph(
  target: LGraph,
  root: LGraph
): string | undefined {
  for (const node of root.nodes) {
    if (!node.isSubgraphNode()) continue

    if (node.subgraph === target) return node.id

    const subpath = findPartialExecutionPathToGraph(target, node.subgraph)
    if (subpath !== undefined) return node.id + ':' + subpath
  }
  return undefined
}

type InputLink = ReturnType<LGraphNode['getInputLink']>

export function resolveInputSourceNode(
  node: LGraphNode,
  slot: number,
  host?: SubgraphNode
): LGraphNode | undefined {
  const link = node.getInputLink(slot)
  if (link?.origin_id === SUBGRAPH_INPUT_ID) {
    return host?.subgraph === node.graph
      ? resolveHostInputSourceNode(host, link.origin_slot)
      : undefined
  }
  return followSubgraphOutputs(node.getInputNode(slot), link)
}

function resolveHostInputSourceNode(
  host: SubgraphNode,
  slot: number
): LGraphNode | undefined {
  const graph = host.graph
  const link = graph ? inputLink(graph, host.id, slot) : undefined
  if (!graph || !link) return undefined
  return followSubgraphOutputs(graph.getNodeById(link.origin_id), link)
}

function followSubgraphOutputs(
  source: LGraphNode | null,
  sourceLink: InputLink | undefined
): LGraphNode | undefined {
  let upstream = source
  let link = sourceLink
  const visited = new Set<LGraphNode>()

  while (upstream?.isSubgraphNode()) {
    if (!link || visited.has(upstream)) return undefined
    visited.add(upstream)

    const resolved = upstream.resolveSubgraphOutputLink(link.origin_slot)
    if (!resolved) return undefined

    upstream = resolved.outputNode ?? null
    link = resolved.link
  }

  return upstream ?? undefined
}
