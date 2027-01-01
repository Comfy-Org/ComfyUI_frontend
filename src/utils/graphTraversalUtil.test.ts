import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
// oxlint-disable no-misused-spread
import { assert, describe, expect, it, vi } from 'vitest'

import type {
  LGraph,
  Subgraph,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import {
  collectAllNodes,
  collectFromNodes,
  findNodeInHierarchy,
  findSubgraphByUuid,
  forEachNode,
  forEachSubgraphNode,
  getAllNonIoNodesInSubgraph,
  getExecutionIdsForSelectedNodes,
  getLocalNodeIdFromExecutionId,
  getNodeByExecutionId,
  getNodeByLocatorId,
  getNodeByState,
  getRootGraph,
  getSubgraphPathFromExecutionId,
  executionIdFromState,
  locatorIdFromState,
  mapAllNodes,
  mapSubgraphNodes,
  mapUniqueNodes,
  parseExecutionId,
  traverseNodesDepthFirst,
  traverseSubgraphPath,
  triggerCallbackOnAllNodes,
  visitGraphNodes,
  getExecutionIdByNode,
  getExecutionIdForNodeInGraph,
  isAncestorPathActive,
  isCandidateScopeActive,
  isExecutionPathActive,
  isMissingCandidateActive,
  findSubgraphNodePathById,
  executionIdToNodeLocatorId,
  executionIdsOfLocator,
} from '@/utils/graphTraversalUtil'

import { createMockLGraphNode } from './__tests__/litegraphTestUtils'

// Mock node factory
function createMockNode(
  id: string | number,
  options: {
    isSubgraph?: boolean
    subgraph?: Subgraph
    callback?: () => void
    graph?: LGraph
  } = {},
): LGraphNode {
  const node = createMockLGraphNode({
    id: toNodeId(id),
    isSubgraphNode: options.isSubgraph ? () => true : undefined,
    subgraph: options.subgraph,
    onExecutionStart: options.callback,
    graph: options.graph,
  }) satisfies Partial<LGraphNode>
  options.graph?.nodes.push(node)
  return node
}

// Mock graph factory
const ROOT_GRAPH_ID = '00000000-0000-4000-8000-0000000000ff'

function createMockGraph(nodes: LGraphNode[]): LGraph {
  return {
    id: ROOT_GRAPH_ID,
    _nodes: nodes,
    nodes: nodes,
    isRootGraph: true,
    getNodeById: (id) => nodes.find((n) => String(n.id) === String(id)) || null,
  } satisfies Partial<LGraph> as LGraph
}

// Mock subgraph factory
function createMockSubgraph(
  id: string,
  nodes: LGraphNode[],
  rootGraph?: LGraph,
): Subgraph {
  const graph = {
    id,
    _nodes: nodes,
    nodes: nodes,
    isRootGraph: false,
    rootGraph,
    getNodeById: (nodeId) =>
      nodes.find((n) => String(n.id) === String(nodeId)) || null,
  } satisfies Partial<Subgraph> as Subgraph
  return graph
}

describe('graphTraversalUtil', () => {
  describe('executionIdsOfLocator', () => {
    it.for([
      { cycle: 'self', reference: (definition: Subgraph) => definition },
      {
        cycle: 'ancestor',
        reference: (definition: Subgraph) =>
          createMockSubgraph('ancestor-cycle', [
            createMockNode(4, { isSubgraph: true, subgraph: definition }),
          ]),
      },
    ])(
      'terminates on a $cycle cycle while retaining sibling instances',
      ({ reference }) => {
        const nodes: LGraphNode[] = []
        const definition = createMockSubgraph(
          '00000000-0000-4000-8000-000000000001',
          nodes,
        )
        nodes.push(
          Object.assign(new LGraphNode('leaf'), { id: toNodeId(10) }),
          createMockNode(3, {
            isSubgraph: true,
            subgraph: reference(definition),
          }),
        )
        const root = createMockGraph([
          createMockNode(1, { isSubgraph: true, subgraph: definition }),
          createMockNode(2, { isSubgraph: true, subgraph: definition }),
        ])

        expect(executionIdsOfLocator(root, `${definition.id}:10`)).toEqual([
          '1:10',
          '2:10',
        ])
      },
    )
  })

  describe('invalid raw node IDs', () => {
    it('returns null instead of throwing', () => {
      const graph = createMockGraph([])

      expect(findNodeInHierarchy(graph, '')).toBeNull()
      expect(getExecutionIdForNodeInGraph(graph, graph, '')).toBeNull()
      expect(
        executionIdFromState(graph, {
          id: toNodeId(''),
          graphId: ROOT_GRAPH_ID,
        }),
      ).toBeNull()
    })
  })

  describe('findSubgraphNodePathById', () => {
    it('returns the subgraph-NODE id chain, not the subgraph uuids', () => {
      const inner = createMockSubgraph('inner-uuid', [])
      const innerNode = createMockNode('27', {
        isSubgraph: true,
        subgraph: inner,
      })
      const outer = createMockSubgraph('outer-uuid', [innerNode])
      const outerNode = createMockNode('57', {
        isSubgraph: true,
        subgraph: outer,
      })
      const root = createMockGraph([outerNode])

      expect(findSubgraphNodePathById(root, 'inner-uuid')).toEqual(['57', '27'])
      expect(findSubgraphNodePathById(root, 'outer-uuid')).toEqual(['57'])
    })

    it('returns null for a definition not reachable from the root', () => {
      const root = createMockGraph([createMockNode('1')])

      expect(findSubgraphNodePathById(root, 'nowhere-uuid')).toBeNull()
    })
  })

  describe('Pure utility functions', () => {
    describe('parseExecutionId', () => {
      it('should parse simple execution ID', () => {
        expect(parseExecutionId('123')).toEqual(['123'])
      })

      it('should parse complex execution ID', () => {
        expect(parseExecutionId('123:456:789')).toEqual(['123', '456', '789'])
      })

      it('should handle empty parts', () => {
        expect(parseExecutionId('123::789')).toEqual(['123', '789'])
      })

      it('should return null for invalid input', () => {
        expect(parseExecutionId('')).toBeNull()
        expect(parseExecutionId(null!)).toBeNull()
        expect(parseExecutionId(undefined!)).toBeNull()
      })
    })

    describe('getLocalNodeIdFromExecutionId', () => {
      it('should extract local node ID from simple ID', () => {
        expect(getLocalNodeIdFromExecutionId('123')).toBe('123')
      })

      it('should extract local node ID from complex ID', () => {
        expect(getLocalNodeIdFromExecutionId('123:456:789')).toBe('789')
      })

      it('should return null for invalid input', () => {
        expect(getLocalNodeIdFromExecutionId('')).toBeNull()
      })
    })

    describe('getSubgraphPathFromExecutionId', () => {
      it('should return empty array for root node', () => {
        expect(getSubgraphPathFromExecutionId('123')).toEqual([])
      })

      it('should return subgraph path for nested node', () => {
        expect(getSubgraphPathFromExecutionId('123:456:789')).toEqual([
          '123',
          '456',
        ])
      })

      it('should return empty array for invalid input', () => {
        expect(getSubgraphPathFromExecutionId('')).toEqual([])
      })
    })

    describe('visitGraphNodes', () => {
      it('should visit all nodes in graph', () => {
        const visited: number[] = []
        const nodes = [createMockNode(1), createMockNode(2), createMockNode(3)]
        const graph = createMockGraph(nodes)

        visitGraphNodes(graph, (node) => {
          visited.push(Number(node.id))
        })

        expect(visited).toEqual([1, 2, 3])
      })

      it('should handle empty graph', () => {
        const visited: number[] = []
        const graph = createMockGraph([])

        visitGraphNodes(graph, (node) => {
          visited.push(Number(node.id))
        })

        expect(visited).toEqual([])
      })
    })

    describe('traverseSubgraphPath', () => {
      it('should return start graph for empty path', () => {
        const graph = createMockGraph([])
        const result = traverseSubgraphPath(graph, [])
        expect(result).toBe(graph)
      })

      it('should traverse single level', () => {
        const subgraph = createMockSubgraph('sub-uuid', [])
        const node = createMockNode('1', { isSubgraph: true, subgraph })
        const graph = createMockGraph([node])

        const result = traverseSubgraphPath(graph, ['1'])
        expect(result).toBe(subgraph)
      })

      it('should traverse multiple levels', () => {
        const deepSubgraph = createMockSubgraph('deep-uuid', [])
        const midNode = createMockNode('2', {
          isSubgraph: true,
          subgraph: deepSubgraph,
        })
        const midSubgraph = createMockSubgraph('mid-uuid', [midNode])
        const topNode = createMockNode('1', {
          isSubgraph: true,
          subgraph: midSubgraph,
        })
        const graph = createMockGraph([topNode])

        const result = traverseSubgraphPath(graph, ['1', '2'])
        expect(result).toBe(deepSubgraph)
      })

      it('should return null for invalid path', () => {
        const graph = createMockGraph([createMockNode('1')])
        const result = traverseSubgraphPath(graph, ['999'])
        expect(result).toBeNull()
      })
    })
  })

  describe('Main functions', () => {
    describe('triggerCallbackOnAllNodes', () => {
      it('should trigger callbacks on all nodes in a flat graph', () => {
        const callback1 = vi.fn()
        const callback2 = vi.fn()

        const node1 = createMockNode(1, { callback: callback1 })
        const node2 = createMockNode(2, { callback: callback2 })
        const node3 = createMockNode(3) // No callback

        const graph = createMockGraph([node1, node2, node3])

        triggerCallbackOnAllNodes(graph, 'onExecutionStart')

        expect(callback1).toHaveBeenCalledOnce()
        expect(callback2).toHaveBeenCalledOnce()
      })

      it('should trigger callbacks on nodes in subgraphs', () => {
        const callback1 = vi.fn()
        const callback2 = vi.fn()
        const callback3 = vi.fn()

        // Create a subgraph with one node
        const subNode = createMockNode(100, { callback: callback3 })
        const subgraph = createMockSubgraph('sub-uuid', [subNode])

        // Create main graph with two nodes, one being a subgraph
        const node1 = createMockNode(1, { callback: callback1 })
        const node2 = createMockNode(2, {
          isSubgraph: true,
          subgraph,
          callback: callback2,
        })

        const graph = createMockGraph([node1, node2])

        triggerCallbackOnAllNodes(graph, 'onExecutionStart')

        expect(callback1).toHaveBeenCalledOnce()
        expect(callback2).toHaveBeenCalledOnce()
        expect(callback3).toHaveBeenCalledOnce()
      })

      it('should handle nested subgraphs', () => {
        const callbacks = [vi.fn(), vi.fn(), vi.fn(), vi.fn()]

        // Create deeply nested structure
        const deepNode = createMockNode(300, { callback: callbacks[3] })
        const deepSubgraph = createMockSubgraph('deep-uuid', [deepNode])

        const midNode1 = createMockNode(200, { callback: callbacks[2] })
        const midNode2 = createMockNode(201, {
          isSubgraph: true,
          subgraph: deepSubgraph,
        })
        const midSubgraph = createMockSubgraph('mid-uuid', [midNode1, midNode2])

        const node1 = createMockNode(1, { callback: callbacks[0] })
        const node2 = createMockNode(2, {
          isSubgraph: true,
          subgraph: midSubgraph,
          callback: callbacks[1],
        })

        const graph = createMockGraph([node1, node2])

        triggerCallbackOnAllNodes(graph, 'onExecutionStart')

        callbacks.forEach((cb) => expect(cb).toHaveBeenCalledOnce())
      })
    })

    describe('collectAllNodes', () => {
      it('should collect all nodes from a flat graph', () => {
        const nodes = [createMockNode(1), createMockNode(2), createMockNode(3)]

        const graph = createMockGraph(nodes)
        const collected = collectAllNodes(graph)

        expect(collected).toHaveLength(3)
        expect(collected.map((n) => Number(n.id))).toEqual([1, 2, 3])
      })

      it('should collect nodes from subgraphs', () => {
        const subNode = createMockNode(100)
        const subgraph = createMockSubgraph('sub-uuid', [subNode])

        const nodes = [
          createMockNode(1),
          createMockNode(2, { isSubgraph: true, subgraph }),
        ]

        const graph = createMockGraph(nodes)
        const collected = collectAllNodes(graph)

        expect(collected).toHaveLength(3)
        expect(collected.map((n) => Number(n.id))).toContain(100)
      })

      it('should filter nodes when filter function provided', () => {
        const nodes = [createMockNode(1), createMockNode(2), createMockNode(3)]

        const graph = createMockGraph(nodes)
        const collected = collectAllNodes(graph, (node) => Number(node.id) > 1)

        expect(collected).toHaveLength(2)
        expect(collected.map((n) => Number(n.id))).toEqual([2, 3])
      })
    })

    describe('mapAllNodes', () => {
      it('should map over all nodes in a flat graph', () => {
        const nodes = [createMockNode(1), createMockNode(2), createMockNode(3)]
        const graph = createMockGraph(nodes)

        const results = mapAllNodes(graph, (node) => Number(node.id))

        expect(results).toEqual([1, 2, 3])
      })

      it('should map over nodes in subgraphs', () => {
        const subNode = createMockNode(100)
        const subgraph = createMockSubgraph('sub-uuid', [subNode])

        const nodes = [
          createMockNode(1),
          createMockNode(2, { isSubgraph: true, subgraph }),
        ]

        const graph = createMockGraph(nodes)
        const results = mapAllNodes(graph, (node) => Number(node.id))

        expect(results).toHaveLength(3)
        expect(results).toContain(100)
      })

      it('should exclude undefined results', () => {
        const nodes = [createMockNode(1), createMockNode(2), createMockNode(3)]
        const graph = createMockGraph(nodes)

        const results = mapAllNodes(graph, (node) => {
          return Number(node.id) > 1 ? Number(node.id) : undefined
        })

        expect(results).toEqual([2, 3])
      })

      it('should handle deeply nested structures', () => {
        const deepNode = createMockNode(300)
        const deepSubgraph = createMockSubgraph('deep-uuid', [deepNode])

        const midNode = createMockNode(200)
        const midSubgraphNode = createMockNode(201, {
          isSubgraph: true,
          subgraph: deepSubgraph,
        })
        const midSubgraph = createMockSubgraph('mid-uuid', [
          midNode,
          midSubgraphNode,
        ])

        const nodes = [
          createMockNode(1),
          createMockNode(2, { isSubgraph: true, subgraph: midSubgraph }),
        ]

        const graph = createMockGraph(nodes)
        const results = mapAllNodes(graph, (node) => `node-${node.id}`)

        expect(results).toHaveLength(5)
        expect(results).toContain('node-300')
      })

      it('terminates on a self-referencing subgraph', () => {
        const innerNodes: LGraphNode[] = []
        const subgraph = createMockSubgraph('self-cycle-uuid', innerNodes)
        innerNodes.push(
          createMockNode(10, { isSubgraph: true, subgraph }),
          createMockNode(11),
        )

        const graph = createMockGraph([
          createMockNode(1, { isSubgraph: true, subgraph }),
        ])

        const results = mapAllNodes(graph, (node) => Number(node.id))

        expect(results).toEqual([10, 11, 1])
      })

      it('terminates on an ancestor subgraph reference', () => {
        const firstNodes: LGraphNode[] = []
        const first = createMockSubgraph('first-cycle-uuid', firstNodes)
        const second = createMockSubgraph('second-cycle-uuid', [
          createMockNode(20, { isSubgraph: true, subgraph: first }),
        ])
        firstNodes.push(
          createMockNode(10, { isSubgraph: true, subgraph: second }),
        )
        const graph = createMockGraph([
          createMockNode(1, { isSubgraph: true, subgraph: first }),
        ])

        expect(mapAllNodes(graph, (node) => Number(node.id))).toEqual([
          20, 10, 1,
        ])
      })

      it('visits a shared subgraph for each sibling host node', () => {
        const innerNode = createMockNode(100)
        const subgraph = createMockSubgraph('shared-uuid', [innerNode])

        const graph = createMockGraph([
          createMockNode(1, { isSubgraph: true, subgraph }),
          createMockNode(2, { isSubgraph: true, subgraph }),
        ])

        const results = mapAllNodes(graph, (node) => Number(node.id))

        expect(results).toEqual([100, 1, 100, 2])
      })
    })

    describe('mapUniqueNodes', () => {
      it('visits a shared subgraph definition once', () => {
        const innerNode = createMockNode(100)
        const subgraph = createMockSubgraph('shared-uuid', [innerNode])

        const graph = createMockGraph([
          createMockNode(1, { isSubgraph: true, subgraph }),
          createMockNode(2, { isSubgraph: true, subgraph }),
        ])

        expect(mapUniqueNodes(graph, (node) => Number(node.id))).toEqual([
          100, 1, 2,
        ])
      })

      it('terminates on cyclic subgraphs', () => {
        const innerNodes: LGraphNode[] = []
        const subgraph = createMockSubgraph('cycle-uuid', innerNodes)
        innerNodes.push(
          createMockNode(10, { isSubgraph: true, subgraph }),
          createMockNode(11),
        )

        const graph = createMockGraph([
          createMockNode(1, { isSubgraph: true, subgraph }),
        ])

        expect(mapUniqueNodes(graph, (node) => Number(node.id))).toEqual([
          10, 11, 1,
        ])
      })
    })

    describe('forEachNode', () => {
      it('should execute function on all nodes in a flat graph', () => {
        const nodes = [createMockNode(1), createMockNode(2), createMockNode(3)]
        const graph = createMockGraph(nodes)

        const visited: number[] = []
        forEachNode(graph, (node) => {
          visited.push(Number(node.id))
        })

        expect(visited).toHaveLength(3)
        expect(visited).toContain(1)
        expect(visited).toContain(2)
        expect(visited).toContain(3)
      })

      it('should execute function on nodes in subgraphs', () => {
        const subNode = createMockNode(100)
        const subgraph = createMockSubgraph('sub-uuid', [subNode])

        const nodes = [
          createMockNode(1),
          createMockNode(2, { isSubgraph: true, subgraph }),
        ]

        const graph = createMockGraph(nodes)

        const visited: number[] = []
        forEachNode(graph, (node) => {
          visited.push(Number(node.id))
        })

        expect(visited).toHaveLength(3)
        expect(visited).toContain(100)
      })

      it('should allow node mutations', () => {
        const nodes = [createMockNode(1), createMockNode(2), createMockNode(3)]
        const graph = createMockGraph(nodes)

        // Add a title property to each node
        forEachNode(graph, (node) => {
          node.title = `Node ${node.id}`
        })

        expect(nodes[0]).toHaveProperty('title', 'Node 1')
        expect(nodes[1]).toHaveProperty('title', 'Node 2')
        expect(nodes[2]).toHaveProperty('title', 'Node 3')
      })

      it('should handle node type matching for subgraph references', () => {
        const subgraphId = 'my-subgraph-123'
        const nodes = [
          createMockNode(1),
          { ...createMockNode(2), type: subgraphId } as LGraphNode,
          createMockNode(3),
          { ...createMockNode(4), type: subgraphId } as LGraphNode,
        ]
        const graph = createMockGraph(nodes)

        const matchingNodes: number[] = []
        forEachNode(graph, (node) => {
          if (node.type === subgraphId) {
            matchingNodes.push(Number(node.id))
          }
        })

        expect(matchingNodes).toEqual([2, 4])
      })

      it('terminates on a self-referencing subgraph', () => {
        const innerNodes: LGraphNode[] = []
        const subgraph = createMockSubgraph('self-cycle-uuid', innerNodes)
        innerNodes.push(
          createMockNode(10, { isSubgraph: true, subgraph }),
          createMockNode(11),
        )

        const graph = createMockGraph([
          createMockNode(1, { isSubgraph: true, subgraph }),
        ])

        const visited: number[] = []
        forEachNode(graph, (node) => {
          visited.push(Number(node.id))
        })

        expect(visited).toEqual([10, 11, 1])
      })

      it('terminates on an ancestor subgraph reference', () => {
        const firstNodes: LGraphNode[] = []
        const first = createMockSubgraph('first-cycle-uuid', firstNodes)
        const second = createMockSubgraph('second-cycle-uuid', [
          createMockNode(20, { isSubgraph: true, subgraph: first }),
        ])
        firstNodes.push(
          createMockNode(10, { isSubgraph: true, subgraph: second }),
        )
        const graph = createMockGraph([
          createMockNode(1, { isSubgraph: true, subgraph: first }),
        ])

        const visited: number[] = []
        forEachNode(graph, (node) => {
          visited.push(Number(node.id))
        })

        expect(visited).toEqual([20, 10, 1])
      })

      it('visits a shared subgraph for each sibling host node', () => {
        const innerNode = createMockNode(100)
        const subgraph = createMockSubgraph('shared-uuid', [innerNode])

        const graph = createMockGraph([
          createMockNode(1, { isSubgraph: true, subgraph }),
          createMockNode(2, { isSubgraph: true, subgraph }),
        ])

        const visited: number[] = []
        forEachNode(graph, (node) => {
          visited.push(Number(node.id))
        })

        expect(visited).toEqual([100, 1, 100, 2])
      })
    })

    describe('findNodeInHierarchy', () => {
      it('should find node in root graph', () => {
        const nodes = [createMockNode(1), createMockNode(2), createMockNode(3)]

        const graph = createMockGraph(nodes)
        const found = findNodeInHierarchy(graph, 2)

        expect(found).toBeTruthy()
        expect(Number(found?.id)).toBe(2)
      })

      it('should find node in subgraph', () => {
        const subNode = createMockNode(100)
        const subgraph = createMockSubgraph('sub-uuid', [subNode])

        const nodes = [
          createMockNode(1),
          createMockNode(2, { isSubgraph: true, subgraph }),
        ]

        const graph = createMockGraph(nodes)
        const found = findNodeInHierarchy(graph, 100)

        expect(found).toBeTruthy()
        expect(Number(found?.id)).toBe(100)
      })

      it('should return null for non-existent node', () => {
        const nodes = [createMockNode(1), createMockNode(2)]
        const graph = createMockGraph(nodes)

        const found = findNodeInHierarchy(graph, 999)
        expect(found).toBeNull()
      })
    })

    describe('findSubgraphByUuid', () => {
      it('should find subgraph by UUID', () => {
        const targetUuid = 'target-uuid'
        const subgraph = createMockSubgraph(targetUuid, [])

        const nodes = [
          createMockNode(1),
          createMockNode(2, { isSubgraph: true, subgraph }),
        ]

        const graph = createMockGraph(nodes)
        const found = findSubgraphByUuid(graph, targetUuid)

        expect(found).toBe(subgraph)
        expect(found?.id).toBe(targetUuid)
      })

      it('should find nested subgraph', () => {
        const targetUuid = 'deep-uuid'
        const deepSubgraph = createMockSubgraph(targetUuid, [])

        const midSubgraph = createMockSubgraph('mid-uuid', [
          createMockNode(200, { isSubgraph: true, subgraph: deepSubgraph }),
        ])

        const graph = createMockGraph([
          createMockNode(1, { isSubgraph: true, subgraph: midSubgraph }),
        ])

        const found = findSubgraphByUuid(graph, targetUuid)

        expect(found).toBe(deepSubgraph)
        expect(found?.id).toBe(targetUuid)
      })

      it('should return null for non-existent UUID', () => {
        const subgraph = createMockSubgraph('some-uuid', [])
        const graph = createMockGraph([
          createMockNode(1, { isSubgraph: true, subgraph }),
        ])

        const found = findSubgraphByUuid(graph, 'non-existent-uuid')
        expect(found).toBeNull()
      })
    })

    describe('getNodeByExecutionId', () => {
      const remappedNodeId =
        'insert:0fbd38ecb13037d0b3b0ca78b8a20a5a:root:node:9'

      it('should find node in root graph', () => {
        const nodes = [createMockNode('123'), createMockNode('456')]

        const graph = createMockGraph(nodes)
        const found = getNodeByExecutionId(graph, '123')

        expect(found).toBeTruthy()
        expect(found?.id).toBe('123')
      })

      it('should find node in subgraph using execution path', () => {
        const targetNode = createMockNode('789')
        const subgraph = createMockSubgraph('sub-uuid', [targetNode])

        const subgraphNode = createMockNode('456', {
          isSubgraph: true,
          subgraph,
        })

        const graph = createMockGraph([createMockNode('123'), subgraphNode])

        const found = getNodeByExecutionId(graph, '456:789')

        expect(found).toBe(targetNode)
        expect(found?.id).toBe('789')
      })

      it('should handle deeply nested execution paths', () => {
        const targetNode = createMockNode('999')
        const deepSubgraph = createMockSubgraph('deep-uuid', [targetNode])

        const midNode = createMockNode('456', {
          isSubgraph: true,
          subgraph: deepSubgraph,
        })
        const midSubgraph = createMockSubgraph('mid-uuid', [midNode])

        const topNode = createMockNode('123', {
          isSubgraph: true,
          subgraph: midSubgraph,
        })

        const graph = createMockGraph([topNode])

        const found = getNodeByExecutionId(graph, '123:456:999')

        expect(found).toBe(targetNode)
        expect(found?.id).toBe('999')
      })

      it('should return null for invalid path', () => {
        const subgraph = createMockSubgraph('sub-uuid', [createMockNode('789')])
        const graph = createMockGraph([
          createMockNode('456', { isSubgraph: true, subgraph }),
        ])

        // Wrong path - node 123 doesn't exist
        const found = getNodeByExecutionId(graph, '123:789')
        expect(found).toBeNull()
      })

      it('should return null for invalid execution ID', () => {
        const graph = createMockGraph([createMockNode('123')])
        const found = getNodeByExecutionId(graph, '')
        expect(found).toBeNull()
      })

      it('finds a root node whose id contains execution path delimiters', () => {
        const targetNode = createMockNode(remappedNodeId)
        const graph = createMockGraph([targetNode])

        expect(getNodeByExecutionId(graph, remappedNodeId)).toBe(targetNode)
      })

      it('finds an interior node below a colon-bearing subgraph host id', () => {
        const targetNode = createMockNode('7')
        const subgraph = createMockSubgraph('sub-uuid', [targetNode])
        const host = createMockNode(remappedNodeId, {
          isSubgraph: true,
          subgraph,
        })
        const graph = createMockGraph([host])

        expect(getNodeByExecutionId(graph, `${remappedNodeId}:7`)).toBe(
          targetNode,
        )
      })
    })

    describe('getExecutionIdByNode', () => {
      it('should return node id if graph is rootGraph', () => {
        const node = createMockNode('123')
        const graph = createMockGraph([node])
        node.graph = graph
        const execId = getExecutionIdByNode(graph, node)
        expect(execId).toBe('123')
      })

      it('should return path using subgraph nodes if deeply nested', () => {
        const targetNode = createMockNode('999')
        const deepSubgraph = createMockSubgraph('deep-uuid', [targetNode])

        const midNode = createMockNode('456', {
          isSubgraph: true,
          subgraph: deepSubgraph,
        })
        const midSubgraph = createMockSubgraph('mid-uuid', [midNode])

        const topNode = createMockNode('123', {
          isSubgraph: true,
          subgraph: midSubgraph,
        })

        const rootGraph = createMockGraph([topNode])

        // set up parent graphs
        ;(midSubgraph as Subgraph & { rootGraph: LGraph }).rootGraph = rootGraph
        ;(
          deepSubgraph as Subgraph & { rootGraph: LGraph | Subgraph }
        ).rootGraph = midSubgraph

        // also need a way for nodes to point to their parent graphs
        // assuming node.graph === graph
        targetNode.graph = deepSubgraph
        midNode.graph = midSubgraph
        topNode.graph = rootGraph

        const execId = getExecutionIdByNode(rootGraph, targetNode)
        expect(execId).toBe('123:456:999')
      })
    })

    describe('getExecutionIdForNodeInGraph', () => {
      it('returns local id when graph is rootGraph', () => {
        const node = createMockNode('42')
        const rootGraph = createMockGraph([node])
        expect(getExecutionIdForNodeInGraph(rootGraph, rootGraph, '42')).toBe(
          '42',
        )
      })

      it('returns local id when graph.isRootGraph is true', () => {
        const node = createMockNode('42')
        const rootGraph = createMockGraph([node])
        const otherRoot = createMockGraph([])
        expect(getExecutionIdForNodeInGraph(otherRoot, rootGraph, '42')).toBe(
          '42',
        )
      })

      it('builds parentPath:nodeId for a single-level subgraph', () => {
        const interior = createMockNode('63')
        const subgraph = createMockSubgraph('sub-uuid', [interior])
        const subgraphNode = createMockNode('65', {
          isSubgraph: true,
          subgraph,
        })
        const rootGraph = createMockGraph([subgraphNode])

        expect(getExecutionIdForNodeInGraph(rootGraph, subgraph, '63')).toBe(
          '65:63',
        )
      })

      it('builds nested parentPath:nodeId for deeply-nested subgraph', () => {
        const interior = createMockNode('999')
        const deep = createMockSubgraph('deep', [interior])
        const midNode = createMockNode('456', {
          isSubgraph: true,
          subgraph: deep,
        })
        const mid = createMockSubgraph('mid', [midNode])
        const topNode = createMockNode('123', {
          isSubgraph: true,
          subgraph: mid,
        })
        const rootGraph = createMockGraph([topNode])

        expect(getExecutionIdForNodeInGraph(rootGraph, deep, '999')).toBe(
          '123:456:999',
        )
      })

      it('works when node is detached (node.graph = null)', () => {
        // This is the primary use case — onNodeRemoved fires after
        // LiteGraph nulls node.graph, but the hook closure still has
        // the local graph instance, which is enough.
        const interior = createMockNode('63')
        const subgraph = createMockSubgraph('sub-uuid', [interior])
        const subgraphNode = createMockNode('65', {
          isSubgraph: true,
          subgraph,
        })
        const rootGraph = createMockGraph([subgraphNode])
        interior.graph = null

        expect(
          getExecutionIdForNodeInGraph(rootGraph, subgraph, interior.id),
        ).toBe('65:63')
      })

      it('falls back to local id when graph is not reachable from root', () => {
        const interior = createMockNode('63')
        const orphanSubgraph = createMockSubgraph('orphan', [interior])
        const rootGraph = createMockGraph([])

        expect(
          getExecutionIdForNodeInGraph(rootGraph, orphanSubgraph, '63'),
        ).toBe('63')
      })
    })

    describe('isAncestorPathActive', () => {
      function makeActiveSubgraph(id: string, nodes: LGraphNode[]) {
        return createMockSubgraph(id, nodes)
      }

      it('returns true for root-level nodes (no ancestors)', () => {
        const node = createMockNode('42')
        const rootGraph = createMockGraph([node])
        expect(isAncestorPathActive(rootGraph, '42')).toBe(true)
      })

      it('returns true when all ancestor containers are active', () => {
        const interior = createMockNode('63')
        const subgraph = makeActiveSubgraph('sub', [interior])
        const container = createMockNode('65', {
          isSubgraph: true,
          subgraph,
        })
        // container mode defaults to ALWAYS (active)
        const rootGraph = createMockGraph([container])

        expect(isAncestorPathActive(rootGraph, '65:63')).toBe(true)
      })

      it('returns false when the immediate parent container is bypassed', () => {
        const interior = createMockNode('63')
        const subgraph = makeActiveSubgraph('sub', [interior])
        const container = createMockLGraphNode({
          id: 65,
          isSubgraphNode: () => true,
          subgraph,
          mode: LGraphEventMode.BYPASS,
        }) satisfies Partial<LGraphNode>
        const rootGraph = createMockGraph([container])

        expect(isAncestorPathActive(rootGraph, '65:63')).toBe(false)
      })

      it('returns false when an outer ancestor is muted (deeply nested)', () => {
        const interior = createMockNode('999')
        const deep = makeActiveSubgraph('deep', [interior])
        const midNode = createMockNode('456', {
          isSubgraph: true,
          subgraph: deep,
        })
        const mid = makeActiveSubgraph('mid', [midNode])
        const topNode = createMockLGraphNode({
          id: 123,
          isSubgraphNode: () => true,
          subgraph: mid,
          mode: LGraphEventMode.NEVER,
        }) satisfies Partial<LGraphNode>
        const rootGraph = createMockGraph([topNode])

        expect(isAncestorPathActive(rootGraph, '123:456:999')).toBe(false)
      })

      it('returns true when ancestor node cannot be resolved (defensive)', () => {
        const rootGraph = createMockGraph([])
        // Unknown ancestor ID "99" — not found, treated as active.
        expect(isAncestorPathActive(rootGraph, '99:63')).toBe(true)
      })

      it('returns true when rootGraph is null/undefined', () => {
        expect(isAncestorPathActive(null, '65:63')).toBe(true)
        expect(isAncestorPathActive(undefined, '65:63')).toBe(true)
      })
    })

    describe('isExecutionPathActive', () => {
      it('returns false when the target node itself is bypassed', () => {
        const node = createMockLGraphNode({
          id: 42,
          mode: LGraphEventMode.BYPASS,
        }) satisfies Partial<LGraphNode>
        const rootGraph = createMockGraph([node])

        expect(isExecutionPathActive(rootGraph, '42')).toBe(false)
      })

      it('returns false when an ancestor container is bypassed', () => {
        const interior = createMockNode('63')
        const subgraph = createMockSubgraph('sub', [interior])
        const container = createMockLGraphNode({
          id: 65,
          isSubgraphNode: () => true,
          subgraph,
          mode: LGraphEventMode.BYPASS,
        }) satisfies Partial<LGraphNode>
        const rootGraph = createMockGraph([container])

        expect(isExecutionPathActive(rootGraph, '65:63')).toBe(false)
      })
    })

    describe('isMissingCandidateActive', () => {
      function makeBypassedContainer(interiorId: string) {
        const interior = createMockNode(interiorId)
        const subgraph = createMockSubgraph('sub', [interior])
        const container = createMockLGraphNode({
          id: 65,
          isSubgraphNode: () => true,
          subgraph,
          mode: LGraphEventMode.BYPASS,
        }) satisfies Partial<LGraphNode>
        return createMockGraph([container])
      }

      it('surfaces confirmed missing candidates under active ancestors', () => {
        const interior = createMockNode('63')
        const subgraph = createMockSubgraph('sub', [interior])
        const container = createMockNode('65', {
          isSubgraph: true,
          subgraph,
        })
        const rootGraph = createMockGraph([container])
        expect(
          isMissingCandidateActive(rootGraph, {
            nodeId: toNodeId('65:63'),
            isMissing: true,
          }),
        ).toBe(true)
      })

      it('drops confirmed missing candidates whose ancestor is bypassed (cloud .then race)', () => {
        // Mirrors the reopen gap: pipeline-start filter passed, then
        // the user bypassed the container during verification, and the
        // async resolver must not resurface the candidate.
        const rootGraph = makeBypassedContainer('63')
        expect(
          isMissingCandidateActive(rootGraph, {
            nodeId: toNodeId('65:63'),
            isMissing: true,
          }),
        ).toBe(false)
      })

      it('drops unverified candidates (isMissing !== true)', () => {
        const rootGraph = createMockGraph([])
        expect(
          isMissingCandidateActive(rootGraph, {
            nodeId: toNodeId('1'),
            isMissing: undefined,
          }),
        ).toBe(false)
        expect(
          isMissingCandidateActive(rootGraph, {
            nodeId: toNodeId('1'),
            isMissing: false,
          }),
        ).toBe(false)
      })

      it('keeps workflow-level candidates (nodeId == null) when confirmed missing', () => {
        const rootGraph = makeBypassedContainer('63')
        expect(
          isMissingCandidateActive(rootGraph, {
            nodeId: undefined,
            isMissing: true,
          }),
        ).toBe(true)
      })

      it('uses sourceExecutionId for host-keyed promoted candidates', () => {
        const rootGraph = makeBypassedContainer('63')
        expect(
          isMissingCandidateActive(rootGraph, {
            nodeId: '65',
            sourceExecutionId: '65:63',
            isMissing: true,
          }),
        ).toBe(false)
      })
    })

    describe('isCandidateScopeActive', () => {
      it('uses sourceExecutionId before nodeId', () => {
        const rootNode = createMockNode('65')
        const sourceNode = createMockLGraphNode({
          id: 42,
          mode: LGraphEventMode.BYPASS,
        }) satisfies Partial<LGraphNode>
        const rootGraph = createMockGraph([rootNode, sourceNode])

        expect(
          isCandidateScopeActive(rootGraph, {
            nodeId: '65',
            sourceExecutionId: '42',
          }),
        ).toBe(false)
      })
    })

    describe('executionIdFromState', () => {
      it('should return the correct execution ID for a normal node', () => {
        const node = createMockNode('123')
        const graph = createMockGraph([node])
        node.graph = graph
        const execId = executionIdFromState(graph, {
          id: toNodeId(123),
          graphId: ROOT_GRAPH_ID,
        })
        expect(execId).toBe('123')
      })

      it('should fallback to stringified nodeData id if node cannot be resolved', () => {
        const graph = createMockGraph([])
        const execId = executionIdFromState(graph, {
          id: toNodeId(777),
          graphId: ROOT_GRAPH_ID,
        })
        expect(execId).toBe('777')
      })

      it('regression: keeps a root-level node id whole when it carries a colon that is not a subgraph-scope prefix (PM-1580)', () => {
        // comfy-multi-player's insert_workflow remaps every inserted node's
        // id to a derived string with colons unrelated to subgraph scoping
        // (insert:<opId>:root:node:<originalId>). Neither branch below has a
        // live node to resolve, so this exercises the same
        // `createLeafNodeExecutionId` fallback both take.
        const graph = createMockGraph([])
        const rawId = 'insert:abc123:root:node:5'
        const execId = executionIdFromState(graph, {
          id: toNodeId(rawId),
          graphId: ROOT_GRAPH_ID,
        })
        expect(execId).toBe(rawId)
      })

      it('should return full execution ID for node inside a subgraph', () => {
        const targetNode = createMockNode('999')
        const subgraphUuid = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
        const subgraph = createMockSubgraph(subgraphUuid, [targetNode])
        const topNode = createMockNode('123', {
          isSubgraph: true,
          subgraph,
        })
        const rootGraph = createMockGraph([topNode])

        ;(subgraph as Subgraph & { rootGraph: LGraph }).rootGraph = rootGraph
        targetNode.graph = subgraph
        topNode.graph = rootGraph

        const execId = executionIdFromState(rootGraph, {
          id: toNodeId(999),
          graphId: subgraphUuid,
        })

        expect(execId).toBe('123:999')
      })
    })

    describe('locatorIdFromState', () => {
      it('should return the bare id for a root-graph node', () => {
        const locatorId = locatorIdFromState(
          { id: toNodeId(123), graphId: ROOT_GRAPH_ID },
          ROOT_GRAPH_ID,
        )
        expect(locatorId).toBe('123')
      })

      it('should return the subgraph-prefixed id for a subgraph-owned node', () => {
        const subgraphUuid = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
        const locatorId = locatorIdFromState(
          { id: toNodeId(999), graphId: subgraphUuid },
          ROOT_GRAPH_ID,
        )
        expect(locatorId).toBe(`${subgraphUuid}:999`)
      })

      it('regression: resolves a non-null locator id for a root-level id carrying a colon that is not a subgraph-scope prefix (PM-1580)', () => {
        // comfy-multi-player's insert_workflow remaps every inserted node's
        // id to a derived string with colons unrelated to subgraph scoping
        // (insert:<opId>:root:node:<originalId>).
        const rawId = 'insert:abc123:root:node:5'
        const locatorId = locatorIdFromState(
          { id: toNodeId(rawId), graphId: ROOT_GRAPH_ID },
          ROOT_GRAPH_ID,
        )
        expect(locatorId).toBe('~root:insert%3Aabc123%3Aroot%3Anode%3A5')
      })

      it('encodes a colon-bearing id when the node is subgraph-owned', () => {
        const subgraphUuid = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
        const rawId = 'insert:abc123:root:node:5'
        const locatorId = locatorIdFromState(
          { id: toNodeId(rawId), graphId: subgraphUuid },
          ROOT_GRAPH_ID,
        )
        expect(locatorId).toBe(
          `~subgraph:${subgraphUuid}:insert%3Aabc123%3Aroot%3Anode%3A5`,
        )
      })
    })

    describe('getNodeByState', () => {
      it('uses graph identity to disambiguate colon-bearing node IDs', () => {
        const subgraphUuid = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
        const nodeId = toNodeId(`${subgraphUuid}:node:5`)
        const rootNode = createMockNode(nodeId)
        const interiorNode = createMockNode(nodeId)
        const subgraph = createMockSubgraph(subgraphUuid, [interiorNode])
        const graph = createMockGraph([
          rootNode,
          createMockNode('456', { isSubgraph: true, subgraph }),
        ])

        expect(
          getNodeByState(graph, { id: nodeId, graphId: ROOT_GRAPH_ID }),
        ).toBe(rootNode)
        expect(
          getNodeByState(graph, { id: nodeId, graphId: subgraphUuid }),
        ).toBe(interiorNode)
      })
    })

    describe('getNodeByLocatorId', () => {
      it('should find node in root graph', () => {
        const nodes = [createMockNode('123'), createMockNode('456')]

        const graph = createMockGraph(nodes)
        const found = getNodeByLocatorId(graph, '123')

        expect(found).toBeTruthy()
        expect(found?.id).toBe('123')
      })

      it('should find node in subgraph using subgraph locator format', () => {
        const targetUuid = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
        const targetNode = createMockNode('789')
        const subgraph = createMockSubgraph(targetUuid, [targetNode])

        const graph = createMockGraph([
          createMockNode('123'),
          createMockNode('456', { isSubgraph: true, subgraph }),
        ])

        const locatorId = `${targetUuid}:789`
        const found = getNodeByLocatorId(graph, locatorId)

        expect(found).toBe(targetNode)
        expect(found?.id).toBe('789')
      })

      it('should return null for invalid locator ID', () => {
        const graph = createMockGraph([createMockNode('123')])

        const found = getNodeByLocatorId(graph, 'invalid:::format')
        expect(found).toBeNull()
      })

      it('should return null when subgraph UUID not found', () => {
        const subgraph = createMockSubgraph('some-uuid', [
          createMockNode('789'),
        ])
        const graph = createMockGraph([
          createMockNode('456', { isSubgraph: true, subgraph }),
        ])

        const locatorId = 'non-existent-uuid:789'
        const found = getNodeByLocatorId(graph, locatorId)
        expect(found).toBeNull()
      })
    })

    describe('getRootGraph', () => {
      it('should return the same graph if it is already root', () => {
        const graph = createMockGraph([])
        expect(getRootGraph(graph)).toBe(graph)
      })

      it('should return root graph from subgraph', () => {
        const rootGraph = createMockGraph([])
        const subgraph = createMockSubgraph('sub-uuid', [])
        ;(subgraph as Subgraph & { rootGraph: LGraph }).rootGraph = rootGraph

        expect(getRootGraph(subgraph)).toBe(rootGraph)
      })

      it('should return root graph from deeply nested subgraph', () => {
        const rootGraph = createMockGraph([])
        const midSubgraph = createMockSubgraph('mid-uuid', [])
        const deepSubgraph = createMockSubgraph('deep-uuid', [])
        ;(midSubgraph as Subgraph & { rootGraph: LGraph }).rootGraph = rootGraph
        ;(
          deepSubgraph as Subgraph & { rootGraph: LGraph | Subgraph }
        ).rootGraph = midSubgraph

        expect(getRootGraph(deepSubgraph)).toBe(rootGraph)
      })
    })

    describe('forEachSubgraphNode', () => {
      it('should apply function to all nodes matching subgraph type', () => {
        const subgraphId = 'my-subgraph-123'
        const nodes = [
          createMockNode(1),
          { ...createMockNode(2), type: subgraphId } as LGraphNode,
          createMockNode(3),
          { ...createMockNode(4), type: subgraphId } as LGraphNode,
        ]
        const graph = createMockGraph(nodes)

        const matchingIds: number[] = []
        forEachSubgraphNode(graph, subgraphId, (node) => {
          matchingIds.push(Number(node.id))
        })

        expect(matchingIds).toEqual([2, 4])
      })

      it('should work with root graph directly', () => {
        const subgraphId = 'target-subgraph'
        const rootNodes = [
          { ...createMockNode(1), type: subgraphId } as LGraphNode,
          createMockNode(2),
          { ...createMockNode(3), type: subgraphId } as LGraphNode,
        ]
        const rootGraph = createMockGraph(rootNodes)

        const matchingIds: number[] = []
        forEachSubgraphNode(rootGraph, subgraphId, (node) => {
          matchingIds.push(Number(node.id))
        })

        expect(matchingIds).toEqual([1, 3])
      })

      it('should handle null inputs gracefully', () => {
        const fn = vi.fn()

        forEachSubgraphNode(null, 'id', fn)
        forEachSubgraphNode(createMockGraph([]), null, fn)
        forEachSubgraphNode(null, null, fn)

        expect(fn).not.toHaveBeenCalled()
      })

      it('should allow node mutations like title updates', () => {
        const subgraphId = 'my-subgraph'
        const nodes = [
          { ...createMockNode(1), type: subgraphId } as LGraphNode,
          { ...createMockNode(2), type: subgraphId } as LGraphNode,
          createMockNode(3),
        ]
        const graph = createMockGraph(nodes)

        forEachSubgraphNode(graph, subgraphId, (node) => {
          node.title = 'Updated Title'
        })

        expect(nodes[0]).toHaveProperty('title', 'Updated Title')
        expect(nodes[1]).toHaveProperty('title', 'Updated Title')
        expect(nodes[2]).not.toHaveProperty('title', 'Updated Title')
      })
    })

    describe('mapSubgraphNodes', () => {
      it('should map over nodes matching subgraph type', () => {
        const subgraphId = 'my-subgraph-123'
        const nodes = [
          createMockNode(1),
          { ...createMockNode(2), type: subgraphId } as LGraphNode,
          createMockNode(3),
          { ...createMockNode(4), type: subgraphId } as LGraphNode,
        ]
        const graph = createMockGraph(nodes)

        const results = mapSubgraphNodes(graph, subgraphId, (node) =>
          Number(node.id),
        )

        expect(results).toEqual([2, 4])
      })

      it('should return empty array for null inputs', () => {
        expect(mapSubgraphNodes(null, 'id', (n) => n.id)).toEqual([])
        expect(
          mapSubgraphNodes(createMockGraph([]), null, (n) => n.id),
        ).toEqual([])
      })

      it('should work with complex transformations', () => {
        const subgraphId = 'target'
        const nodes = [
          { ...createMockNode(1), type: subgraphId } as LGraphNode,
          { ...createMockNode(2), type: 'other' } as LGraphNode,
          { ...createMockNode(3), type: subgraphId } as LGraphNode,
        ]
        const graph = createMockGraph(nodes)

        const results = mapSubgraphNodes(graph, subgraphId, (node) => ({
          id: Number(node.id),
          isTarget: true,
        }))

        expect(results).toEqual([
          { id: 1, isTarget: true },
          { id: 3, isTarget: true },
        ])
      })
    })

    describe('getAllNonIoNodesInSubgraph', () => {
      it('should filter out SubgraphInputNode and SubgraphOutputNode', () => {
        const nodes = [
          { id: 'input', constructor: { comfyClass: 'SubgraphInputNode' } },
          { id: 'output', constructor: { comfyClass: 'SubgraphOutputNode' } },
          { id: 'user1', constructor: { comfyClass: 'CLIPTextEncode' } },
          { id: 'user2', constructor: { comfyClass: 'KSampler' } },
        ] as LGraphNode[]

        const subgraph = createMockSubgraph('sub-uuid', nodes)
        const nonIoNodes = getAllNonIoNodesInSubgraph(subgraph)

        expect(nonIoNodes).toHaveLength(2)
        expect(nonIoNodes.map((n) => n.id)).toEqual(['user1', 'user2'])
      })

      it('should handle subgraph with only IO nodes', () => {
        const nodes = [
          { id: 'input', constructor: { comfyClass: 'SubgraphInputNode' } },
          { id: 'output', constructor: { comfyClass: 'SubgraphOutputNode' } },
        ] as LGraphNode[]

        const subgraph = createMockSubgraph('sub-uuid', nodes)
        const nonIoNodes = getAllNonIoNodesInSubgraph(subgraph)

        expect(nonIoNodes).toHaveLength(0)
      })

      it('should handle subgraph with only user nodes', () => {
        const nodes = [
          { id: 'user1', constructor: { comfyClass: 'CLIPTextEncode' } },
          { id: 'user2', constructor: { comfyClass: 'KSampler' } },
        ] as LGraphNode[]

        const subgraph = createMockSubgraph('sub-uuid', nodes)
        const nonIoNodes = getAllNonIoNodesInSubgraph(subgraph)

        expect(nonIoNodes).toHaveLength(2)
        expect(nonIoNodes).toEqual(nodes)
      })

      it('should handle empty subgraph', () => {
        const subgraph = createMockSubgraph('sub-uuid', [])
        const nonIoNodes = getAllNonIoNodesInSubgraph(subgraph)

        expect(nonIoNodes).toHaveLength(0)
      })
    })

    describe('traverseNodesDepthFirst', () => {
      it('should traverse nodes in depth-first order', () => {
        const visited: string[] = []
        const nodes = [
          createMockNode('1'),
          createMockNode('2'),
          createMockNode('3'),
        ]

        traverseNodesDepthFirst(nodes, {
          visitor: (node, context) => {
            visited.push(`${node.id}:${context}`)
            return `${context}-${node.id}`
          },
          initialContext: 'root',
        })

        expect(visited).toEqual(['3:root', '2:root', '1:root']) // DFS processes in LIFO order
      })

      it('should traverse into subgraphs when expandSubgraphs is true', () => {
        const visited: string[] = []
        const subNode = createMockNode('sub1')
        const subgraph = createMockSubgraph('sub-uuid', [subNode])
        const nodes = [
          createMockNode('1'),
          createMockNode('2', { isSubgraph: true, subgraph }),
        ]

        traverseNodesDepthFirst(nodes, {
          visitor: (node, depth: number) => {
            visited.push(`${node.id}:${depth}`)
            return depth + 1
          },
          initialContext: 0,
        })

        expect(visited).toEqual(['2:0', 'sub1:1', '1:0']) // DFS: last node first, then its children
      })

      it('should skip subgraphs when expandSubgraphs is false', () => {
        const visited: string[] = []
        const contexts: null[] = []
        const subNode = createMockNode('sub1')
        const subgraph = createMockSubgraph('sub-uuid', [subNode])
        const nodes = [
          createMockNode('1'),
          createMockNode('2', { isSubgraph: true, subgraph }),
        ]

        traverseNodesDepthFirst(nodes, {
          visitor: (node, context) => {
            visited.push(String(node.id))
            contexts.push(context)
            return context
          },
          initialContext: null,
          expandSubgraphs: false,
        })

        expect(visited).toEqual(['2', '1']) // DFS processes in LIFO order
        expect(contexts).toEqual([null, null])
        expect(visited).not.toContain('sub1')
      })

      it('should handle deeply nested subgraphs', () => {
        const visited: string[] = []

        const deepNode = createMockNode('300')
        const deepSubgraph = createMockSubgraph('deep-uuid', [deepNode])

        const midNode = createMockNode('200', {
          isSubgraph: true,
          subgraph: deepSubgraph,
        })
        const midSubgraph = createMockSubgraph('mid-uuid', [midNode])

        const topNode = createMockNode('100', {
          isSubgraph: true,
          subgraph: midSubgraph,
        })

        traverseNodesDepthFirst([topNode], {
          visitor: (node, path: string) => {
            visited.push(`${node.id}:${path}`)
            return path ? `${path}/${node.id}` : String(node.id)
          },
          initialContext: '',
        })

        expect(visited).toEqual(['100:', '200:100', '300:100/200'])
      })
    })

    describe('collectFromNodes', () => {
      it('should collect data from all nodes', () => {
        const nodes = [
          createMockNode('1'),
          createMockNode('2'),
          createMockNode('3'),
        ]

        const results = collectFromNodes(nodes, {
          collector: (node) => `node-${node.id}`,
          contextBuilder: (_node, context) => context,
          initialContext: null,
        })

        expect(results).toEqual(['node-3', 'node-2', 'node-1']) // DFS processes in LIFO order
      })

      it('should filter out null results', () => {
        const nodes = [
          createMockNode('1'),
          createMockNode('2'),
          createMockNode('3'),
        ]

        const results = collectFromNodes(nodes, {
          collector: (node) => (Number(node.id) > 1 ? `node-${node.id}` : null),
          contextBuilder: (_node, context) => context,
          initialContext: null,
        })

        expect(results).toEqual(['node-3', 'node-2']) // DFS processes in LIFO order, node-1 filtered out
      })

      it('should collect from subgraphs with context', () => {
        const subNodes = [createMockNode('10'), createMockNode('11')]
        const subgraph = createMockSubgraph('sub-uuid', subNodes)
        const nodes = [
          createMockNode('1'),
          createMockNode('2', { isSubgraph: true, subgraph }),
        ]

        const results = collectFromNodes(nodes, {
          collector: (node, prefix: string) => `${prefix}${node.id}`,
          contextBuilder: (node, prefix: string) => `${prefix}${node.id}-`,
          initialContext: 'node-',
          expandSubgraphs: true,
        })

        expect(results).toEqual([
          'node-2',
          'node-2-10', // Actually processes in original order within subgraph
          'node-2-11',
          'node-1',
        ])
      })

      it('should not expand subgraphs when expandSubgraphs is false', () => {
        const subNodes = [createMockNode('10'), createMockNode('11')]
        const subgraph = createMockSubgraph('sub-uuid', subNodes)
        const nodes = [
          createMockNode('1'),
          createMockNode('2', { isSubgraph: true, subgraph }),
        ]

        const results = collectFromNodes(nodes, {
          collector: (node) => String(node.id),
          contextBuilder: (_node, context) => context,
          initialContext: null,
          expandSubgraphs: false,
        })

        expect(results).toEqual(['2', '1']) // DFS processes in LIFO order
      })
    })

    describe('getExecutionIdsForSelectedNodes', () => {
      it('should return simple IDs for top-level nodes', () => {
        const graph = createMockGraph([])
        createMockNode('123', { graph })
        createMockNode('456', { graph })
        createMockNode('789', { graph })

        const executionIds = getExecutionIdsForSelectedNodes(graph.nodes)

        expect(executionIds).toEqual(['789', '456', '123']) // DFS processes in LIFO order
      })

      it('should keep a colon-bearing root node ID whole', () => {
        const graph = createMockGraph([])
        const node = createMockNode('insert:op-123:root:node:29', { graph })

        const executionIds = getExecutionIdsForSelectedNodes([node])

        expect(executionIds).toEqual(['insert:op-123:root:node:29'])
      })

      it('should expand subgraph nodes to include all children', () => {
        const graph = createMockGraph([])
        const subNodes = [createMockNode('10'), createMockNode('11')]
        const subgraph = createMockSubgraph('sub-uuid', subNodes)
        createMockNode('1', { graph })
        createMockNode('2', { isSubgraph: true, subgraph, graph })

        const executionIds = getExecutionIdsForSelectedNodes(graph.nodes)

        expect(executionIds).toEqual(['2', '2:10', '2:11', '1']) // DFS: node 2 first, then its children
      })

      it('should handle deeply nested subgraphs correctly', () => {
        const graph = createMockGraph([])
        const deepNodes = [createMockNode('30'), createMockNode('31')]
        const deepSubgraph = createMockSubgraph('deep-uuid', deepNodes)

        const midNode = createMockNode('20', {
          isSubgraph: true,
          subgraph: deepSubgraph,
        })
        const midSubgraph = createMockSubgraph('mid-uuid', [midNode])

        const topNode = createMockNode('10', {
          isSubgraph: true,
          subgraph: midSubgraph,
          graph,
        })

        const executionIds = getExecutionIdsForSelectedNodes([topNode])

        expect(executionIds).toEqual(['10', '10:20', '10:20:30', '10:20:31'])
      })

      it('should handle mixed selection of regular and subgraph nodes', () => {
        const graph = createMockGraph([])
        const subNodes = [createMockNode('100'), createMockNode('101')]
        const subgraph = createMockSubgraph('sub-uuid', subNodes)

        createMockNode('1', { graph })
        createMockNode('2', { isSubgraph: true, subgraph, graph })
        createMockNode('3', { graph })

        const executionIds = getExecutionIdsForSelectedNodes(graph.nodes)

        expect(executionIds).toEqual([
          '3',
          '2',
          '2:100', // Subgraph children in original order
          '2:101',
          '1',
        ])
      })

      it('should handle empty selection', () => {
        const executionIds = getExecutionIdsForSelectedNodes([])
        expect(executionIds).toEqual([])
      })

      it('should handle subgraph with no children', () => {
        const graph = createMockGraph([])
        const emptySubgraph = createMockSubgraph('empty-uuid', [])
        const node = createMockNode('1', {
          isSubgraph: true,
          subgraph: emptySubgraph,
          graph,
        })

        const executionIds = getExecutionIdsForSelectedNodes([node])

        expect(executionIds).toEqual(['1'])
      })

      it('should handle nodes with very long execution paths', () => {
        // Create a chain of 10 nested subgraphs
        let currentSubgraph = createMockSubgraph('deep-10', [
          createMockNode('10'),
        ])

        for (let i = 9; i >= 1; i--) {
          const node = createMockNode(`${i}0`, {
            isSubgraph: true,
            subgraph: currentSubgraph,
          })
          currentSubgraph = createMockSubgraph(`deep-${i}`, [node])
        }

        const graph = createMockGraph([])
        const topNode = createMockNode('1', {
          isSubgraph: true,
          subgraph: currentSubgraph,
          graph,
        })

        const executionIds = getExecutionIdsForSelectedNodes([topNode])

        expect(executionIds).toHaveLength(11)
        expect(executionIds[0]).toBe('1')
        expect(executionIds[10]).toBe('1:10:20:30:40:50:60:70:80:90:10')
      })

      it('should handle duplicate node IDs in different subgraphs', () => {
        // Create two subgraphs with nodes that have the same IDs
        const subgraph1 = createMockSubgraph('sub1-uuid', [
          createMockNode('100'),
          createMockNode('101'),
        ])

        const subgraph2 = createMockSubgraph('sub2-uuid', [
          createMockNode('100'), // Same ID as in subgraph1
          createMockNode('101'), // Same ID as in subgraph1
        ])

        const graph = createMockGraph([])
        createMockNode('1', { isSubgraph: true, subgraph: subgraph1, graph })
        createMockNode('2', { isSubgraph: true, subgraph: subgraph2, graph })

        const executionIds = getExecutionIdsForSelectedNodes(graph.nodes)

        expect(executionIds).toEqual([
          '2',
          '2:100',
          '2:101',
          '1',
          '1:100',
          '1:101',
        ])
      })

      it('should handle subgraphs with many children efficiently', () => {
        // Create a subgraph with 100 nodes
        const manyNodes = []
        for (let i = 0; i < 100; i++) {
          manyNodes.push(createMockNode(`child-${i}`))
        }
        const bigSubgraph = createMockSubgraph('big-uuid', manyNodes)

        const graph = createMockGraph([])
        const node = createMockNode('parent', {
          isSubgraph: true,
          subgraph: bigSubgraph,
          graph,
        })

        const start = performance.now()
        const executionIds = getExecutionIdsForSelectedNodes([node])
        const duration = performance.now() - start

        expect(executionIds).toHaveLength(101)
        expect(executionIds[0]).toBe('parent')
        expect(executionIds[100]).toBe('parent:child-99') // Due to backward iteration optimization

        // Should complete quickly even with many nodes
        expect(duration).toBeLessThan(50)
      })

      it('should handle selection of nodes at different depths', () => {
        // Create a complex nested structure
        const deepNode = createMockNode('300')
        const deepSubgraph = createMockSubgraph('deep-uuid', [deepNode])

        const midNode1 = createMockNode('201')
        const midNode2 = createMockNode('202', {
          isSubgraph: true,
          subgraph: deepSubgraph,
        })
        const midSubgraph = createMockSubgraph('mid-uuid', [midNode1, midNode2])

        const graph = createMockGraph([])
        // Select nodes at different nesting levels
        createMockNode('100', {
          isSubgraph: true,
          subgraph: midSubgraph,
          graph,
        })
        createMockNode('1', { graph })
        createMockNode('2', { graph })

        const executionIds = getExecutionIdsForSelectedNodes(graph.nodes)

        expect(executionIds).toContain('1')
        expect(executionIds).toContain('2')
        expect(executionIds).toContain('100')
        expect(executionIds).toContain('100:201')
        expect(executionIds).toContain('100:202')
        expect(executionIds).toContain('100:202:300')
      })
      it('should resolve full execution path of a node inside a subgraph', () => {
        const graph = createMockGraph([])
        const subgraph = createMockSubgraph('sub-uuid', [], graph)
        createMockNode('11', { graph: subgraph })
        createMockNode('10', { graph: subgraph })
        createMockNode('2', { isSubgraph: true, subgraph, graph })

        const executionIds = getExecutionIdsForSelectedNodes(subgraph.nodes)

        expect(executionIds).toEqual(['2:10', '2:11'])
      })
    })
  })

  describe('execution IDs in a live graph', () => {
    function addNode(graph: LGraph | Subgraph, id: number): LGraphNode {
      const node = new LGraphNode('test')
      node.id = toNodeId(id)
      graph.add(node)
      return node
    }

    function addHost(
      parentGraph: LGraph | Subgraph,
      subgraph: Subgraph,
      id: number,
    ): SubgraphNode {
      const host = createTestSubgraphNode(subgraph, { id, parentGraph })
      parentGraph.add(host)
      return host
    }

    function executionIds(rootGraph: LGraph, graph: Subgraph, id: number) {
      const node = graph.getNodeById(toNodeId(id))
      assert.exists(node)
      return {
        byNode: getExecutionIdByNode(rootGraph, node),
        inGraph: getExecutionIdForNodeInGraph(rootGraph, graph, id),
        selected: getExecutionIdsForSelectedNodes([node]),
      }
    }

    function resolvedAs(executionId: string) {
      return {
        byNode: executionId,
        inGraph: executionId,
        selected: [executionId],
      }
    }

    function unreachable(localId: string) {
      return { byNode: null, inGraph: localId, selected: [] }
    }

    it('uses the bare node ID in the root graph', () => {
      const rootGraph = createTestRootGraph()
      const node = addNode(rootGraph, 42)

      expect(getExecutionIdByNode(rootGraph, node)).toBe('42')
      expect(getExecutionIdForNodeInGraph(rootGraph, rootGraph, 42)).toBe('42')
      expect(getExecutionIdsForSelectedNodes([node])).toEqual(['42'])
    })

    it('includes every host from the root to a nested node', () => {
      const rootGraph = createTestRootGraph()
      const outer = createTestSubgraph({ rootGraph })
      const middle = createTestSubgraph({ rootGraph })
      const inner = createTestSubgraph({ rootGraph })
      addHost(rootGraph, outer, 10)
      addHost(outer, middle, 20)
      addHost(middle, inner, 30)
      addNode(outer, 1)
      addNode(middle, 2)
      addNode(inner, 3)

      expect(executionIds(rootGraph, outer, 1)).toEqual(resolvedAs('10:1'))
      expect(executionIds(rootGraph, middle, 2)).toEqual(resolvedAs('10:20:2'))
      expect(executionIds(rootGraph, inner, 3)).toEqual(
        resolvedAs('10:20:30:3'),
      )
    })

    it('uses the first instance in root node order, not the lowest ID', () => {
      const rootGraph = createTestRootGraph()
      const shared = createTestSubgraph({ rootGraph })
      addNode(shared, 1)
      addHost(rootGraph, shared, 20)
      addHost(rootGraph, shared, 10)

      expect(executionIds(rootGraph, shared, 1)).toEqual(resolvedAs('20:1'))
    })

    it('uses a deeper instance found depth first over a later shallow one', () => {
      const rootGraph = createTestRootGraph()
      const outer = createTestSubgraph({ rootGraph })
      const shared = createTestSubgraph({ rootGraph })
      addNode(shared, 1)
      addHost(outer, shared, 30)
      addHost(rootGraph, outer, 20)
      addHost(rootGraph, shared, 10)

      expect(executionIds(rootGraph, shared, 1)).toEqual(resolvedAs('20:30:1'))
    })

    it('has no path to a definition that nothing instantiates', () => {
      const rootGraph = createTestRootGraph()
      const orphan = createTestSubgraph({ rootGraph })
      addNode(orphan, 1)
      addNode(rootGraph, 2)

      expect(executionIds(rootGraph, orphan, 1)).toEqual(unreachable('1'))
    })

    it('has no path to a graph that belongs to another root', () => {
      const rootGraph = createTestRootGraph()
      const otherRoot = createTestRootGraph()
      const foreign = createTestSubgraph({ rootGraph: otherRoot })
      const node = addNode(foreign, 1)
      addHost(otherRoot, foreign, 10)

      expect(getExecutionIdByNode(rootGraph, node)).toBeNull()
      expect(getExecutionIdForNodeInGraph(rootGraph, foreign, 1)).toBe('1')
      expect(getExecutionIdByNode(otherRoot, node)).toBe('10:1')
    })

    it('follows subgraph instances added and removed between calls', () => {
      const rootGraph = createTestRootGraph()
      const outer = createTestSubgraph({ rootGraph })
      const shared = createTestSubgraph({ rootGraph })
      addNode(shared, 1)
      addHost(rootGraph, outer, 10)

      expect(executionIds(rootGraph, shared, 1)).toEqual(unreachable('1'))

      const shallow = addHost(rootGraph, shared, 20)
      expect(executionIds(rootGraph, shared, 1)).toEqual(resolvedAs('20:1'))

      const nested = addHost(outer, shared, 30)
      expect(executionIds(rootGraph, shared, 1)).toEqual(resolvedAs('10:30:1'))

      outer.remove(nested)
      expect(executionIds(rootGraph, shared, 1)).toEqual(resolvedAs('20:1'))

      rootGraph.remove(shallow)
      expect(getExecutionIdForNodeInGraph(rootGraph, shared, 1)).toBe('1')
    })

    it('follows root nodes reordered between calls', () => {
      const rootGraph = createTestRootGraph()
      const shared = createTestSubgraph({ rootGraph })
      addNode(shared, 1)
      addHost(rootGraph, shared, 10)
      addHost(rootGraph, shared, 20)

      expect(executionIds(rootGraph, shared, 1)).toEqual(resolvedAs('10:1'))

      rootGraph._nodes.reverse()

      expect(executionIds(rootGraph, shared, 1)).toEqual(resolvedAs('20:1'))
    })

    it('resolves a node added to a subgraph after an earlier call', () => {
      const rootGraph = createTestRootGraph()
      const subgraph = createTestSubgraph({ rootGraph })
      addNode(subgraph, 1)
      addHost(rootGraph, subgraph, 10)

      expect(executionIds(rootGraph, subgraph, 1)).toEqual(resolvedAs('10:1'))

      addNode(subgraph, 2)

      expect(executionIds(rootGraph, subgraph, 2)).toEqual(resolvedAs('10:2'))
    })

    it('returns null for a node removed between calls', () => {
      const rootGraph = createTestRootGraph()
      const subgraph = createTestSubgraph({ rootGraph })
      const node = addNode(subgraph, 1)
      addHost(rootGraph, subgraph, 10)

      expect(getExecutionIdByNode(rootGraph, node)).toBe('10:1')

      subgraph.remove(node)

      expect(getExecutionIdByNode(rootGraph, node)).toBeNull()
      expect(getExecutionIdForNodeInGraph(rootGraph, subgraph, 1)).toBe('10:1')
    })
  })

  describe('executionIdToNodeLocatorId', () => {
    const REMAPPED_ID = 'insert:0fbd38ecb13037d0b3b0ca78b8a20a5a:root:node:9'

    it('regression: resolves an insert_workflow-remapped root id to its root locator (PM-2037)', () => {
      const graph = createMockGraph([createMockNode(REMAPPED_ID)])

      expect(executionIdToNodeLocatorId(graph, REMAPPED_ID)).toBe(
        '~root:insert%3A0fbd38ecb13037d0b3b0ca78b8a20a5a%3Aroot%3Anode%3A9',
      )
    })

    it('still returns undefined for a colon-bearing id no node on the graph carries', () => {
      const graph = createMockGraph([createMockNode('9')])

      expect(executionIdToNodeLocatorId(graph, REMAPPED_ID)).toBeUndefined()
    })

    it('keeps the subgraph-path reading when both readings are available', () => {
      const subgraphUuid = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
      const interior = createMockNode('999')
      const subgraph = createMockSubgraph(subgraphUuid, [interior])
      const host = createMockNode('123', { isSubgraph: true, subgraph })
      const literal = createMockNode('123:999')
      const graph = createMockGraph([host, literal])

      expect(executionIdToNodeLocatorId(graph, '123:999')).toBe(
        `${subgraphUuid}:999`,
      )
    })

    it('falls back to a literal root id when the parsed subgraph leaf does not exist', () => {
      const subgraph = createMockSubgraph(
        'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
        [],
      )
      const host = createMockNode('123', { isSubgraph: true, subgraph })
      const literal = createMockNode('123:999')
      const graph = createMockGraph([host, literal])

      expect(executionIdToNodeLocatorId(graph, '123:999')).toBe(
        '~root:123%3A999',
      )
    })

    it('leaves a missing subgraph leaf unresolved without a literal root id', () => {
      const subgraph = createMockSubgraph(
        'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
        [],
      )
      const host = createMockNode('123', { isSubgraph: true, subgraph })
      const graph = createMockGraph([host])

      expect(executionIdToNodeLocatorId(graph, '123:999')).toBeUndefined()
    })

    it('resolves an interior node below a colon-bearing subgraph host id', () => {
      const subgraphUuid = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
      const interior = createMockNode('7')
      const subgraph = createMockSubgraph(subgraphUuid, [interior])
      const host = createMockNode(REMAPPED_ID, {
        isSubgraph: true,
        subgraph,
      })
      const graph = createMockGraph([host])

      expect(executionIdToNodeLocatorId(graph, `${REMAPPED_ID}:7`)).toBe(
        `${subgraphUuid}:7`,
      )
    })
  })
})
