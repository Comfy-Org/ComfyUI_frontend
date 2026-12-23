import type { IWidget } from '@comfyorg/graph-model/widgets'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { LGraph } from '@/lib/litegraph/src/litegraph'

import { subgraphTest } from './__fixtures__/subgraphFixtures'
import {
  createTestSubgraph,
  createTestSubgraphNode,
  resetSubgraphFixtureState,
} from './__fixtures__/subgraphHelpers'

beforeEach(() => {
  resetSubgraphFixtureState()
})

type InputWithWidget = {
  _widget?: IWidget | { type: string; value: unknown; name: string }
  _connection?: { id: number; type: string }
  _listenerController?: AbortController
}

describe('SubgraphNode Memory Management', () => {
  describe('Event Listener Cleanup', () => {
    it('should register event listeners on construction', () => {
      const subgraph = createTestSubgraph()

      const addEventSpy = vi.spyOn(subgraph.events, 'addEventListener')
      const initialCalls = addEventSpy.mock.calls.length

      createTestSubgraphNode(subgraph)

      expect(addEventSpy.mock.calls.length).toBeGreaterThan(initialCalls)

      const eventTypes = addEventSpy.mock.calls.map((call) => call[0])
      expect(eventTypes).toContain('input-added')
      expect(eventTypes).toContain('removing-input')
      expect(eventTypes).toContain('output-added')
      expect(eventTypes).toContain('removing-output')
      expect(eventTypes).toContain('renaming-input')
      expect(eventTypes).toContain('renaming-output')
    })

    it('should clean up input listeners on removal', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'input1', type: 'number' }],
      })
      const subgraphNode = createTestSubgraphNode(subgraph)

      expect(subgraphNode.inputs[0]._listenerController).toBeDefined()
      expect(subgraphNode.inputs[0]._listenerController?.signal.aborted).toBe(
        false,
      )

      subgraphNode.onRemoved()

      expect(subgraphNode.inputs[0]._listenerController?.signal.aborted).toBe(
        true,
      )
    })

    it('should not accumulate listeners during reconfiguration', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'input1', type: 'number' }],
      })
      const subgraphNode = createTestSubgraphNode(subgraph)

      const addEventSpy = vi.spyOn(subgraph.events, 'addEventListener')
      const initialCalls = addEventSpy.mock.calls.length

      for (let i = 0; i < 5; i++) {
        subgraphNode.configure({
          id: subgraphNode.id,
          type: subgraph.id,
          pos: [100 * i, 100 * i],
          size: [200, 100],
          inputs: [],
          outputs: [],
          properties: {},
          flags: {},
          mode: 0,
          order: 0,
        })
      }

      const finalCalls = addEventSpy.mock.calls.length
      expect(
        finalCalls,
        'reconfigure re-adds no subgraph-level listeners',
      ).toBe(initialCalls)
    })
  })

  describe('Widget Promotion Memory Management', () => {
    it('should not leak widgets during reconfiguration', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'input1', type: 'number' }],
      })
      const subgraphNode = createTestSubgraphNode(subgraph)

      const initialWidgetCount = subgraphNode.widgets.length

      for (let i = 0; i < 3; i++) {
        subgraphNode.configure({
          id: subgraphNode.id,
          type: subgraph.id,
          pos: [100, 100],
          size: [200, 100],
          inputs: [],
          outputs: [],
          properties: {},
          flags: {},
          mode: 0,
          order: 0,
        })
      }

      expect(subgraphNode.widgets.length).toBe(initialWidgetCount)
    })
  })
})

describe('SubgraphMemory - Event Listener Management', () => {
  subgraphTest(
    'event handlers still work after node creation',
    ({ emptySubgraph }) => {
      const rootGraph = new LGraph()
      const subgraphNode = createTestSubgraphNode(emptySubgraph)
      rootGraph.add(subgraphNode)

      const handler = vi.fn()
      emptySubgraph.events.addEventListener('input-added', handler)

      emptySubgraph.addInput('test', 'number')

      expect(handler).toHaveBeenCalledTimes(1)
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'input-added',
        }),
      )
    },
  )

  subgraphTest(
    'can add and remove multiple nodes without errors',
    ({ emptySubgraph }) => {
      const rootGraph = new LGraph()
      const nodes: ReturnType<typeof createTestSubgraphNode>[] = []

      for (let i = 0; i < 5; i++) {
        const subgraphNode = createTestSubgraphNode(emptySubgraph)
        rootGraph.add(subgraphNode)
        nodes.push(subgraphNode)
      }

      expect(rootGraph.nodes.length).toBe(5)

      for (const node of nodes) {
        rootGraph.remove(node)
      }

      expect(rootGraph.nodes.length).toBe(0)
    },
  )

  subgraphTest(
    'supports AbortController cleanup patterns',
    ({ emptySubgraph }) => {
      const abortController = new AbortController()
      const { signal } = abortController

      const handler = vi.fn()

      emptySubgraph.events.addEventListener('input-added', handler, { signal })

      emptySubgraph.addInput('test1', 'number')
      expect(handler).toHaveBeenCalledTimes(1)

      abortController.abort()

      emptySubgraph.addInput('test2', 'number')
      expect(handler).toHaveBeenCalledTimes(1)
    },
  )

  subgraphTest(
    'handles multiple creation/deletion cycles',
    ({ emptySubgraph }) => {
      const rootGraph = new LGraph()

      for (let cycle = 0; cycle < 3; cycle++) {
        const nodes = []

        for (let i = 0; i < 5; i++) {
          const subgraphNode = createTestSubgraphNode(emptySubgraph)
          rootGraph.add(subgraphNode)
          nodes.push(subgraphNode)
        }

        expect(rootGraph.nodes.length).toBe(5)

        for (const node of nodes) {
          rootGraph.remove(node)
        }

        expect(rootGraph.nodes.length).toBe(0)
      }
    },
  )
})

describe('SubgraphMemory - Reference Management', () => {
  it('maintains proper parent-child references while attached', () => {
    const rootGraph = new LGraph()
    const subgraph = createTestSubgraph()
    const subgraphNode = createTestSubgraphNode(subgraph, {
      parentGraph: rootGraph,
    })

    rootGraph.add(subgraphNode)
    expect(subgraphNode.graph).toBe(rootGraph)
    expect(rootGraph.nodes).toContain(subgraphNode)
  })

  it('prevents circular reference creation', () => {
    const subgraph = createTestSubgraph({ nodeCount: 1 })
    const subgraphNode = createTestSubgraphNode(subgraph)

    expect(subgraph.nodes).not.toContain(subgraphNode)

    expect(subgraphNode.subgraph).toBe(subgraph)
    expect(subgraph.nodes.includes(subgraphNode)).toBe(false)
  })
})

describe('SubgraphMemory - Widget Reference Management', () => {
  subgraphTest(
    'cleans up references during node removal',
    ({ simpleSubgraph }) => {
      const subgraphNode = createTestSubgraphNode(simpleSubgraph)
      const input = subgraphNode.inputs[0]
      const output = subgraphNode.outputs[0]

      const mockReferences = {
        widget: { type: 'number', value: 42, name: 'mock_widget' },
        connection: { id: 1, type: 'number' },
        listener: vi.fn(),
      }

      ;(input as InputWithWidget)._widget = mockReferences.widget
      ;(input as InputWithWidget)._connection = mockReferences.connection
      ;(output as InputWithWidget)._connection = mockReferences.connection

      expect((input as InputWithWidget)._widget).toBe(mockReferences.widget)
      expect((input as InputWithWidget)._connection).toBe(
        mockReferences.connection,
      )

      subgraphNode.onRemoved()

      if ('_listenerController' in input) {
        expect(
          (input as InputWithWidget)._listenerController?.signal.aborted,
        ).toBe(true)
      }
    },
  )
})

describe('SubgraphMemory - Performance and Scale', () => {
  subgraphTest(
    'handles multiple subgraphs in same graph',
    ({ subgraphWithNode }) => {
      const { parentGraph } = subgraphWithNode
      const subgraphA = createTestSubgraph({ name: 'Subgraph A' })
      const subgraphB = createTestSubgraph({ name: 'Subgraph B' })

      const nodeA = createTestSubgraphNode(subgraphA)
      const nodeB = createTestSubgraphNode(subgraphB)

      parentGraph.add(nodeA)
      parentGraph.add(nodeB)

      expect(nodeA.graph).toBe(parentGraph)
      expect(nodeB.graph).toBe(parentGraph)
      expect(
        parentGraph.nodes.length,
        'the fixture subgraph node plus nodeA and nodeB',
      ).toBe(3)

      parentGraph.remove(nodeA)
      parentGraph.remove(nodeB)

      expect(
        parentGraph.nodes.length,
        'only the fixture subgraph node remains',
      ).toBe(1)
    },
  )

  it('handles many instances without issues', () => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'stress_input', type: 'number' }],
      outputs: [{ name: 'stress_output', type: 'number' }],
    })

    const rootGraph = new LGraph()
    const instances = []

    for (let i = 0; i < 25; i++) {
      const instance = createTestSubgraphNode(subgraph)
      rootGraph.add(instance)
      instances.push(instance)
    }

    expect(instances.length).toBe(25)
    expect(rootGraph.nodes.length).toBe(25)

    for (const instance of instances) {
      rootGraph.remove(instance)
    }

    expect(rootGraph.nodes.length).toBe(0)
  })
})
