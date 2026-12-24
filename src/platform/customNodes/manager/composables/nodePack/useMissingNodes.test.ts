import type { LGraphEventMap } from '@comfyorg/graph-model/LGraphEventMap'
import { createMockLGraphNode } from '@comfyorg/litegraph/__fixtures__/litegraphTestUtils'
import { CustomEventTarget } from '@comfyorg/litegraph/infrastructure/CustomEventTarget'
import type { LGraphNode, LGraph } from '@comfyorg/litegraph/litegraph'
import { collectAllNodes } from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useMissingNodes as useSharedMissingNodes } from '@/platform/customNodes/manager/composables/nodePack/useMissingNodes'
import { useWorkflowPacks } from '@/platform/customNodes/manager/composables/nodePack/useWorkflowPacks'
import type { WorkflowPack } from '@/platform/customNodes/manager/composables/nodePack/useWorkflowPacks'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'

function useMissingNodes() {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  return scope.run(useSharedMissingNodes)!
}

vi.mock(
  import('@/platform/customNodes/manager/composables/nodePack/useWorkflowPacks'),

  () => ({
    useWorkflowPacks: vi.fn(),
  }),
)

// Backed by a `shallowRef`, like the real `ComfyApp`, so a test can install the
// graph after the composable exists and have its watchers see it.
const mockApp: { rootGraph?: Partial<LGraph> } = await vi.hoisted(async () => {
  const { shallowRef } = await import('vue')
  const graph = shallowRef<Partial<LGraph> | undefined>()
  return {
    get rootGraph() {
      return graph.value
    },
    set rootGraph(value: Partial<LGraph> | undefined) {
      graph.value = value
    },
  }
})

vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: {
    get rootGraph() {
      return mockApp.rootGraph
    },
    get rootGraphOrUndefined() {
      return mockApp.rootGraph
    },
    get isGraphReady() {
      return mockApp.rootGraph !== undefined
    },
  },
}))

vi.mock(import('@comfyorg/litegraph/utils/graphTraversalUtil'), () => ({
  collectAllNodes: vi.fn(),
}))

const mockUseWorkflowPacks = vi.mocked(useWorkflowPacks)
const mockCollectAllNodes = vi.mocked(collectAllNodes)

describe('useMissingNodes', () => {
  const mockWorkflowPacks = [
    {
      id: 'pack-1',
      name: 'Test Pack 1',
      latest_version: { version: '1.0.0' },
    },
    {
      id: 'pack-2',
      name: 'Test Pack 2',
      latest_version: { version: '2.0.0' },
    },
    {
      id: 'pack-3',
      name: 'Installed Pack',
      latest_version: { version: '1.5.0' },
    },
  ]

  const mockStartFetchWorkflowPacks = vi.fn()

  beforeEach(() => {
    // Default setup: pack-3 is installed, others are not
    vi.mocked(useComfyManagerStore().isPackInstalled).mockImplementation(
      (id) => id === 'pack-3',
    )

    mockUseWorkflowPacks.mockReturnValue({
      workflowPacks: ref([]),
      unresolvedNodeNames: ref([]),
      isLoading: ref(false),
      error: ref(null),
      startFetchWorkflowPacks: mockStartFetchWorkflowPacks,
      isReady: ref(false),
      filterWorkflowPack: vi.fn(),
    })

    // Reset app.rootGraph.nodes
    mockApp.rootGraph = { nodes: [] }

    // Default mock for collectAllNodes - returns empty array
    mockCollectAllNodes.mockReturnValue([])
  })

  describe('core filtering logic', () => {
    it('filters out installed packs correctly', () => {
      mockUseWorkflowPacks.mockReturnValue({
        workflowPacks: ref(mockWorkflowPacks),
        unresolvedNodeNames: ref([]),
        isLoading: ref(false),
        error: ref(null),
        startFetchWorkflowPacks: mockStartFetchWorkflowPacks,
        isReady: ref(true),
        filterWorkflowPack: vi.fn(),
      })

      const { missingNodePacks } = useMissingNodes()

      // Should only include packs that are not installed (pack-1, pack-2)
      expect(missingNodePacks.value).toHaveLength(2)
      expect(missingNodePacks.value[0].id).toBe('pack-1')
      expect(missingNodePacks.value[1].id).toBe('pack-2')
      expect(
        missingNodePacks.value.find((pack) => pack.id === 'pack-3'),
      ).toBeUndefined()
    })

    it('returns empty array when all packs are installed', () => {
      mockUseWorkflowPacks.mockReturnValue({
        workflowPacks: ref(mockWorkflowPacks),
        unresolvedNodeNames: ref([]),
        isLoading: ref(false),
        error: ref(null),
        startFetchWorkflowPacks: mockStartFetchWorkflowPacks,
        isReady: ref(true),
        filterWorkflowPack: vi.fn(),
      })

      // Mock all packs as installed
      vi.mocked(useComfyManagerStore().isPackInstalled).mockReturnValue(true)

      const { missingNodePacks } = useMissingNodes()

      expect(missingNodePacks.value).toEqual([])
    })

    it('returns all packs when none are installed', () => {
      mockUseWorkflowPacks.mockReturnValue({
        workflowPacks: ref(mockWorkflowPacks),
        unresolvedNodeNames: ref([]),
        isLoading: ref(false),
        error: ref(null),
        startFetchWorkflowPacks: mockStartFetchWorkflowPacks,
        isReady: ref(true),
        filterWorkflowPack: vi.fn(),
      })

      // Mock no packs as installed
      vi.mocked(useComfyManagerStore().isPackInstalled).mockReturnValue(false)

      const { missingNodePacks } = useMissingNodes()

      expect(missingNodePacks.value).toHaveLength(3)
      expect(missingNodePacks.value).toEqual(mockWorkflowPacks)
    })

    it('returns empty array when no workflow packs exist', () => {
      const { missingNodePacks } = useMissingNodes()

      expect(missingNodePacks.value).toEqual([])
    })
  })

  describe('automatic data fetching', () => {
    it('fetches workflow packs automatically on initialization via watch with immediate:true', async () => {
      useMissingNodes()

      expect(mockStartFetchWorkflowPacks).toHaveBeenCalledOnce()
    })

    it('fetches even when packs already exist (watch always fires with immediate:true)', async () => {
      mockUseWorkflowPacks.mockReturnValue({
        workflowPacks: ref(mockWorkflowPacks),
        unresolvedNodeNames: ref([]),
        isLoading: ref(false),
        error: ref(null),
        startFetchWorkflowPacks: mockStartFetchWorkflowPacks,
        isReady: ref(true),
        filterWorkflowPack: vi.fn(),
      })

      useMissingNodes()

      expect(mockStartFetchWorkflowPacks).toHaveBeenCalledOnce()
    })

    it('fetches even when already loading (watch fires regardless of loading state)', async () => {
      mockUseWorkflowPacks.mockReturnValue({
        workflowPacks: ref([]),
        unresolvedNodeNames: ref([]),
        isLoading: ref(true),
        error: ref(null),
        startFetchWorkflowPacks: mockStartFetchWorkflowPacks,
        isReady: ref(false),
        filterWorkflowPack: vi.fn(),
      })

      useMissingNodes()

      expect(mockStartFetchWorkflowPacks).toHaveBeenCalledOnce()
    })
  })

  describe('state management', () => {
    it('exposes loading state from useWorkflowPacks', () => {
      mockUseWorkflowPacks.mockReturnValue({
        workflowPacks: ref([]),
        unresolvedNodeNames: ref([]),
        isLoading: ref(true),
        error: ref(null),
        startFetchWorkflowPacks: mockStartFetchWorkflowPacks,
        isReady: ref(false),
        filterWorkflowPack: vi.fn(),
      })

      const { isLoading } = useMissingNodes()

      expect(isLoading.value).toBe(true)
    })

    it('exposes error state from useWorkflowPacks', () => {
      const testError = 'Failed to fetch workflow packs'
      mockUseWorkflowPacks.mockReturnValue({
        workflowPacks: ref([]),
        unresolvedNodeNames: ref([]),
        isLoading: ref(false),
        error: ref(testError),
        startFetchWorkflowPacks: mockStartFetchWorkflowPacks,
        isReady: ref(false),
        filterWorkflowPack: vi.fn(),
      })

      const { error } = useMissingNodes()

      expect(error.value).toBe(testError)
    })
  })

  describe('reactivity', () => {
    it('updates when workflow packs change', async () => {
      const workflowPacksRef = ref<WorkflowPack[]>([])
      mockUseWorkflowPacks.mockReturnValue({
        workflowPacks: workflowPacksRef,
        unresolvedNodeNames: ref([]),
        isLoading: ref(false),
        error: ref(null),
        startFetchWorkflowPacks: mockStartFetchWorkflowPacks,
        isReady: ref(true),
        filterWorkflowPack: vi.fn(),
      })

      const { missingNodePacks } = useMissingNodes()

      // Initially empty
      expect(missingNodePacks.value).toEqual([])

      // Update workflow packs

      workflowPacksRef.value =
        mockWorkflowPacks as Partial<WorkflowPack>[] as WorkflowPack[]
      await nextTick()

      // Should update missing packs (2 missing since pack-3 is installed)
      expect(missingNodePacks.value).toHaveLength(2)
    })

    it('clears missing nodes when switching to empty workflow', async () => {
      const workflowPacksRef = ref(mockWorkflowPacks)
      mockUseWorkflowPacks.mockReturnValue({
        workflowPacks: workflowPacksRef,
        unresolvedNodeNames: ref([]),
        isLoading: ref(false),
        error: ref(null),
        startFetchWorkflowPacks: mockStartFetchWorkflowPacks,
        isReady: ref(true),
        filterWorkflowPack: vi.fn(),
      })

      const { hasMissingNodes, missingNodePacks } = useMissingNodes()

      // Should have missing nodes initially (2 missing since pack-3 is installed)
      expect(missingNodePacks.value).toHaveLength(2)
      expect(hasMissingNodes.value).toBe(true)

      // Switch to empty workflow (simulates creating a new empty workflow)
      workflowPacksRef.value = []
      await nextTick()

      // Should clear missing nodes
      expect(missingNodePacks.value).toHaveLength(0)
      expect(hasMissingNodes.value).toBe(false)
    })
  })

  describe('unresolved nodes', () => {
    it('reports hasMissingNodes when unresolvedNodeNames is non-empty', () => {
      mockUseWorkflowPacks.mockReturnValue({
        workflowPacks: ref([]),
        unresolvedNodeNames: ref(['UnknownNode1', 'UnknownNode2']),
        isLoading: ref(false),
        error: ref(null),
        startFetchWorkflowPacks: mockStartFetchWorkflowPacks,
        isReady: ref(true),
        filterWorkflowPack: vi.fn(),
      })

      const { hasMissingNodes, unresolvedNodeNames } = useMissingNodes()

      expect(hasMissingNodes.value).toBe(true)
      expect(unresolvedNodeNames.value).toEqual([
        'UnknownNode1',
        'UnknownNode2',
      ])
    })

    it('does not report hasMissingNodes when unresolvedNodeNames is empty', () => {
      mockUseWorkflowPacks.mockReturnValue({
        workflowPacks: ref([]),
        unresolvedNodeNames: ref([]),
        isLoading: ref(false),
        error: ref(null),
        startFetchWorkflowPacks: mockStartFetchWorkflowPacks,
        isReady: ref(true),
        filterWorkflowPack: vi.fn(),
      })

      const { hasMissingNodes } = useMissingNodes()

      expect(hasMissingNodes.value).toBe(false)
    })

    it('updates reactively when unresolvedNodeNames changes', async () => {
      const unresolvedRef = ref<string[]>([])
      mockUseWorkflowPacks.mockReturnValue({
        workflowPacks: ref([]),
        unresolvedNodeNames: unresolvedRef,
        isLoading: ref(false),
        error: ref(null),
        startFetchWorkflowPacks: mockStartFetchWorkflowPacks,
        isReady: ref(true),
        filterWorkflowPack: vi.fn(),
      })

      const { hasMissingNodes, unresolvedNodeNames } = useMissingNodes()

      expect(hasMissingNodes.value).toBe(false)
      expect(unresolvedNodeNames.value).toEqual([])

      unresolvedRef.value = ['NewMissingNode']
      await nextTick()

      expect(hasMissingNodes.value).toBe(true)
      expect(unresolvedNodeNames.value).toEqual(['NewMissingNode'])
    })
  })

  describe('missing core nodes detection', () => {
    const createMockNode = (type: string, packId?: string, version?: string) =>
      createMockLGraphNode({
        type,
        properties: { cnr_id: packId, ver: version },
        id: 1,
        title: type,
        pos: [0, 0],
        size: [100, 100],
        flags: {},
        graph: null,
        mode: 0,
        inputs: [],
        outputs: [],
      })

    it('identifies missing core nodes not in nodeDefStore', () => {
      const coreNode1 = createMockNode('CoreNode1', 'comfy-core', '1.2.0')
      const coreNode2 = createMockNode('CoreNode2', 'comfy-core', '1.2.0')

      // Mock collectAllNodes to return only the filtered nodes (missing core nodes)
      mockCollectAllNodes.mockReturnValue([coreNode1, coreNode2])

      const namedNode = {
        name: 'RegisteredNode',
      } as Partial<ComfyNodeDefImpl> as ComfyNodeDefImpl
      useNodeDefStore().nodeDefsByName = {
        RegisteredNode: namedNode,
      }

      const { missingCoreNodes } = useMissingNodes()

      expect(Object.keys(missingCoreNodes.value)).toHaveLength(1)
      expect(missingCoreNodes.value['1.2.0']).toHaveLength(2)
      expect(missingCoreNodes.value['1.2.0'][0].type).toBe('CoreNode1')
      expect(missingCoreNodes.value['1.2.0'][1].type).toBe('CoreNode2')
    })

    it('reports no missing core nodes instead of traversing an unready graph', () => {
      mockApp.rootGraph = undefined
      mockCollectAllNodes.mockImplementation((graph) => {
        // Stands in for the real traversal's unconditional `graph.nodes` read.
        return [...(graph as unknown as Partial<LGraph>).nodes!]
      })
      useNodeDefStore().nodeDefsByName = {}

      const { missingCoreNodes, hasMissingNodes } = useMissingNodes()

      expect(Object.keys(missingCoreNodes.value)).toHaveLength(0)
      expect(hasMissingNodes.value).toBe(false)
      expect(mockCollectAllNodes).not.toHaveBeenCalled()
    })

    it('groups missing core nodes by version', () => {
      const node120 = createMockNode('Node120', 'comfy-core', '1.2.0')
      const node130 = createMockNode('Node130', 'comfy-core', '1.3.0')
      const nodeNoVer = createMockNode('NodeNoVer', 'comfy-core')

      // Mock collectAllNodes to return these nodes
      mockCollectAllNodes.mockReturnValue([node120, node130, nodeNoVer])

      useNodeDefStore().nodeDefsByName = {}

      const { missingCoreNodes } = useMissingNodes()

      expect(Object.keys(missingCoreNodes.value)).toHaveLength(3)
      expect(missingCoreNodes.value['1.2.0']).toHaveLength(1)
      expect(missingCoreNodes.value['1.3.0']).toHaveLength(1)
      expect(missingCoreNodes.value['']).toHaveLength(1)
    })

    it('ignores non-core nodes', () => {
      const coreNode = createMockNode('CoreNode', 'comfy-core', '1.2.0')

      // Mock collectAllNodes to return only the filtered nodes (core nodes only)
      mockCollectAllNodes.mockReturnValue([coreNode])

      useNodeDefStore().nodeDefsByName = {}

      const { missingCoreNodes } = useMissingNodes()

      expect(Object.keys(missingCoreNodes.value)).toHaveLength(1)
      expect(missingCoreNodes.value['1.2.0']).toHaveLength(1)
      expect(missingCoreNodes.value['1.2.0'][0].type).toBe('CoreNode')
    })

    it('recomputes once the graph is configured, not just once at graph-ready', () => {
      const mockGraph = {
        nodes: [],
        subgraphs: new Map(),
        events: new CustomEventTarget<LGraphEventMap>(),
      } as unknown as LGraph
      mockApp.rootGraph = mockGraph
      useNodeDefStore().nodeDefsByName = {}

      mockCollectAllNodes.mockReturnValueOnce([])

      const { missingCoreNodes } = useMissingNodes()
      expect(Object.keys(missingCoreNodes.value)).toHaveLength(0)

      const coreNode = createMockNode('CoreNode', 'comfy-core', '1.2.0')
      mockCollectAllNodes.mockReturnValueOnce([coreNode])
      mockGraph.events.dispatch('configured')

      expect(Object.keys(missingCoreNodes.value)).toHaveLength(1)
      expect(missingCoreNodes.value['1.2.0']).toHaveLength(1)
    })

    it('picks up nodes configured into a graph installed after the composable was created', async () => {
      mockApp.rootGraph = undefined
      useNodeDefStore().nodeDefsByName = {}
      mockCollectAllNodes.mockImplementation((graph) => [...graph.nodes])

      const { missingCoreNodes } = useMissingNodes()
      expect(missingCoreNodes.value).toEqual({})

      const graph = {
        nodes: [],
        subgraphs: new Map(),
        events: new CustomEventTarget<LGraphEventMap>(),
      } as unknown as LGraph
      mockApp.rootGraph = graph
      await nextTick()
      expect(missingCoreNodes.value).toEqual({})

      const coreNode = createMockNode('CoreNode', 'comfy-core', '1.2.0')
      graph.nodes.push(coreNode)
      graph.events.dispatch('configured')

      expect(missingCoreNodes.value).toEqual({ '1.2.0': [coreNode] })
    })

    it('returns empty object when no core nodes are missing', () => {
      // Mock collectAllNodes to return empty array (no missing nodes after filtering)
      mockCollectAllNodes.mockReturnValue([])

      useNodeDefStore().nodeDefsByName = {
        RegisteredNode1: {
          name: 'RegisteredNode1',
        } as Partial<ComfyNodeDefImpl> as ComfyNodeDefImpl,
        RegisteredNode2: {
          name: 'RegisteredNode2',
        } as Partial<ComfyNodeDefImpl> as ComfyNodeDefImpl,
      }

      const { missingCoreNodes } = useMissingNodes()

      expect(Object.keys(missingCoreNodes.value)).toHaveLength(0)
    })
  })

  describe('subgraph support', () => {
    const createMockNode = (
      type: string,
      packId?: string,
      version?: string,
    ): LGraphNode =>
      createMockLGraphNode({
        type,
        properties: { cnr_id: packId, ver: version },
        id: 1,
        title: type,
        pos: [0, 0],
        size: [100, 100],
        flags: {},
        graph: null,
        mode: 0,
        inputs: [],
        outputs: [],
      })

    it('detects missing core nodes from subgraphs via collectAllNodes', () => {
      const mainNode = createMockNode('MainNode', 'comfy-core', '1.0.0')
      const subgraphNode1 = createMockNode(
        'SubgraphNode1',
        'comfy-core',
        '1.0.0',
      )
      const subgraphNode2 = createMockNode(
        'SubgraphNode2',
        'comfy-core',
        '1.1.0',
      )

      // Mock collectAllNodes to return all nodes including subgraph nodes
      mockCollectAllNodes.mockReturnValue([
        mainNode,
        subgraphNode1,
        subgraphNode2,
      ])

      // Mock none of the nodes as registered
      useNodeDefStore().nodeDefsByName = {}

      const { missingCoreNodes } = useMissingNodes()

      // Should detect all 3 nodes as missing
      expect(Object.keys(missingCoreNodes.value)).toHaveLength(2) // 2 versions: 1.0.0, 1.1.0
      expect(missingCoreNodes.value['1.0.0']).toHaveLength(2) // MainNode + SubgraphNode1
      expect(missingCoreNodes.value['1.1.0']).toHaveLength(1) // SubgraphNode2
    })

    it('calls collectAllNodes with the app graph and filter function', () => {
      const mockGraph = { nodes: [], subgraphs: new Map() }
      mockApp.rootGraph = mockGraph

      const { missingCoreNodes } = useMissingNodes()
      // Access the computed to trigger the function
      void missingCoreNodes.value

      expect(mockCollectAllNodes).toHaveBeenCalledWith(
        mockGraph,
        expect.any(Function),
      )
    })

    it('handles collectAllNodes returning empty array', () => {
      mockCollectAllNodes.mockReturnValue([])

      const { missingCoreNodes } = useMissingNodes()

      expect(Object.keys(missingCoreNodes.value)).toHaveLength(0)
    })

    it('filter function correctly identifies missing core nodes', () => {
      const mockGraph = { nodes: [], subgraphs: new Map() }
      mockApp.rootGraph = mockGraph

      useNodeDefStore().nodeDefsByName = {
        RegisteredCore: {
          name: 'RegisteredCore',
        } as Partial<ComfyNodeDefImpl> as ComfyNodeDefImpl,
      }

      let capturedFilterFunction: ((node: LGraphNode) => boolean) | undefined

      mockCollectAllNodes.mockImplementation((_graph, filter) => {
        capturedFilterFunction = filter
        return []
      })

      const { missingCoreNodes } = useMissingNodes()
      void missingCoreNodes.value

      expect(capturedFilterFunction).toBeDefined()

      if (capturedFilterFunction) {
        const missingCoreNode = createMockNode(
          'MissingCore',
          'comfy-core',
          '1.0.0',
        )
        const registeredCoreNode = createMockNode(
          'RegisteredCore',
          'comfy-core',
          '1.0.0',
        )
        const customNode = createMockNode('CustomNode', 'custom-pack', '1.0.0')
        const nodeWithoutPack = createMockNode('NodeWithoutPack')

        expect(capturedFilterFunction(missingCoreNode)).toBe(true)
        expect(capturedFilterFunction(registeredCoreNode)).toBe(false)
        expect(capturedFilterFunction(customNode)).toBe(false)
        expect(capturedFilterFunction(nodeWithoutPack)).toBe(false)
      }
    })

    it('integrates with collectAllNodes to find nodes from subgraphs', () => {
      mockCollectAllNodes.mockImplementation((graph, filter) => {
        const allNodes: LGraphNode[] = []

        for (const node of graph.nodes) {
          if (
            typeof node.isSubgraphNode === 'function' &&
            node.isSubgraphNode()
          ) {
            for (const subNode of node.subgraph.nodes) {
              if (!filter || filter(subNode)) {
                allNodes.push(subNode)
              }
            }
          }

          if (!filter || filter(node)) {
            allNodes.push(node)
          }
        }

        return allNodes
      })

      const mainMissingNode = createMockNode(
        'MainMissing',
        'comfy-core',
        '1.0.0',
      )
      const subgraphMissingNode = createMockNode(
        'SubgraphMissing',
        'comfy-core',
        '1.1.0',
      )
      const subgraphRegisteredNode = createMockNode(
        'SubgraphRegistered',
        'comfy-core',
        '1.0.0',
      )

      const mockSubgraph = {
        nodes: [subgraphMissingNode, subgraphRegisteredNode],
      }

      const mockSubgraphNode = createMockLGraphNode({
        isSubgraphNode: () => true,
        subgraph: mockSubgraph,
        type: 'SubgraphContainer',
        properties: { cnr_id: 'custom-pack' },
      })

      const mockMainGraph = {
        nodes: [mainMissingNode, mockSubgraphNode],
      } as Partial<LGraph> as LGraph

      mockApp.rootGraph = mockMainGraph

      useNodeDefStore().nodeDefsByName = {
        SubgraphRegistered: {
          name: 'SubgraphRegistered',
        } as Partial<ComfyNodeDefImpl> as ComfyNodeDefImpl,
      }

      const { missingCoreNodes } = useMissingNodes()

      expect(Object.keys(missingCoreNodes.value)).toHaveLength(2)
      expect(missingCoreNodes.value['1.0.0']).toHaveLength(1)
      expect(missingCoreNodes.value['1.1.0']).toHaveLength(1)
      expect(missingCoreNodes.value['1.0.0'][0].type).toBe('MainMissing')
      expect(missingCoreNodes.value['1.1.0'][0].type).toBe('SubgraphMissing')
    })
  })
})
