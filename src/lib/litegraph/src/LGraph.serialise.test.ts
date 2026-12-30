import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { describe } from 'vitest'

import {
  LGraph,
  LGraphGroup,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import type { ISerialisedGraph } from '@/lib/litegraph/src/litegraph'
import { createTestSubgraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { registerSubgraphNodeLifetime } from '@/lib/litegraph/src/subgraph/subgraphNodeLifetime'
import { useLinkStore } from '@/stores/linkStore'
import { useNodeDataStore } from '@/stores/nodeDataStore'

import { test } from './__fixtures__/testExtensions'

const mockReportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError,
}))

describe('LGraph Serialisation', () => {
  test('can (de)serialise node / group titles', ({ expect, minimalGraph }) => {
    const nodeTitle = 'Test Node'
    const groupTitle = 'Test Group'

    minimalGraph.add(new LGraphNode(nodeTitle))
    minimalGraph.add(new LGraphGroup(groupTitle))

    expect(minimalGraph.nodes.length).toBe(1)
    expect(minimalGraph.nodes[0].title).toEqual(nodeTitle)

    expect(minimalGraph.groups.length).toBe(1)
    expect(minimalGraph.groups[0].title).toEqual(groupTitle)

    const serialized = JSON.stringify(minimalGraph.serialize())
    const deserialized = JSON.parse(serialized) as ISerialisedGraph
    minimalGraph.clear()

    const copied = new LGraph(deserialized)
    expect(copied.nodes.length).toBe(1)
    expect(copied.groups.length).toBe(1)
  })

  test('registers connected links after a JSON round trip', ({ expect }) => {
    class ConnectedNode extends LGraphNode {
      constructor() {
        super('Connected')
        this.addInput('input', 'number')
        this.addOutput('output', 'number')
      }
    }

    LiteGraph.registerNodeType('test/connected', ConnectedNode)
    const graph = new LGraph()
    const source = LiteGraph.createNode('test/connected', 'Source')!
    const target = LiteGraph.createNode('test/connected', 'Target')!
    graph.add(source)
    graph.add(target)
    const link = source.connect(0, target, 0)!

    const expectedLink = {
      id: link.id,
      originNodeId: source.id,
      originSlot: 0,
      targetNodeId: target.id,
      targetSlot: 0,
    }
    const serialized = JSON.stringify(graph.serialize())
    graph.clear()

    const copied = new LGraph(JSON.parse(serialized) as ISerialisedGraph)
    const copiedLink = useLinkStore().getInputSlotLink(
      graphScopeOf(copied),
      expectedLink.targetNodeId,
      expectedLink.targetSlot,
    )

    expect(copiedLink).toMatchObject(expectedLink)
  })

  test('falls back to live adapters when a node is missing from the store', ({
    expect,
  }) => {
    const graph = new LGraph()
    const registered = new LGraphNode('Registered')
    graph.add(registered)
    const adapterOnly = new LGraphNode('Adapter only')
    adapterOnly.id = toNodeId(99)
    adapterOnly.graph = graph
    adapterOnly._state.graphId = graph.id
    adapterOnly._graphScope = graphScopeOf(graph)
    graph._nodes.push(adapterOnly)

    const serialized = graph.serialize()

    expect(serialized.nodes.map(({ title }) => title)).toEqual([
      'Registered',
      'Adapter only',
    ])
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message: 'Graph serialization state mismatch',
      }),
      {
        surface: 'graph',
        errorType: 'graph_serialization_state_mismatch',
        sentryMode: 'once_per_page',
        tags: {
          outcome: 'degraded',
          mismatch_kind: 'live_without_stored_state',
        },
        context: {
          graphId: graph.id,
          rootGraphId: graph.rootGraph.id,
          mismatch: `live node ${adapterOnly.id} has no stored state`,
          mismatchKind: 'live_without_stored_state',
          nodeId: adapterOnly.id,
          nodeGraphId: graph.id,
          stateGraphId: graph.id,
          registrationRootGraphId: graph.rootGraph.id,
          registrationOwningGraphId: graph.id,
        },
      },
    )
  })

  test('reports each distinct mismatch once while the graph keeps serialising', ({
    expect,
  }) => {
    const graph = new LGraph()
    graph.add(new LGraphNode('Registered'))
    const detach = (id: number) => {
      const node = new LGraphNode(`Detached ${id}`)
      node.id = toNodeId(id)
      graph._nodes.push(node)
    }
    detach(99)

    graph.serialize()
    graph.serialize()
    graph.serialize()
    expect(mockReportError).toHaveBeenCalledOnce()

    graph._nodes.pop()
    detach(100)
    graph.serialize()
    const serialized = graph.serialize()

    expect(serialized.nodes.map(({ title }) => title)).toEqual([
      'Registered',
      'Detached 100',
    ])
    expect(mockReportError).toHaveBeenCalledTimes(2)
    expect(mockReportError).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        tags: {
          outcome: 'degraded',
          mismatch_kind: 'live_without_stored_state',
        },
        context: expect.objectContaining({ nodeId: toNodeId(100) }),
      }),
    )
  })

  test.for([
    {
      scope: 'owning graph',
      createPair: () => {
        const rootGraph = new LGraph()
        return [
          createTestSubgraph({ rootGraph }),
          createTestSubgraph({ rootGraph }),
        ] as const
      },
    },
    {
      scope: 'root graph',
      createPair: () => {
        const first = createTestSubgraph({ rootGraph: new LGraph() })
        return [
          first,
          createTestSubgraph({ rootGraph: new LGraph(), id: first.id }),
        ] as const
      },
    },
  ])(
    'reports the same node mismatch independently across $scope',
    ({ createPair }, { expect }) => {
      const [first, second] = createPair()
      const firstDetached = new LGraphNode('Detached')
      firstDetached.id = toNodeId(99)
      first._nodes.push(firstDetached)
      first.asSerialisable()

      const secondDetached = new LGraphNode('Detached')
      secondDetached.id = toNodeId(99)
      second._nodes.push(secondDetached)
      second.asSerialisable()

      expect(mockReportError).toHaveBeenCalledTimes(2)
    },
  )

  test('reports a different mismatch kind for the same graph and node', ({
    expect,
  }) => {
    const graph = createTestSubgraph({ rootGraph: new LGraph() })
    const node = new LGraphNode('Node')
    node.id = toNodeId(99)
    graph._nodes.push(node)
    graph.asSerialisable()

    graph._nodes.pop()
    graph.add(node)
    expect(node.id).toBe(toNodeId(99))
    graph._nodes.pop()
    graph.asSerialisable()

    expect(
      mockReportError.mock.calls.map(
        ([, payload]) => payload.tags.mismatch_kind,
      ),
    ).toEqual(['live_without_stored_state', 'stored_without_live_adapter'])
  })

  test('reports absent graph provenance for a detached live node', ({
    expect,
  }) => {
    const graph = new LGraph()
    const registered = new LGraphNode('Registered')
    graph.add(registered)
    const detached = new LGraphNode('Detached')
    detached.id = toNodeId(99)
    graph._nodes.push(detached)

    const serialized = graph.serialize()

    expect(serialized.nodes.map(({ title }) => title)).toEqual([
      'Registered',
      'Detached',
    ])
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message: 'Graph serialization state mismatch',
      }),
      {
        surface: 'graph',
        errorType: 'graph_serialization_state_mismatch',
        sentryMode: 'once_per_page',
        tags: {
          outcome: 'degraded',
          mismatch_kind: 'live_without_stored_state',
        },
        context: {
          graphId: graph.id,
          rootGraphId: graph.rootGraph.id,
          mismatch: `live node ${detached.id} has no stored state`,
          mismatchKind: 'live_without_stored_state',
          nodeId: detached.id,
          nodeGraphId: null,
          stateGraphId: detached._state.graphId,
          registrationRootGraphId: null,
          registrationOwningGraphId: null,
        },
      },
    )
  })

  test('reports both sides of mixed stored and live divergence', ({
    expect,
  }) => {
    const graph = new LGraph()
    const storedOnly = new LGraphNode('Stored only')
    graph.add(storedOnly)
    graph._nodes = []
    storedOnly._state.graphId = 'stored-only-state-graph-id'
    const liveOnly = new LGraphNode('Live only')
    liveOnly.id = toNodeId(99)
    liveOnly.graph = new LGraph()
    liveOnly._state.graphId = 'live-only-state-graph-id'
    liveOnly._graphScope = graphScopeOf({
      id: 'live-only-registration-owning-graph-id',
      rootGraph: { id: 'live-only-registration-root-graph-id' },
    })
    graph._nodes.push(liveOnly)

    const serialized = graph.serialize()

    expect(serialized.nodes.map(({ title }) => title)).toEqual(['Live only'])
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message: 'Graph serialization state mismatch',
      }),
      {
        surface: 'graph',
        errorType: 'graph_serialization_state_mismatch',
        sentryMode: 'once_per_page',
        tags: {
          outcome: 'degraded',
          mismatch_kind: 'stored_and_live_diverged',
        },
        context: {
          graphId: graph.id,
          rootGraphId: graph.rootGraph.id,
          mismatch: `stored node ${storedOnly.id} has no live adapter; live node ${liveOnly.id} has no stored state`,
          mismatchKind: 'stored_and_live_diverged',
          storedOnlyNodeId: storedOnly.id,
          storedOnlyStateGraphId: 'stored-only-state-graph-id',
          liveOnlyNodeId: liveOnly.id,
          liveOnlyNodeGraphId: liveOnly.graph.id,
          liveOnlyStateGraphId: 'live-only-state-graph-id',
          liveOnlyRegistrationRootGraphId:
            'live-only-registration-root-graph-id',
          liveOnlyRegistrationOwningGraphId:
            'live-only-registration-owning-graph-id',
        },
      },
    )
  })

  test('reports the owning, node-state, and registration graph ids separately', ({
    expect,
  }) => {
    const rootGraph = new LGraph()
    const subgraph = createTestSubgraph({ rootGraph })
    const attachedGraph = new LGraph()
    const registered = new LGraphNode('Registered')
    subgraph.add(registered)
    const staleScope = new LGraphNode('Stale scope')
    staleScope.id = toNodeId(99)
    staleScope.graph = attachedGraph
    staleScope._state.graphId = 'state-graph-id'
    staleScope._graphScope = graphScopeOf({
      id: 'registration-owning-graph-id',
      rootGraph: { id: 'registration-root-graph-id' },
    })
    subgraph._nodes.push(staleScope)

    expect(
      new Set([
        subgraph.id,
        rootGraph.id,
        attachedGraph.id,
        'state-graph-id',
        'registration-owning-graph-id',
        'registration-root-graph-id',
      ]).size,
    ).toBe(6)

    subgraph.asSerialisable()

    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message: 'Graph serialization state mismatch',
      }),
      {
        surface: 'graph',
        errorType: 'graph_serialization_state_mismatch',
        sentryMode: 'once_per_page',
        tags: {
          outcome: 'degraded',
          mismatch_kind: 'live_without_stored_state',
        },
        context: {
          graphId: subgraph.id,
          rootGraphId: rootGraph.id,
          mismatch: `live node ${staleScope.id} has no stored state`,
          mismatchKind: 'live_without_stored_state',
          nodeId: staleScope.id,
          nodeGraphId: attachedGraph.id,
          stateGraphId: 'state-graph-id',
          registrationRootGraphId: 'registration-root-graph-id',
          registrationOwningGraphId: 'registration-owning-graph-id',
        },
      },
    )
  })

  test('serialises a node held twice in the live array only once', ({
    expect,
  }) => {
    const graph = new LGraph()
    const node = new LGraphNode('Doubled')
    graph.add(node)
    graph._nodes.push(node)

    const serialized = graph.serialize()

    expect(serialized.nodes.map(({ title }) => title)).toEqual(['Doubled'])
    expect(mockReportError).not.toHaveBeenCalled()
  })

  test('serialises stored state when a default adapter has a duplicate id', ({
    expect,
  }) => {
    const graph = new LGraph()
    const registered = new LGraphNode('Registered')
    graph.add(registered)
    const impostor = new LGraphNode('Impostor')
    impostor.id = registered.id
    graph._nodes.push(impostor)

    expect(graph.serialize().nodes.map(({ title }) => title)).toEqual([
      'Registered',
    ])
    expect(mockReportError).not.toHaveBeenCalled()
  })

  test('serialises a duplicated live node once through the fallback', ({
    expect,
  }) => {
    const graph = new LGraph()
    const node = new LGraphNode('Doubled')
    graph.add(node)
    graph._nodes.push(node)
    const adapterOnly = new LGraphNode('Adapter only')
    adapterOnly.id = toNodeId(99)
    graph._nodes.push(adapterOnly)

    const serialized = graph.serialize()

    expect(serialized.nodes.map(({ title }) => title)).toEqual([
      'Doubled',
      'Adapter only',
    ])
    expect(mockReportError).toHaveBeenCalledOnce()
  })

  test('serialises one entry per id when distinct live nodes share an id', ({
    expect,
  }) => {
    const graph = new LGraph()
    const registered = new LGraphNode('Registered')
    graph.add(registered)
    const impostor = new LGraphNode('Impostor')
    impostor.id = registered.id
    graph._nodes.push(impostor)
    const adapterOnly = new LGraphNode('Adapter only')
    adapterOnly.id = toNodeId(99)
    graph._nodes.push(adapterOnly)

    const serialized = graph.serialize()

    const ids = serialized.nodes.map(({ id }) => id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toHaveLength(2)
    expect(new Set(ids)).toEqual(
      new Set([registered.id, adapterOnly.id].map(Number)),
    )
    expect(mockReportError).toHaveBeenCalledOnce()
  })

  test('round trips namespaced node and graph extension payloads', ({
    expect,
    minimalGraph,
  }) => {
    const node = new LGraphNode('Extended')
    minimalGraph.add(node)
    node.onSerialize = (data) => {
      data.extensions = { 'example.node': { enabled: true } }
    }
    minimalGraph.onSerialize = (data) => {
      data.revision = 999
      data.extensions = { 'example.graph': { version: 1 } }
    }

    const saved = structuredClone(minimalGraph.asSerialisable())
    expect(saved.revision).toBe(999)
    minimalGraph.clear()
    const copied = new LGraph()
    copied.configure(saved)

    expect(copied.asSerialisable().extensions).toEqual({
      'example.graph': { version: 1 },
    })
    expect(copied.nodes[0].serialize().extensions).toEqual({
      'example.node': { enabled: true },
    })
  })

  test('binds serialization hooks to live instances with plain data arguments', ({
    expect,
  }) => {
    const graph = new LGraph()
    const node = new LGraphNode('Before serialize')
    graph.add(node)

    node.onSerialize = function (data) {
      expect(this).toBe(node)
      expect(data).not.toBe(this)
      expect(Object.getPrototypeOf(data)).toBe(Object.prototype)
      this.title = 'After serialize'
    }
    graph.onSerialize = function (data) {
      expect(this).toBe(graph)
      expect(data).not.toBe(this)
      expect(Object.getPrototypeOf(data)).toBe(Object.prototype)
      this.extra.serialized = true
    }

    node.serialize()
    graph.asSerialisable()

    expect(node.title).toBe('After serialize')
    expect(graph.extra.serialized).toBe(true)
  })

  test('binds configure hooks to live instances with plain data arguments', ({
    expect,
  }) => {
    const graph = new LGraph()
    const node = new LGraphNode('Before configure')
    const nodeData = node.serialize()
    const graphData = graph.asSerialisable()

    node.onConfigure = function (data) {
      expect(this).toBe(node)
      expect(data).not.toBe(this)
      expect(Object.getPrototypeOf(data)).toBe(Object.prototype)
      this.title = 'After configure'
    }
    graph.onConfigure = function (data) {
      expect(this).toBe(graph)
      expect(data).not.toBe(this)
      expect(Object.getPrototypeOf(data)).toBe(Object.prototype)
      this.extra.configured = true
    }

    node.configure(nodeData)
    graph.configure(graphData)

    expect(node.title).toBe('After configure')
    expect(graph.extra.configured).toBe(true)
  })

  test('preserves canonical hook mutations while isolating legacy payloads', ({
    expect,
    minimalGraph,
  }) => {
    const node = new LGraphNode('Canonical')
    minimalGraph.add(node)
    node.onSerialize = (data) => {
      data.pos = [999, 999]
      Object.assign(data, { legacyData: { retained: true } })
    }

    const saved = node.serialize()
    expect(saved.pos).toEqual([999, 999])
    expect(saved.extensions).toEqual({ legacyData: { retained: true } })
    expect(Reflect.get(saved, 'legacyData')).toEqual({ retained: true })

    let configuredLegacyData: unknown
    node.onConfigure = (data) => {
      configuredLegacyData = Reflect.get(data, 'legacyData')
    }
    node.configure(Object.assign(saved, { legacyData: { retained: true } }))

    expect(configuredLegacyData).toEqual({ retained: true })
    expect(Reflect.get(node, 'legacyData')).toEqual({ retained: true })
  })

  test('passes a shallow copy, not the caller live serialized object, to configure hooks', ({
    expect,
  }) => {
    const node = new LGraphNode('Extended')
    const saved = Object.assign(node.serialize(), {
      legacyData: { retained: true },
    })
    let configuredData: object | undefined
    node.onConfigure = (data) => {
      configuredData = data
      Object.assign(data, { mutated: true })
    }

    node.configure(saved)

    expect(configuredData).not.toBe(saved)
    expect(Reflect.get(node, 'legacyData')).toEqual({ retained: true })
    expect(saved).not.toHaveProperty('mutated')
  })

  test('does not apply unsafe extension keys to the configure view', ({
    expect,
  }) => {
    const node = new LGraphNode('Extended')
    const saved = node.serialize()
    saved.extensions = Object.fromEntries([['__proto__', { polluted: true }]])
    let configuredPrototype: object | null | undefined
    node.onConfigure = (data) => {
      configuredPrototype = Object.getPrototypeOf(data)
    }

    node.configure(saved)

    expect(configuredPrototype).toBe(Object.prototype)
    expect(node.serialize().extensions).toBeUndefined()
  })

  test('isolates graph extension payloads from graph properties', ({
    expect,
  }) => {
    const graph = new LGraph()
    let configuredData: object | undefined
    graph.onConfigure = (data) => {
      configuredData = data
    }

    graph.configure(
      Object.assign(graph.asSerialisable(), {
        extensions: { namespaced: { enabled: true } },
        legacyData: { retained: true },
      }),
    )

    expect(configuredData).toMatchObject({
      namespaced: { enabled: true },
      legacyData: { retained: true },
    })
    expect(graph.asSerialisable().extensions).toEqual({
      namespaced: { enabled: true },
      legacyData: { retained: true },
    })
    expect(Object.hasOwn(graph, 'extensions')).toBe(false)
    expect(Reflect.get(graph, 'legacyData')).toEqual({ retained: true })

    const clean = graph.asSerialisable()
    delete clean.extensions
    Reflect.deleteProperty(clean, 'legacyData')
    graph.configure(clean)
    expect(configuredData).not.toHaveProperty('legacyData')
    expect(graph.asSerialisable().extensions).toBeUndefined()
    expect(Object.hasOwn(graph, 'extensions')).toBe(false)
    expect(Object.hasOwn(graph, 'legacyData')).toBe(false)
  })

  test('removes namespaced extension payload keys across serializations', ({
    expect,
    minimalGraph,
  }) => {
    const node = new LGraphNode('Extended')
    minimalGraph.add(node)
    node.onSerialize = (data) => {
      data.extensions = { 'example.node': { enabled: true } }
    }
    minimalGraph.onSerialize = (data) => {
      data.extensions = { 'example.graph': { version: 1 } }
    }

    expect(node.serialize().extensions).toHaveProperty('example.node')
    expect(minimalGraph.asSerialisable().extensions).toHaveProperty(
      'example.graph',
    )

    node.onSerialize = (data) => {
      delete data.extensions?.['example.node']
    }
    minimalGraph.onSerialize = (data) => {
      delete data.extensions?.['example.graph']
    }

    expect(node.serialize().extensions).toBeUndefined()
    expect(minimalGraph.asSerialisable().extensions).toBeUndefined()
  })

  test('retains legacy flat payload updates across serializations', ({
    expect,
    minimalGraph,
  }) => {
    const node = new LGraphNode('Extended')
    minimalGraph.add(node)
    node.onSerialize = (data) => {
      Object.assign(data, { legacyData: { version: 1 } })
    }
    expect(node.serialize().extensions).toEqual({
      legacyData: { version: 1 },
    })

    node.onSerialize = (data) => {
      Object.assign(data, { legacyData: { version: 2 } })
    }
    expect(node.serialize().extensions).toEqual({
      legacyData: { version: 2 },
    })
  })

  test('drops cyclic extension payloads without aborting serialization', ({
    expect,
  }) => {
    const node = new LGraphNode('Extended')
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    node.onSerialize = (data) => {
      Object.assign(data, { cyclic })
    }

    expect(() => node.serialize()).not.toThrow()
    expect(node.serialize()).not.toHaveProperty('extensions.cyclic')
    expect(console.warn).toHaveBeenCalledWith(
      'LiteGraph: ignoring non-serializable extension payload',
    )
  })

  describe('a node subclass whose own id property shadows the accessor', () => {
    class ShadowedIdNode extends LGraphNode {
      constructor(title: string) {
        super(title)
        Object.defineProperty(this, 'id', {
          value: -1,
          writable: true,
          enumerable: true,
          configurable: true,
        })
      }
    }

    test('registers the node in the store under its assigned id', ({
      expect,
    }) => {
      const graph = new LGraph()
      const node = new ShadowedIdNode('Shadowed')
      graph.add(node)

      expect(node.id).not.toBe(toNodeId(-1))
      expect(node._state.id).toBe(node.id)
      expect(
        useNodeDataStore()
          .getGraphNodesFor(graph.rootGraph.id, graph.id)
          .map(({ id }) => id),
      ).toEqual([node.id])
    })

    test('refuses a node whose own id cannot be removed', ({ expect }) => {
      const graph = new LGraph()
      const node = new LGraphNode('Locked shadow')
      Object.defineProperty(node, 'id', {
        value: -1,
        writable: true,
        enumerable: true,
        configurable: false,
      })

      expect(graph.add(node)).toBeUndefined()
      expect(graph.nodes).not.toContain(node)
      expect(node.graph).toBeFalsy()
      expect(
        useNodeDataStore().getGraphNodesFor(graph.rootGraph.id, graph.id),
      ).toEqual([])
      expect(console.warn).toHaveBeenCalledWith(
        'LiteGraph: refusing to add a node whose own id property cannot be removed',
      )
    })

    test('closes the lifetime of a node it refuses', ({ expect }) => {
      const graph = new LGraph()
      const node = new LGraphNode('Locked lifetime')
      const lifetime = new AbortController()
      registerSubgraphNodeLifetime(node, lifetime)
      Object.defineProperty(node, 'id', {
        value: -1,
        writable: true,
        configurable: false,
      })

      graph.add(node)

      expect(lifetime.signal.aborted).toBe(true)
    })

    test('keeps the registered id on a later write and guards a re-add', ({
      expect,
    }) => {
      const graph = new LGraph()
      const node = new ShadowedIdNode('Shadowed')
      graph.add(node)
      const registeredId = node.id

      node.id = toNodeId('extension-write')

      expect(() => graph.add(node)).toThrow('re-adding the same node instance')

      expect(node.id).toBe(registeredId)
      expect(node._state.id).toBe(registeredId)
      expect(graph.nodes.filter((n) => n === node)).toHaveLength(1)
    })

    test('serialises from stored state without reporting a mismatch', ({
      expect,
    }) => {
      const graph = new LGraph()
      graph.add(new LGraphNode('Plain'))
      const node = new ShadowedIdNode('Shadowed')
      node.id = toNodeId(503)
      graph.add(node)

      const serialized = graph.serialize()

      expect(serialized.nodes.map(({ id }) => String(id))).toContain('503')
      expect(mockReportError).not.toHaveBeenCalled()
    })

    test.for([
      {
        name: 'getter and setter',
        descriptor: {
          get: (): number => -1,
          set: () => {},
          configurable: true,
        },
      },
      {
        name: 'getter only',
        descriptor: { get: (): number => -1, configurable: true },
      },
    ])('refuses a node with an own $name id', ({ descriptor }, { expect }) => {
      const graph = new LGraph()
      const node = new LGraphNode('Accessor shadow')
      Object.defineProperty(node, 'id', descriptor)

      expect(graph.add(node)).toBeUndefined()
      expect(graph.nodes).not.toContain(node)
      expect(
        useNodeDataStore().getGraphNodesFor(graph.rootGraph.id, graph.id),
      ).toEqual([])
      expect(console.warn).toHaveBeenCalledWith(
        'LiteGraph: refusing to add a node whose own id property cannot be removed',
      )
    })

    test.for([
      {
        name: 'non-configurable data',
        type: 'test/locked-own-id',
        descriptor: { value: -1, writable: true, configurable: false },
      },
      {
        name: 'getter-only',
        type: 'test/getter-own-id',
        descriptor: { get: (): number => -1, configurable: true },
      },
    ])(
      'keeps a node with an own $name id as a placeholder during workflow load',
      ({ type, descriptor }, { expect }) => {
        class LockedIdNode extends LGraphNode {
          constructor(title: string) {
            super(title)
            Object.defineProperty(this, 'id', descriptor)
          }
        }
        LiteGraph.registerNodeType(type, LockedIdNode)
        const graph = new LGraph()
        const workflow: ISerialisedGraph = {
          id: '00000000-0000-4000-8000-000000026059',
          revision: 0,
          version: 0.4,
          last_node_id: 5,
          last_link_id: 0,
          nodes: [
            {
              id: 5,
              type,
              pos: [10, 20],
              size: [140, 80],
              flags: {},
              order: 0,
              mode: 0,
              properties: { kept: 'yes' },
            },
          ],
          links: [],
          groups: [],
          config: {},
          extra: {},
        }
        graph.configure(workflow)

        expect(graph.nodes).toHaveLength(1)
        const [placeholder] = graph.nodes
        expect(placeholder).not.toBeInstanceOf(LockedIdNode)
        expect(placeholder.has_errors).toBe(true)
        expect(placeholder.id).toBe(toNodeId(5))

        const saved = graph.serialize().nodes
        expect(saved).toHaveLength(1)
        expect(saved[0]).toMatchObject({
          id: 5,
          type,
          properties: { kept: 'yes' },
        })
      },
    )
  })
})
