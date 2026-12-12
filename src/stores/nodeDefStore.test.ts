import axios from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { LGraphNode, SubgraphNode } from '@/lib/litegraph/src/litegraph'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useNodeFrequencyStore } from '@/stores/nodeFrequencyStore'
import type { NodeDefFilter } from '@/stores/nodeDefStore'

describe('useNodeDefStore', () => {
  let store: ReturnType<typeof useNodeDefStore>

  beforeEach(() => {
    store = useNodeDefStore()
  })

  const createMockNodeDef = (
    overrides: Partial<ComfyNodeDef> = {}
  ): ComfyNodeDef => ({
    name: 'TestNode',
    display_name: 'Test Node',
    category: 'test',
    python_module: 'test_module',
    description: 'Test node',
    input: {},
    output: [],
    output_is_list: [],
    output_name: [],
    output_node: false,
    deprecated: false,
    experimental: false,
    ...overrides
  })

  describe('runtime node definitions', () => {
    it.for([
      {
        representation: 'plain',
        definition: (definition: ComfyNodeDef) => definition
      },
      {
        representation: 'implementation',
        definition: (definition: ComfyNodeDef) =>
          new ComfyNodeDefImpl(definition)
      }
    ])(
      'uses the subgraph definition instead of a colliding catalog entry ($representation)',
      ({ definition }) => {
        const subgraph = createTestSubgraph()
        const ownedDefinition = createMockNodeDef({
          name: subgraph.id,
          display_name: 'Owned definition',
          input: { required: { owned: ['STRING', {}] } }
        })
        class OwnedSubgraphNode extends SubgraphNode {
          static override nodeData = definition(ownedDefinition)
        }
        const node = new OwnedSubgraphNode(subgraph.rootGraph, subgraph, {
          id: -1,
          type: subgraph.id,
          pos: [0, 0],
          size: [100, 100],
          inputs: [],
          outputs: [],
          flags: {},
          mode: 0,
          order: 0
        })
        store.updateNodeDefs([
          createMockNodeDef({
            name: subgraph.id,
            display_name: 'Other workflow definition',
            input: { required: { other: ['INT', {}] } }
          })
        ])

        expect(store.fromLGraphNode(node)).toMatchObject({
          display_name: 'Owned definition',
          inputs: { owned: { name: 'owned', type: 'STRING' } }
        })
      }
    )

    it('resolves ordinary nodes through their catalog definition name', () => {
      class OrdinaryNode extends LGraphNode {
        static override nodeData = { name: 'CanonicalNode' }
      }
      store.updateNodeDefs([
        createMockNodeDef({ name: 'CanonicalNode', display_name: 'Catalog' }),
        createMockNodeDef({ name: 'AliasNode', display_name: 'Alias' })
      ])
      const node = new OrdinaryNode('Instance title', 'AliasNode')

      expect(store.fromLGraphNode(node)).toBe(
        store.getNodeDefByName('CanonicalNode')
      )
    })
  })

  describe('filter registry', () => {
    it('should register a new filter', () => {
      const filter: NodeDefFilter = {
        id: 'test.filter',
        name: 'Test Filter',
        predicate: () => true
      }

      store.registerNodeDefFilter(filter)
      expect(store.nodeDefFilters).toContainEqual(filter)
    })

    it('should unregister a filter by id', () => {
      const filter: NodeDefFilter = {
        id: 'test.filter',
        name: 'Test Filter',
        predicate: () => true
      }

      store.registerNodeDefFilter(filter)
      store.unregisterNodeDefFilter('test.filter')
      expect(store.nodeDefFilters).not.toContainEqual(filter)
    })

    it('should register core filters on initialization', () => {
      const deprecatedFilter = store.nodeDefFilters.find(
        (f) => f.id === 'core.deprecated'
      )
      const experimentalFilter = store.nodeDefFilters.find(
        (f) => f.id === 'core.experimental'
      )

      expect(deprecatedFilter).toBeDefined()
      expect(experimentalFilter).toBeDefined()
    })
  })

  describe('filter application', () => {
    beforeEach(() => {
      // Clear existing filters for isolated tests
      store.nodeDefFilters.splice(0)
    })

    it('should apply single filter to visible nodes', () => {
      const normalNode = createMockNodeDef({
        name: 'normal',
        deprecated: false
      })
      const deprecatedNode = createMockNodeDef({
        name: 'deprecated',
        deprecated: true
      })

      store.updateNodeDefs([normalNode, deprecatedNode])

      // Register filter that hides deprecated nodes
      store.registerNodeDefFilter({
        id: 'test.no-deprecated',
        name: 'Hide Deprecated',
        predicate: (node) => !node.deprecated
      })

      expect(store.visibleNodeDefs).toHaveLength(1)
      expect(store.visibleNodeDefs[0].name).toBe('normal')
    })

    it('should apply multiple filters with AND logic', () => {
      const node1 = createMockNodeDef({
        name: 'node1',
        deprecated: false,
        experimental: false
      })
      const node2 = createMockNodeDef({
        name: 'node2',
        deprecated: true,
        experimental: false
      })
      const node3 = createMockNodeDef({
        name: 'node3',
        deprecated: false,
        experimental: true
      })
      const node4 = createMockNodeDef({
        name: 'node4',
        deprecated: true,
        experimental: true
      })

      store.updateNodeDefs([node1, node2, node3, node4])

      // Register filters
      store.registerNodeDefFilter({
        id: 'test.no-deprecated',
        name: 'Hide Deprecated',
        predicate: (node) => !node.deprecated
      })

      store.registerNodeDefFilter({
        id: 'test.no-experimental',
        name: 'Hide Experimental',
        predicate: (node) => !node.experimental
      })

      // Only node1 should be visible (not deprecated AND not experimental)
      expect(store.visibleNodeDefs).toHaveLength(1)
      expect(store.visibleNodeDefs[0].name).toBe('node1')
    })

    it('should show all nodes when no filters are registered', () => {
      const nodes = [
        createMockNodeDef({ name: 'node1' }),
        createMockNodeDef({ name: 'node2' }),
        createMockNodeDef({ name: 'node3' })
      ]

      store.updateNodeDefs(nodes)
      expect(store.visibleNodeDefs).toHaveLength(3)
    })

    it('should update visibility when filter is removed', () => {
      const deprecatedNode = createMockNodeDef({
        name: 'deprecated',
        deprecated: true
      })
      store.updateNodeDefs([deprecatedNode])

      const filter: NodeDefFilter = {
        id: 'test.no-deprecated',
        name: 'Hide Deprecated',
        predicate: (node) => !node.deprecated
      }

      // Add filter - node should be hidden
      store.registerNodeDefFilter(filter)
      expect(store.visibleNodeDefs).toHaveLength(0)

      // Remove filter - node should be visible
      store.unregisterNodeDefFilter('test.no-deprecated')
      expect(store.visibleNodeDefs).toHaveLength(1)
    })
  })

  describe('core filters behavior', () => {
    it('should hide deprecated nodes by default', () => {
      const normalNode = createMockNodeDef({
        name: 'normal',
        deprecated: false
      })
      const deprecatedNode = createMockNodeDef({
        name: 'deprecated',
        deprecated: true
      })

      store.updateNodeDefs([normalNode, deprecatedNode])

      expect(store.visibleNodeDefs).toHaveLength(1)
      expect(store.visibleNodeDefs[0].name).toBe('normal')
    })

    it('should show deprecated nodes when showDeprecated is true', () => {
      const normalNode = createMockNodeDef({
        name: 'normal',
        deprecated: false
      })
      const deprecatedNode = createMockNodeDef({
        name: 'deprecated',
        deprecated: true
      })

      store.updateNodeDefs([normalNode, deprecatedNode])
      store.showDeprecated = true

      expect(store.visibleNodeDefs).toHaveLength(2)
    })

    it('should hide experimental nodes by default', () => {
      const normalNode = createMockNodeDef({
        name: 'normal',
        experimental: false
      })
      const experimentalNode = createMockNodeDef({
        name: 'experimental',
        experimental: true
      })

      store.updateNodeDefs([normalNode, experimentalNode])

      expect(store.visibleNodeDefs).toHaveLength(1)
      expect(store.visibleNodeDefs[0].name).toBe('normal')
    })

    it('should show experimental nodes when showExperimental is true', () => {
      const normalNode = createMockNodeDef({
        name: 'normal',
        experimental: false
      })
      const experimentalNode = createMockNodeDef({
        name: 'experimental',
        experimental: true
      })

      store.updateNodeDefs([normalNode, experimentalNode])
      store.showExperimental = true

      expect(store.visibleNodeDefs).toHaveLength(2)
    })

    it('should hide subgraph nodes by default', () => {
      const normalNode = createMockNodeDef({
        name: 'normal',
        category: 'conditioning',
        python_module: 'nodes'
      })
      const subgraphNode = createMockNodeDef({
        name: 'MySubgraph',
        category: 'subgraph',
        python_module: 'nodes'
      })

      store.updateNodeDefs([normalNode, subgraphNode])

      expect(store.visibleNodeDefs).toHaveLength(1)
      expect(store.visibleNodeDefs[0].name).toBe('normal')
    })

    it('should show non-subgraph nodes with subgraph category', () => {
      const normalNode = createMockNodeDef({
        name: 'normal',
        category: 'conditioning',
        python_module: 'custom_extension'
      })
      const fakeSubgraphNode = createMockNodeDef({
        name: 'FakeSubgraph',
        category: 'subgraph',
        python_module: 'custom_extension' // Different python_module
      })

      store.updateNodeDefs([normalNode, fakeSubgraphNode])

      expect(store.visibleNodeDefs).toHaveLength(2)
      expect(store.visibleNodeDefs.map((n) => n.name)).toEqual([
        'normal',
        'FakeSubgraph'
      ])
    })
  })

  describe('allNodeDefsByName', () => {
    it('should include all node defs by name', () => {
      const node1 = createMockNodeDef({ name: 'Node1' })
      const node2 = createMockNodeDef({ name: 'Node2' })

      store.updateNodeDefs([node1, node2])

      expect(store.allNodeDefsByName).toHaveProperty('Node1')
      expect(store.allNodeDefsByName).toHaveProperty('Node2')
      expect(store.allNodeDefsByName['Node1'].name).toBe('Node1')
      expect(store.allNodeDefsByName['Node2'].name).toBe('Node2')
    })

    it('should include deprecated and experimental nodes', () => {
      const normal = createMockNodeDef({ name: 'Normal' })
      const deprecated = createMockNodeDef({
        name: 'Deprecated',
        deprecated: true
      })
      const experimental = createMockNodeDef({
        name: 'Experimental',
        experimental: true
      })

      store.updateNodeDefs([normal, deprecated, experimental])

      expect(store.allNodeDefsByName).toHaveProperty('Normal')
      expect(store.allNodeDefsByName).toHaveProperty('Deprecated')
      expect(store.allNodeDefsByName).toHaveProperty('Experimental')
    })

    it('should include nodes filtered out of visibleNodeDefs', () => {
      const normal = createMockNodeDef({
        name: 'Normal',
        deprecated: false
      })
      const deprecated = createMockNodeDef({
        name: 'Deprecated',
        deprecated: true
      })

      store.updateNodeDefs([normal, deprecated])

      // visibleNodeDefs filters out deprecated by default
      expect(store.visibleNodeDefs).toHaveLength(1)

      // allNodeDefsByName includes all
      expect(store.allNodeDefsByName).toHaveProperty('Normal')
      expect(store.allNodeDefsByName).toHaveProperty('Deprecated')
    })
  })

  describe('subgraph widget input specs', () => {
    function setupPromotedPrompt(nodeDef: ComfyNodeDef): SubgraphNode {
      store.updateNodeDefs([nodeDef])
      const subgraph = createTestSubgraph()
      const host = createTestSubgraphNode(subgraph)
      const graph = host.graph as LGraph
      graph.add(host)

      const interior = new LGraphNode('PromptNode', 'PromptNode')
      const input = interior.addInput('prompt', 'STRING')
      const widget = interior.addWidget(
        'text',
        'prompt',
        'current edited value',
        () => undefined
      )
      input.widget = { name: widget.name }
      subgraph.add(interior)
      promoteValueWidgetViaSubgraphInput(host, interior, widget)
      return host
    }

    it('resolves the interior node definition spec, not the current value', () => {
      const host = setupPromotedPrompt(
        createMockNodeDef({
          name: 'PromptNode',
          input: {
            required: { prompt: ['STRING', { default: 'real default' }] }
          }
        })
      )

      expect(store.getInputSpecForWidget(host, 'prompt')).toMatchObject({
        name: 'prompt',
        type: 'STRING',
        default: 'real default'
      })
    })

    it('does not fabricate a default from the current promoted value', () => {
      const host = setupPromotedPrompt(
        createMockNodeDef({
          name: 'PromptNode',
          input: { required: { prompt: ['STRING', {}] } }
        })
      )

      const spec = store.getInputSpecForWidget(host, 'prompt')
      expect(spec?.type).toBe('STRING')
      expect(spec?.default).toBeUndefined()
    })
  })

  describe('dynamic combo input ownership', () => {
    it('returns the live selector for a child owned by its selected option', () => {
      store.updateNodeDefs([
        createMockNodeDef({
          input: {
            required: {
              mode: [
                'COMFY_DYNAMICCOMBO_V3',
                {
                  options: [
                    {
                      key: 'scale',
                      inputs: { required: { multiplier: ['FLOAT', {}] } }
                    }
                  ]
                }
              ]
            }
          }
        })
      ])
      const node = new LGraphNode('TestNode', 'TestNode')
      node.addWidget('combo', 'mode', 'scale', () => undefined, {
        values: ['scale']
      })

      expect(
        store.getDynamicComboSelectionForInput(node, 'mode.multiplier')
      ).toEqual({ widget: 'mode', value: 'scale' })
    })

    it('does not claim a dynamic-group child with a dotted name', () => {
      store.updateNodeDefs([
        createMockNodeDef({
          input: {
            required: {
              mode: [
                'COMFY_DYNAMICGROUP_V3',
                {
                  min: 0,
                  max: 2,
                  template: { required: { multiplier: ['FLOAT', {}] } }
                }
              ]
            }
          }
        })
      ])
      const node = new LGraphNode('TestNode', 'TestNode')

      expect(
        store.getDynamicComboSelectionForInput(node, 'mode.0.multiplier')
      ).toBeUndefined()
    })
  })

  describe('performance', () => {
    it('should perform single traversal for multiple filters', () => {
      let filterCallCount = 0

      // Register multiple filters that count their calls
      for (let i = 0; i < 5; i++) {
        store.registerNodeDefFilter({
          id: `test.counter-${i}`,
          name: `Counter ${i}`,
          predicate: () => {
            filterCallCount++
            return true
          }
        })
      }

      const nodes = Array.from({ length: 10 }, (_, i) =>
        createMockNodeDef({ name: `node${i}` })
      )
      store.updateNodeDefs(nodes)

      // Force recomputation by accessing visibleNodeDefs
      expect(store.visibleNodeDefs).toBeDefined()

      // Each node (10) should be checked by each filter (5 test + 2 core = 7 total)
      expect(filterCallCount).toBe(10 * 5)
    })
  })

  describe('node frequencies', () => {
    it('omits frequencies for unavailable node definitions', async () => {
      store.updateNodeDefs([createMockNodeDef()])
      vi.spyOn(axios, 'get').mockResolvedValueOnce({
        data: { TestNode: 10, MissingNode: 9 }
      })

      const frequencyStore = useNodeFrequencyStore()
      await frequencyStore.loadNodeFrequencies()

      expect(store.topNodeDefs.map(({ name }) => name)).toEqual(['TestNode'])
    })

    it('places superseded top nodes below their replacement', async () => {
      store.updateNodeDefs([
        createMockNodeDef({ name: 'Legacy', superseded_by: 'Current' }),
        createMockNodeDef({ name: 'Other' }),
        createMockNodeDef({ name: 'Current' })
      ])
      vi.spyOn(axios, 'get').mockResolvedValueOnce({
        data: { Legacy: 10, Other: 9, Current: 8 }
      })

      await useNodeFrequencyStore().loadNodeFrequencies()

      expect(store.topNodeDefs.map(({ name }) => name)).toEqual([
        'Other',
        'Current',
        'Legacy'
      ])
    })
  })
})
