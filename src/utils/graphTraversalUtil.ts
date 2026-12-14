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
  parseNodeLocatorId,
  tryNormalizeNodeExecutionId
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

/**
 * The containing subgraph's id, or `null` when the node belongs to the root
 * graph. Locator/execution ids key root nodes by bare id, so a root-owned node —
 * or one whose root graph is not yet known — must map to `null`.
 */
export function subgraphIdFromState(
  state: Pick<NodeState, 'graphId'>,
  rootGraphId: UUID | undefined
): UUID | null {
  return rootGraphId && state.graphId !== rootGraphId ? state.graphId : null
}

/**
 * The locator id for a node described by its shell state.
 */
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

/**
 * Parses an execution ID into its component parts.
 *
 * @param executionId - The execution ID (e.g., "123:456:789" or "789")
 * @returns Array of node IDs in the path, or null if invalid
 */
export function parseExecutionId(executionId: string): string[] | null {
  if (!executionId || typeof executionId !== 'string') return null
  return executionId.split(':').filter((part) => part.length > 0)
}

/**
 * Extracts the local node ID from an execution ID.
 *
 * @param executionId - The execution ID (e.g., "123:456:789" or "789")
 * @returns The local node ID or null if invalid
 */
export function getLocalNodeIdFromExecutionId(
  executionId: string
): string | null {
  const parts = parseExecutionId(executionId)
  return parts ? parts[parts.length - 1] : null
}

/**
 * Extracts the subgraph path from an execution ID.
 *
 * @param executionId - The execution ID (e.g., "123:456:789" or "789")
 * @returns Array of subgraph node IDs (excluding the final node ID), or empty array
 */
export function getSubgraphPathFromExecutionId(executionId: string): string[] {
  const parts = parseExecutionId(executionId)
  return parts ? parts.slice(0, -1) : []
}

/**
 * Visits each node in a graph (non-recursive, single level).
 *
 * @param graph - The graph to visit nodes from
 * @param visitor - Function called for each node
 */
export function visitGraphNodes(
  graph: LGraph | Subgraph,
  visitor: (node: LGraphNode) => void
): void {
  for (const node of graph.nodes) {
    visitor(node)
  }
}

/**
 * Traverses a path of subgraphs to reach a target graph.
 *
 * @param startGraph - The graph to start from
 * @param path - Array of subgraph node IDs to traverse
 * @returns The target graph or null if path is invalid
 */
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

/**
 * Traverses all nodes in a graph hierarchy (including subgraphs) and invokes
 * a callback on each node that has the specified property.
 *
 * @param graph - The root graph to start traversal from
 * @param callbackProperty - The name of the callback property to invoke on each node
 */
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

/**
 * Maps a function over all nodes in a graph hierarchy (including subgraphs).
 * This is a pure functional traversal that doesn't mutate the graph.
 *
 * @param graph - The root graph to traverse
 * @param mapFn - Function to apply to each node
 * @returns Array of mapped results (excluding undefined values)
 */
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

/**
 * Maps a function over each unique node in a graph hierarchy. Subgraph
 * instances share their definition's nodes, so unlike {@link mapAllNodes}
 * each subgraph definition is visited once and cyclic subgraphs terminate.
 *
 * @param graph - The root graph to traverse
 * @param mapFn - Function to apply to each node
 * @returns Array of mapped results (excluding undefined values)
 */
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

/**
 * Executes a side-effect function on all nodes in a graph hierarchy.
 * This is for operations that modify nodes or perform side effects.
 *
 * @param graph - The root graph to traverse
 * @param fn - Function to execute on each node
 */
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

/**
 * Collects all nodes in a graph hierarchy (including subgraphs) into a flat array.
 *
 * @param graph - The root graph to collect nodes from
 * @param filter - Optional filter function to include only specific nodes
 * @returns Array of all nodes in the graph hierarchy
 */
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

/**
 * Finds a node by ID anywhere in the graph hierarchy.
 *
 * @param graph - The root graph to search
 * @param nodeId - The ID of the node to find
 * @returns The node if found, null otherwise
 */
export function findNodeInHierarchy(
  graph: LGraph | Subgraph,
  nodeId: string | number
): LGraphNode | null {
  const localNodeId = parseNodeId(nodeId)
  if (!localNodeId) return null

  // Check current graph
  const node = graph.getNodeById(localNodeId)
  if (node) return node

  // Search in subgraphs
  for (const node of graph.nodes) {
    if (isSubgraphNode(node)) {
      const found = findNodeInHierarchy(node.subgraph, nodeId)
      if (found) return found
    }
  }

  return null
}

/**
 * Find a subgraph by its UUID anywhere in the graph hierarchy.
 *
 * @param graph - The root graph to search
 * @param targetUuid - The UUID of the subgraph to find
 * @returns The subgraph if found, null otherwise
 */
export function findSubgraphByUuid(
  graph: LGraph | Subgraph,
  targetUuid: string
): Subgraph | null {
  // Fast O(1) lookup via the root graph's centralized subgraph registry.
  if ('subgraphs' in graph && graph.subgraphs instanceof Map) {
    return graph.subgraphs.get(targetUuid) ?? null
  }

  // Fallback: recursive traversal for non-root graphs without the registry.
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

/**
 * Iteratively finds the path of subgraph IDs to a target subgraph.
 * @param rootGraph The graph to start searching from.
 * @param targetId The ID of the subgraph to find.
 * @returns An array of subgraph IDs representing the path, or `null` if not found.
 */
export function findSubgraphPathById(
  rootGraph: LGraph,
  targetId: string
): string[] | null {
  const stack: { graph: LGraph | Subgraph; path: string[] }[] = [
    { graph: rootGraph, path: [] }
  ]

  while (stack.length > 0) {
    const { graph, path } = stack.pop()!

    // Check if graph exists and has _nodes property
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

/**
 * Iteratively finds the path of subgraph NODE ids (not subgraph UUIDs) to a
 * target subgraph - the address form node-scoped consumers need (e.g. the
 * agent write leg's interior `set_widget`, whose wire `path` is a resolved
 * node-id chain).
 * @param rootGraph The graph to start searching from.
 * @param targetUuid The UUID of the subgraph to find.
 * @returns Subgraph-node ids from the root down to the node whose definition
 * is the target, or `null` if not found.
 */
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

/**
 * Gets the root parent node associated with a hierarchical execution ID.
 * Both Group Nodes and Subgraph Nodes use hierarchical IDs (e.g. "rootId:childId:...").
 * The root parent is always located in the rootGraph.
 *
 * @param rootGraph - The root graph to search from
 * @param executionId - The execution ID (e.g., "123:456")
 * @returns The root parent node if found, null otherwise
 */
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

/**
 * Get a node by its execution ID from anywhere in the graph hierarchy.
 * Execution IDs use hierarchical format like "123:456:789" for nested nodes.
 *
 * @param rootGraph - The root graph to search from
 * @param executionId - The execution ID (e.g., "123:456:789" or "789")
 * @returns The node if found, null otherwise
 */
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

/**
 * Returns the execution ID for a node relative to the root graph.
 *
 * Root-level nodes return their ID directly (e.g. "42").
 * Nodes inside subgraphs return a colon-separated chain (e.g. "65:70:63").
 *
 * @param rootGraph - The root graph to resolve from
 * @param node - The node whose execution ID to compute
 * @returns The execution ID string, or null if the node has no graph
 */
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

/**
 * True when every ancestor container in the execution path is active
 * (not muted, not bypassed). Self is not checked — caller is expected to
 * have already verified the target node's own mode.
 *
 * For root-level nodes (single-segment execution ID) there are no
 * ancestors and the result is always true.
 *
 * Use after an initial full-graph scan to suppress missing-asset entries
 * whose enclosing subgraph is muted/bypassed. At scan time only each
 * node's own mode is checked; ancestor context is applied here so the
 * effect cascades to interior nodes without requiring every scanner to
 * carry the ancestor flag.
 */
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

/**
 * Predicate used after async verification resolves: a missing-asset
 * candidate is surfaceable when it is confirmed missing and its
 * enclosing subgraph is still active. Null `nodeId` (workflow-level
 * models) bypasses the ancestor check since it has no scope to
 * validate. Shared by the missing-model pipeline post-filter and its
 * async-resolution call site; missing media resolves scope through the
 * promoted-widget-aware `isMissingMediaCandidateActive` instead.
 */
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

/**
 * Returns the execution ID for a node identified by its (graph, nodeId) pair.
 *
 * Unlike {@link getExecutionIdByNode}, this does not rely on `node.graph`.
 * Use this when the node reference may be detached (e.g. inside
 * `onNodeRemoved`, which LiteGraph fires after clearing `node.graph`).
 *
 * @param rootGraph - The root graph to resolve from
 * @param graph     - The graph the node currently lives in (or lived in)
 * @param nodeId    - The local node ID within `graph`
 */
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

/**
 * Returns the execution ID for a node described by its shell state, without
 * requiring a pre-existing {@link LGraphNode} reference. Subgraph nodes return
 * the full colon-separated path (e.g. `"65:70:63"`). Falls back to the local id
 * if the node cannot be resolved.
 */
export function executionIdFromState(
  rootGraph: LGraph,
  state: Pick<NodeState, 'id' | 'graphId'>
): NodeExecutionId | null {
  const localNodeId = parseNodeId(state.id)
  if (!localNodeId) return null

  // A root-owned node has no ancestor path to encode, so its raw id can be
  // kept whole even when it contains a colon that isn't a subgraph-scope
  // prefix (comfy-multi-player's insert_workflow remapped ids, PM-1580) —
  // see `createLeafNodeExecutionId`. A node that IS meant to live inside a
  // subgraph still goes through the strict, segment-splitting path.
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

/**
 * Get a node by its locator ID from anywhere in the graph hierarchy.
 * For subgraph nodes, the format is `<subgraph-definition-uuid>:<node-id>` where
 * the node ID is a sequential integer, not a UUID.
 *
 * @param rootGraph - The root graph to search from
 * @param locatorId - The locator ID (e.g., "a1b2c3d4-e5f6-7890-abcd-ef1234567890:123" or "123")
 * @returns The node if found, null otherwise
 */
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

  // If no subgraph UUID, it's in the root graph
  if (!subgraphUuid) {
    return rootGraph.getNodeById(localNodeId) || null
  }

  // Find the subgraph with the matching UUID
  const targetSubgraph = findSubgraphByUuid(rootGraph, subgraphUuid)
  if (!targetSubgraph) return null

  return targetSubgraph.getNodeById(localNodeId) || null
}

/**
 * Convert execution context node IDs to NodeLocatorIds.
 * Uses traverseSubgraphPath to resolve the subgraph chain.
 *
 * @param rootGraph - The root graph to resolve against
 * @param nodeId - The node ID from execution context (could be execution ID like "123:456:789")
 * @returns The NodeLocatorId, or undefined if resolution fails
 */
export function executionIdToNodeLocatorId(
  rootGraph: LGraph | undefined,
  nodeId: string | number
): NodeLocatorId | undefined {
  const nodeIdStr = String(nodeId)

  if (!nodeIdStr.includes(':')) {
    // It's a top-level node ID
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

/** The execution IDs of every instance of the node at `locatorId` in `rootGraph`. */
export function executionIdsOfLocator(
  rootGraph: LGraph | undefined,
  locatorId: string
): NodeExecutionId[] {
  const parsed = parseNodeLocatorId(locatorId)
  if (!rootGraph || !parsed) return []
  const { subgraphUuid, localNodeId } = parsed
  if (!subgraphUuid) {
    const own = createLeafNodeExecutionId(localNodeId)
    return own ? [own] : []
  }

  function instancesIn(
    graph: LGraph | Subgraph,
    hostPath: readonly NodeId[]
  ): NodeExecutionId[] {
    return graph.nodes.flatMap((node) => {
      if (!node.isSubgraphNode()) return []
      const path = [...hostPath, node.id]
      const own =
        node.subgraph.id === subgraphUuid
          ? tryNormalizeNodeExecutionId([...path, localNodeId].join(':'))
          : null
      return [...(own ? [own] : []), ...instancesIn(node.subgraph, path)]
    })
  }
  return instancesIn(rootGraph, [])
}

/**
 * Finds the root graph from any graph in the hierarchy.
 *
 * @param graph - Any graph or subgraph in the hierarchy
 * @returns The root graph
 */
export function getRootGraph(graph: LGraph | Subgraph): LGraph | Subgraph {
  let current: LGraph | Subgraph = graph
  while ('rootGraph' in current) {
    current = current.rootGraph
  }
  return current
}

/**
 * Applies a function to all nodes whose type matches a subgraph ID.
 * Operates on the entire graph hierarchy starting from the root.
 *
 * @param rootGraph - The root graph to search in
 * @param subgraphId - The ID/type of the subgraph to match nodes against
 * @param fn - Function to apply to each matching node
 */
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

/**
 * Maps a function over all nodes whose type matches a subgraph ID.
 * Operates on the entire graph hierarchy starting from the root.
 *
 * @param rootGraph - The root graph to search in
 * @param subgraphId - The ID/type of the subgraph to match nodes against
 * @param mapFn - Function to apply to each matching node
 * @returns Array of mapped results
 */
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

/**
 * Gets all non-IO nodes from a subgraph (excludes SubgraphInputNode and SubgraphOutputNode).
 * These are the user-created nodes that can be safely removed when clearing a subgraph.
 *
 * @param subgraph - The subgraph to get non-IO nodes from
 * @returns Array of non-IO nodes (user-created nodes)
 */
export function getAllNonIoNodesInSubgraph(subgraph: Subgraph): LGraphNode[] {
  return subgraph.nodes.filter((node) => !isSubgraphIoNode(node))
}

/**
 * Options for traverseNodesDepthFirst function
 */
interface TraverseNodesOptions<T> {
  /** Function called for each node during traversal */
  visitor?: (node: LGraphNode, context: T) => T
  /** Initial context value */
  initialContext?: T
  /** Whether to traverse into subgraph nodes (default: true) */
  expandSubgraphs?: boolean
}

/**
 * Performs depth-first traversal of nodes and their subgraphs.
 * Generic visitor pattern that can be used for various node processing tasks.
 *
 * @param nodes - Starting nodes for traversal
 * @param options - Optional traversal configuration
 */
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

  // Initialize stack with starting nodes
  for (const node of nodes) {
    stack.push({ node, context: initialContext })
  }

  // Process stack iteratively (DFS)
  while (stack.length > 0) {
    const { node, context } = stack.pop()!

    // Visit node and get updated context for children
    const childContext = visitor(node, context)

    // If it's a subgraph and we should expand, add children to stack
    if (expandSubgraphs && isSubgraphNode(node)) {
      // Process children in reverse order to maintain left-to-right DFS processing
      // when popping from stack (LIFO). Iterate backwards to avoid array reversal.
      const children = node.subgraph.nodes
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push({ node: children[i], context: childContext })
      }
    }
  }
}

/**
 * Reduces all nodes in a graph hierarchy to a single value using a reducer function.
 * Single-pass traversal for efficient aggregation.
 *
 * @param graph - The root graph to traverse
 * @param reducer - Function that reduces each node into the accumulator
 * @param initialValue - The initial accumulator value
 * @returns The final reduced value
 */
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

/**
 * Options for collectFromNodes function
 */
interface CollectFromNodesOptions<T, C> {
  /** Function that returns data to collect for each node */
  collector?: (node: LGraphNode, context: C) => T | null
  /** Function that builds context for child nodes */
  contextBuilder?: (node: LGraphNode, parentContext: C) => C
  /** Initial context value */
  initialContext?: C
  /** Whether to traverse into subgraph nodes (default: true) */
  expandSubgraphs?: boolean
}

/**
 * Collects nodes with custom data during depth-first traversal.
 * Generic collector that can gather any type of data per node.
 *
 * @param nodes - Starting nodes for traversal
 * @param options - Optional collection configuration
 * @returns Array of collected data
 */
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

/**
 * Collects execution IDs for selected nodes and all their descendants.
 * Uses the generic DFS traversal with optimized string building.
 *
 * @param selectedNodes - The selected nodes to process
 * @returns Array of execution IDs for selected nodes and all nodes within selected subgraphs
 */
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

/**
 * Returns the set of local graph node IDs (as strings) for nodes that live in
 * `activeGraph` and whose execution ID appears in `executionIds`.
 *
 * @param rootGraph - The root graph used to resolve execution IDs
 * @param activeGraph - The currently-visible graph scope
 * @param executionIds - Set of execution IDs to look up
 * @returns Set of stringified local node IDs belonging to activeGraph
 */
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
