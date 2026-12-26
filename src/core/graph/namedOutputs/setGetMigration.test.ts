import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'

import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
  enableSubgraphNodeCreation,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { useOutputNameStore } from '@/stores/outputNameStore'

import {
  getOutputLabels,
  renameNamedLinks,
  setOutputName,
} from './namedOutputs'
import {
  convertSetGetNodesToNamedLinks,
  countConvertibleSetGetNodes,
  setGetSkipReason,
} from './setGetMigration'

function createHost(events: string[] = []) {
  return {
    emitBeforeChange: vi.fn(() => events.push('before')),
    emitAfterChange: vi.fn(() => events.push('after')),
    setDirty: vi.fn(),
  }
}

type SetGetType = 'SetNode' | 'GetNode' | 'easy setNode' | 'easy getNode'

function addSetGet(graph: LGraph, type: SetGetType, name: string) {
  const node = createTestNode(
    graph,
    type === 'SetNode' || type === 'easy setNode' ? ['*'] : [],
    ['*'],
    `${type} ${name}`,
  )
  node.type = type
  node.addWidget('text', 'Constant', name, () => {})
  return node
}

function linkInto(graph: LGraph, node: LGraphNode) {
  const link = inputLink(graph, node.id, 0)
  assert.exists(link)
  return {
    origin: link.origin_id,
    presentation: useLinkPresentationStore().getPresentation(
      graphScopeOf(graph),
      link.id,
    ),
  }
}

describe('convertSetGetNodesToNamedLinks', () => {
  it('replaces a Set/Get pair with a named output and hidden getters, keeping passthrough links plain, in one undo step', () => {
    const graph = new LGraph()
    const loader = createTestNode(graph, [], ['MODEL', 'CLIP'], 'Loader')
    const setter = addSetGet(graph, 'SetNode', 'clip_one')
    const getterA = addSetGet(graph, 'GetNode', 'clip_one')
    const getterB = addSetGet(graph, 'GetNode', 'clip_one')
    const [first, second, direct] = [0, 1, 2].map((i) =>
      createTestNode(graph, ['CLIP'], [], `Encode ${i}`),
    )
    loader.connect(1, setter, 0)
    getterA.connect(0, first, 0)
    getterB.connect(0, second, 0)
    setter.connect(0, direct, 0)
    const events: string[] = []

    expect(convertSetGetNodesToNamedLinks(createHost(events), graph)).toBe(true)

    expect(
      [setter, getterA, getterB].map(({ id }) => graph.getNodeById(id)),
    ).toEqual([null, null, null])
    expect(getOutputLabels(graph, { node: loader, slot: 1 })).toEqual([
      'clip_one',
    ])
    for (const encoder of [first, second])
      expect(linkInto(graph, encoder)).toEqual({
        origin: loader.id,
        presentation: { hidden: true, label: 'clip_one' },
      })
    expect(linkInto(graph, direct)).toEqual({
      origin: loader.id,
      presentation: undefined,
    })
    expect(inputLink(graph, first.id, 0)?.origin_slot).toBe(1)
    expect(events).toEqual(['before', 'after'])
  })

  it('gives a Set name another output already holds one #n suffix on the setter, its getters, and a promoted subgraph input', () => {
    const subgraph = createTestSubgraph()
    const graph = subgraph.rootGraph
    graph.subgraphs.set(subgraph.id, subgraph)
    const instance = graph.add(createTestSubgraphNode(subgraph))
    assert.exists(instance)
    const checkpoint = createTestNode(graph, [], ['MODEL'], 'Checkpoint')
    setOutputName(createHost(), graph, { node: checkpoint, slot: 0 }, 'clip')
    const loader = createTestNode(graph, [], ['CLIP'], 'Loader')
    const setter = addSetGet(graph, 'SetNode', 'clip')
    const getter = addSetGet(graph, 'GetNode', 'clip')
    const encoder = createTestNode(graph, ['CLIP'], [], 'Encoder')
    const innerGetter = addSetGet(subgraph, 'GetNode', 'clip')
    const innerEncoder = createTestNode(subgraph, ['CLIP'], [], 'Encoder')
    loader.connect(0, setter, 0)
    getter.connect(0, encoder, 0)
    innerGetter.connect(0, innerEncoder, 0)

    convertSetGetNodesToNamedLinks(createHost(), graph)

    expect(getOutputLabels(graph, { node: loader, slot: 0 })).toEqual([
      'clip#1',
    ])
    for (const target of [encoder, instance])
      expect(linkInto(graph, target)).toEqual({
        origin: loader.id,
        presentation: { hidden: true, label: 'clip#1' },
      })
    expect(linkInto(subgraph, innerEncoder).presentation).toEqual({
      hidden: true,
      label: 'clip#1',
    })
  })

  it.for([
    {
      families: 'Easy-Use set and get nodes',
      set: 'easy setNode',
      get: 'easy getNode',
      feeds: 'loader',
      convertible: 2,
    },
    {
      families: 'a KJNodes Set node and an Easy-Use get node',
      set: 'SetNode',
      get: 'easy getNode',
      feeds: 'getter',
      convertible: 1,
    },
  ] as const)(
    'pairs same-named nodes only within one family: $families',
    ({ set, get, feeds, convertible }) => {
      const graph = new LGraph()
      const loader = createTestNode(graph, [], ['CLIP'], 'Loader')
      const setter = addSetGet(graph, set, 'clip')
      const getter = addSetGet(graph, get, 'clip')
      const encoder = createTestNode(graph, ['CLIP'], [], 'Encoder')
      loader.connect(0, setter, 0)
      getter.connect(0, encoder, 0)

      const sources = { loader, getter }

      expect(countConvertibleSetGetNodes(graph)).toBe(convertible)
      convertSetGetNodesToNamedLinks(createHost(), graph)

      expect(linkInto(graph, encoder).origin).toBe(sources[feeds].id)
    },
  )

  it('converts only the names of the scope nodes', () => {
    const graph = new LGraph()
    const loader = createTestNode(graph, [], ['CLIP', 'MODEL'], 'Loader')
    const clipSetter = addSetGet(graph, 'SetNode', 'clip')
    const clipGetter = addSetGet(graph, 'GetNode', 'clip')
    const modelSetter = addSetGet(graph, 'SetNode', 'model')
    const modelGetter = addSetGet(graph, 'GetNode', 'model')
    const encoder = createTestNode(graph, ['CLIP'], [], 'Encoder')
    const sampler = createTestNode(graph, ['MODEL'], [], 'Sampler')
    loader.connect(0, clipSetter, 0)
    loader.connect(1, modelSetter, 0)
    clipGetter.connect(0, encoder, 0)
    modelGetter.connect(0, sampler, 0)

    expect(countConvertibleSetGetNodes(graph, [clipGetter])).toBe(2)
    convertSetGetNodesToNamedLinks(createHost(), graph, [clipGetter])

    expect([
      linkInto(graph, encoder).origin,
      linkInto(graph, sampler).origin,
    ]).toEqual([loader.id, modelGetter.id])
  })

  it.for([
    {
      node: 'an orphan Get',
      name: 'missing',
      type: 'GetNode',
      reason: 'noSetter',
    },
    {
      node: 'a Set without an input',
      name: 'unfed',
      type: 'SetNode',
      reason: 'unfed',
    },
    {
      node: 'a Get of a Set without an input',
      name: 'idle',
      type: 'GetNode',
      reason: 'unfed',
    },
    {
      node: 'a Get of a Set fed only by an unfed Set',
      name: 'chained',
      type: 'GetNode',
      reason: 'unfed',
    },
    {
      node: 'a Get of a name set twice',
      name: 'twice',
      type: 'GetNode',
      reason: 'duplicate',
    },
    { node: 'an unnamed Get', name: '', type: 'GetNode', reason: 'unnamed' },
  ] as const)('explains why $node stays', ({ name, type, reason }) => {
    const graph = new LGraph()
    const loader = createTestNode(graph, [], ['CLIP'], 'Loader')
    loader.connect(0, addSetGet(graph, 'SetNode', 'twice'), 0)
    loader.connect(0, addSetGet(graph, 'SetNode', 'twice'), 0)
    addSetGet(graph, 'SetNode', 'idle')
    addSetGet(graph, 'SetNode', 'head').connect(
      0,
      addSetGet(graph, 'SetNode', 'chained'),
      0,
    )
    const node = addSetGet(graph, type, name)

    convertSetGetNodesToNamedLinks(createHost(), graph)

    expect(setGetSkipReason(node)).toBe(reason)
  })

  it('leaves Get nodes without a Set node, names set twice, and Set nodes without an input in place', () => {
    const graph = new LGraph()
    const loader = createTestNode(graph, [], ['CLIP'], 'Loader')
    const other = createTestNode(graph, [], ['CLIP'], 'Other')
    const orphan = addSetGet(graph, 'GetNode', 'missing')
    const twiceA = addSetGet(graph, 'SetNode', 'twice')
    const twiceB = addSetGet(graph, 'SetNode', 'twice')
    const unfed = addSetGet(graph, 'SetNode', 'unfed')
    loader.connect(0, twiceA, 0)
    other.connect(0, twiceB, 0)
    const events: string[] = []

    expect(countConvertibleSetGetNodes(graph)).toBe(0)
    expect(convertSetGetNodesToNamedLinks(createHost(events), graph)).toBe(
      false,
    )

    expect(
      [orphan, twiceA, twiceB, unfed].every(
        ({ id }) => graph.getNodeById(id) !== null,
      ),
    ).toBe(true)
    expect(getOutputLabels(graph, { node: loader, slot: 0 })).toEqual([])
    expect(events).toEqual([])
  })

  it.for([
    { order: 'upstream Set first', upstreamFirst: true },
    { order: 'downstream Set first', upstreamFirst: false },
  ])(
    'connects a chained Set/Get consumer to the real source ($order)',
    ({ upstreamFirst }) => {
      const graph = new LGraph()
      const loader = createTestNode(graph, [], ['CLIP'], 'Loader')
      const [setA, setB] = upstreamFirst
        ? [addSetGet(graph, 'SetNode', 'a'), addSetGet(graph, 'SetNode', 'b')]
        : [
            addSetGet(graph, 'SetNode', 'b'),
            addSetGet(graph, 'SetNode', 'a'),
          ].reverse()
      const getB = addSetGet(graph, 'GetNode', 'b')
      const encoder = createTestNode(graph, ['CLIP'], [], 'Encoder')
      loader.connect(0, setA, 0)
      setA.connect(0, setB, 0)
      getB.connect(0, encoder, 0)

      expect(convertSetGetNodesToNamedLinks(createHost(), graph)).toBe(true)

      expect([setA, setB, getB].map(({ id }) => graph.getNodeById(id))).toEqual(
        [null, null, null],
      )
      expect(linkInto(graph, encoder)).toEqual({
        origin: loader.id,
        presentation: { hidden: true, label: 'b' },
      })
    },
  )

  it('preserves the consumer of a chain fed by a muted Get', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['CLIP'], 'Source')
    const setA = addSetGet(graph, 'SetNode', 'a')
    const getA = addSetGet(graph, 'GetNode', 'a')
    const setB = addSetGet(graph, 'SetNode', 'b')
    const getB = addSetGet(graph, 'GetNode', 'b')
    const encoder = createTestNode(graph, ['CLIP'], [], 'Encoder')
    getA.mode = LGraphEventMode.NEVER
    source.connect(0, setA, 0)
    getA.connect(0, setB, 0)
    getB.connect(0, encoder, 0)

    expect(convertSetGetNodesToNamedLinks(createHost(), graph)).toBe(false)
    expect(linkInto(graph, encoder).origin).toBe(getB.id)
  })

  it('keeps a saved wildcard Get feeding a legacy Reroute with an incompatible consumer', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['INT'], 'Source')
    const setter = addSetGet(graph, 'SetNode', 'value')
    const getter = addSetGet(graph, 'GetNode', 'value')
    const reroute = createTestNode(graph, ['*'], ['*'], 'Reroute')
    const consumer = createTestNode(graph, ['FLOAT'], [], 'Consumer')
    reroute.type = 'Reroute'
    source.connect(0, setter, 0)
    getter.connect(0, reroute, 0)
    reroute.connect(0, consumer, 0)

    expect(convertSetGetNodesToNamedLinks(createHost(), graph)).toBe(false)
    expect(linkInto(graph, reroute).origin).toBe(getter.id)
    expect(linkInto(graph, consumer).origin).toBe(reroute.id)
  })

  it('keeps a whitespace-only name rather than making a hidden link without a label', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['CLIP'], 'Source')
    const setter = addSetGet(graph, 'SetNode', ' ')
    const getter = addSetGet(graph, 'GetNode', ' ')
    const encoder = createTestNode(graph, ['CLIP'], [], 'Encoder')
    source.connect(0, setter, 0)
    getter.connect(0, encoder, 0)

    expect(convertSetGetNodesToNamedLinks(createHost(), graph)).toBe(false)
    expect(linkInto(graph, encoder).origin).toBe(getter.id)
  })

  it.for([
    {
      refusal: 'a source type the consumer refuses',
      outputType: 'MODEL',
      refuse: () => {},
    },
    {
      refusal: 'a consumer callback that refuses the link',
      outputType: 'CLIP',
      refuse: (encoder: LGraphNode) => {
        encoder.onConnectInput = () => false
      },
    },
  ])(
    'leaves the pair and its consumer link unchanged for $refusal',
    ({ outputType, refuse }) => {
      const graph = new LGraph()
      const loader = createTestNode(graph, [], [outputType], 'Loader')
      const setter = addSetGet(graph, 'SetNode', 'clip')
      const getter = addSetGet(graph, 'GetNode', 'clip')
      const encoder = createTestNode(graph, ['CLIP'], [], 'Encoder')
      loader.connect(0, setter, 0)
      getter.connect(0, encoder, 0)
      refuse(encoder)

      convertSetGetNodesToNamedLinks(createHost(), graph)

      expect(
        [setter, getter].every(({ id }) => graph.getNodeById(id) !== null),
      ).toBe(true)
      expect(linkInto(graph, encoder).origin).toBe(getter.id)
      expect(setGetSkipReason(getter)).toBe('refused')
    },
  )

  it.for(['clip', '__proto__'])(
    'promotes a parent Set named %s into a subgraph input that holds the name for its getters',
    (name) => {
      const subgraph = createTestSubgraph()
      const graph = subgraph.rootGraph
      graph.subgraphs.set(subgraph.id, subgraph)
      const instance = graph.add(createTestSubgraphNode(subgraph))
      assert.exists(instance)
      const loader = createTestNode(graph, [], ['CLIP'], 'Loader')
      const setter = addSetGet(graph, 'SetNode', name)
      const innerGetter = addSetGet(subgraph, 'GetNode', name)
      const innerEncoder = createTestNode(subgraph, ['CLIP'], [], 'Encoder')
      loader.connect(0, setter, 0)
      innerGetter.connect(0, innerEncoder, 0)
      const events: string[] = []

      expect(convertSetGetNodesToNamedLinks(createHost(events), graph)).toBe(
        true,
      )

      expect([
        graph.getNodeById(setter.id),
        subgraph.getNodeById(innerGetter.id),
      ]).toEqual([null, null])
      expect(subgraph.inputs.map(({ name, type }) => ({ name, type }))).toEqual(
        [{ name, type: 'CLIP' }],
      )
      expect(
        getOutputLabels(subgraph, { node: subgraph.inputNode, slot: 0 }),
      ).toEqual([name])
      expect(linkInto(subgraph, innerEncoder)).toEqual({
        origin: subgraph.inputNode.id,
        presentation: { hidden: true, label: name },
      })
      expect(linkInto(graph, instance)).toEqual({
        origin: loader.id,
        presentation: { hidden: true, label: name },
      })
      expect(getOutputLabels(graph, { node: loader, slot: 0 })).toEqual([name])
      expect(events).toEqual(['before', 'after'])
    },
  )

  function promoteClipIntoSubgraph() {
    const subgraph = createTestSubgraph()
    const graph = subgraph.rootGraph
    graph.subgraphs.set(subgraph.id, subgraph)
    graph.add(createTestSubgraphNode(subgraph))
    const loader = createTestNode(graph, [], ['CLIP'], 'Loader')
    const setter = addSetGet(graph, 'SetNode', 'clip')
    const innerGetter = addSetGet(subgraph, 'GetNode', 'clip')
    const encoder = createTestNode(subgraph, ['CLIP'], [], 'Encoder')
    const sampler = createTestNode(subgraph, ['CLIP'], [], 'Sampler')
    loader.connect(0, setter, 0)
    innerGetter.connect(0, encoder, 0)
    innerGetter.connect(0, sampler, 0)
    convertSetGetNodesToNamedLinks(createHost(), graph)
    return { graph, subgraph, encoder, sampler }
  }

  it('splits one renamed getter off a promoted subgraph input, which then holds both names, like a node output', () => {
    const { subgraph, encoder, sampler } = promoteClipIntoSubgraph()
    const link = inputLink(subgraph, encoder.id, 0)
    assert.exists(link)

    renameNamedLinks(createHost(), subgraph, [link.id], ' text encoder ')

    expect([
      getOutputLabels(subgraph, { node: subgraph.inputNode, slot: 0 }),
      linkInto(subgraph, encoder).presentation,
      linkInto(subgraph, sampler).presentation,
    ]).toEqual([
      ['clip', 'text encoder'],
      { hidden: true, label: 'text encoder' },
      { hidden: true, label: 'clip' },
    ])
  })

  it('saves the names a subgraph input holds with its subgraph', () => {
    const { graph, subgraph, encoder } = promoteClipIntoSubgraph()
    const link = inputLink(subgraph, encoder.id, 0)
    assert.exists(link)
    renameNamedLinks(createHost(), subgraph, [link.id], 'text encoder')
    const saved = structuredClone(graph.asSerialisable())
    useOutputNameStore().clearGraph(graph.id)

    const restored = createTestRootGraph()
    onTestFinished(enableSubgraphNodeCreation(restored))
    restored.configure(saved)
    const restoredSubgraph = restored.subgraphs.get(subgraph.id)
    assert.exists(restoredSubgraph)

    expect(
      getOutputLabels(restored, {
        node: restoredSubgraph.inputNode,
        slot: 0,
      }),
    ).toEqual(['clip', 'text encoder'])
  })

  it('keeps all original fanout links when one consumer refuses, while converting an independent pair', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['CLIP'], 'Source')
    const setter = addSetGet(graph, 'SetNode', 'clip')
    const getter = addSetGet(graph, 'GetNode', 'clip')
    const first = createTestNode(graph, ['CLIP'], [], 'First encoder')
    const second = createTestNode(graph, ['CLIP'], [], 'Second encoder')
    source.connect(0, setter, 0)
    const firstLink = getter.connect(0, first, 0)
    const secondLink = getter.connect(0, second, 0)
    second.onConnectInput = () => false
    const otherSetter = addSetGet(graph, 'SetNode', 'other')
    const otherGetter = addSetGet(graph, 'GetNode', 'other')
    const other = createTestNode(graph, ['CLIP'], [], 'Other encoder')
    source.connect(0, otherSetter, 0)
    otherGetter.connect(0, other, 0)

    expect(convertSetGetNodesToNamedLinks(createHost(), graph)).toBe(true)

    expect(inputLink(graph, first.id, 0)).toBe(firstLink)
    expect(inputLink(graph, second.id, 0)).toBe(secondLink)
    expect(linkInto(graph, other)).toEqual({
      origin: source.id,
      presentation: { hidden: true, label: 'other' },
    })
    expect(getOutputLabels(graph, { node: source, slot: 0 })).toEqual(['other'])
  })

  it('converts a root Easy-Use pair despite an orphan with the same name in a subgraph', () => {
    const subgraph = createTestSubgraph()
    const graph = subgraph.rootGraph
    graph.subgraphs.set(subgraph.id, subgraph)
    graph.add(createTestSubgraphNode(subgraph))
    const source = createTestNode(graph, [], ['CLIP'], 'Source')
    const setter = addSetGet(graph, 'easy setNode', 'clip')
    const getter = addSetGet(graph, 'easy getNode', 'clip')
    const outer = createTestNode(graph, ['CLIP'], [], 'Outer encoder')
    const orphan = addSetGet(subgraph, 'easy getNode', 'clip')
    const inner = createTestNode(subgraph, ['CLIP'], [], 'Inner encoder')
    source.connect(0, setter, 0)
    getter.connect(0, outer, 0)
    orphan.connect(0, inner, 0)

    expect(convertSetGetNodesToNamedLinks(createHost(), graph)).toBe(true)
    expect(linkInto(graph, outer).origin).toBe(source.id)
    expect(linkInto(subgraph, inner).origin).toBe(orphan.id)
  })

  it('keeps a Set node two subgraph levels above its Get node, while other pairs convert', () => {
    const inner = createTestSubgraph()
    const graph = inner.rootGraph
    const outer = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(inner.id, inner)
    graph.subgraphs.set(outer.id, outer)
    outer.add(createTestSubgraphNode(inner, { parentGraph: outer }))
    graph.add(createTestSubgraphNode(outer))
    const loader = createTestNode(graph, [], ['CLIP', 'MODEL'], 'Loader')
    const clipSetter = addSetGet(graph, 'SetNode', 'clip')
    const modelSetter = addSetGet(graph, 'SetNode', 'model')
    const modelGetter = addSetGet(graph, 'GetNode', 'model')
    const sampler = createTestNode(graph, ['MODEL'], [], 'Sampler')
    const innerGetter = addSetGet(inner, 'GetNode', 'clip')
    const innerEncoder = createTestNode(inner, ['CLIP'], [], 'Encoder')
    loader.connect(0, clipSetter, 0)
    loader.connect(1, modelSetter, 0)
    modelGetter.connect(0, sampler, 0)
    innerGetter.connect(0, innerEncoder, 0)

    expect(convertSetGetNodesToNamedLinks(createHost(), graph)).toBe(true)

    expect([
      graph.getNodeById(clipSetter.id) === clipSetter,
      inner.getNodeById(innerGetter.id) === innerGetter,
    ]).toEqual([true, true])
    expect(inner.inputs).toEqual([])
    expect(linkInto(inner, innerEncoder).origin).toBe(innerGetter.id)
    expect(linkInto(graph, sampler)).toEqual({
      origin: loader.id,
      presentation: { hidden: true, label: 'model' },
    })
  })

  it('explains a subgraph Get as missing its Set when one instance graph has no Set node', () => {
    const inner = createTestSubgraph()
    const graph = inner.rootGraph
    const outer = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(inner.id, inner)
    graph.subgraphs.set(outer.id, outer)
    graph.add(createTestSubgraphNode(inner))
    outer.add(createTestSubgraphNode(inner, { parentGraph: outer }))
    graph.add(createTestSubgraphNode(outer))
    const loader = createTestNode(graph, [], ['CLIP'], 'Loader')
    loader.connect(0, addSetGet(graph, 'SetNode', 'clip'), 0)
    const innerGetter = addSetGet(inner, 'GetNode', 'clip')
    innerGetter.connect(0, createTestNode(inner, ['CLIP'], [], 'Encoder'), 0)

    convertSetGetNodesToNamedLinks(createHost(), graph)

    expect(inner.getNodeById(innerGetter.id)).toBe(innerGetter)
    expect(setGetSkipReason(innerGetter)).toBe('noSetter')
  })

  it('explains a nested Get and both ancestor Set nodes as duplicates when two ancestor graphs set its name', () => {
    const inner = createTestSubgraph()
    const graph = inner.rootGraph
    const outer = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(inner.id, inner)
    graph.subgraphs.set(outer.id, outer)
    outer.add(createTestSubgraphNode(inner, { parentGraph: outer }))
    graph.add(createTestSubgraphNode(outer))
    const rootSetter = addSetGet(graph, 'SetNode', 'clip')
    const outerSetter = addSetGet(outer, 'SetNode', 'clip')
    createTestNode(graph, [], ['CLIP'], 'Loader').connect(0, rootSetter, 0)
    createTestNode(outer, [], ['CLIP'], 'Loader').connect(0, outerSetter, 0)
    const innerGetter = addSetGet(inner, 'GetNode', 'clip')
    innerGetter.connect(0, createTestNode(inner, ['CLIP'], [], 'Encoder'), 0)

    convertSetGetNodesToNamedLinks(createHost(), graph)

    expect(
      [rootSetter, outerSetter, innerGetter].map(setGetSkipReason),
    ).toEqual(['duplicate', 'duplicate', 'duplicate'])
  })

  it('pairs names exactly, leaving a Get whose name differs by whitespace connected', () => {
    const graph = new LGraph()
    const loader = createTestNode(graph, [], ['CLIP'], 'Loader')
    const setter = addSetGet(graph, 'SetNode', 'clip')
    const getter = addSetGet(graph, 'GetNode', ' clip ')
    const encoder = createTestNode(graph, ['CLIP'], [], 'Encoder')
    loader.connect(0, setter, 0)
    getter.connect(0, encoder, 0)

    convertSetGetNodesToNamedLinks(createHost(), graph)

    expect(graph.getNodeById(getter.id)).not.toBeNull()
    expect(linkInto(graph, encoder).origin).toBe(getter.id)
  })
  it('feeds and names each instance input after promotions reorder the subgraph inputs', () => {
    const subgraph = createTestSubgraph()
    const graph = subgraph.rootGraph
    graph.subgraphs.set(subgraph.id, subgraph)
    const instance = graph.add(createTestSubgraphNode(subgraph))
    assert.exists(instance)
    const source = createTestNode(graph, [], ['INT', 'CLIP', 'INT'], 'Source')
    const sampler = createTestNode(subgraph, ['INT', 'INT'], [], 'Sampler')
    for (const [slot, input] of sampler.inputs.entries()) {
      sampler.addWidget('number', `input_${slot}`, 0, () => {})
      input.widget = { name: `input_${slot}` }
    }
    const encoder = createTestNode(subgraph, ['CLIP'], [], 'Encoder')
    for (const [slot, name, target, targetSlot] of [
      [0, 'seed', sampler, 0],
      [1, 'clip', encoder, 0],
      [2, 'steps', sampler, 1],
    ] as const) {
      source.connect(slot, addSetGet(graph, 'SetNode', name), 0)
      addSetGet(subgraph, 'GetNode', name).connect(0, target, targetSlot)
    }

    expect(convertSetGetNodesToNamedLinks(createHost(), graph)).toBe(true)

    expect(
      instance.inputs.map((input, slot) => ({
        name: input.name,
        originSlot: inputLink(graph, instance.id, slot)?.origin_slot,
        holds: getOutputLabels(subgraph, { node: subgraph.inputNode, slot }),
      })),
    ).toEqual([
      { name: 'clip', originSlot: 1, holds: ['clip'] },
      { name: 'seed', originSlot: 0, holds: ['seed'] },
      { name: 'steps', originSlot: 2, holds: ['steps'] },
    ])
  })

  it('leaves a promotable subgraph Get untouched when a deeper Get of the same name keeps the parent Set node', () => {
    const inner = createTestSubgraph()
    const graph = inner.rootGraph
    const outer = createTestSubgraph({ rootGraph: graph })
    const sibling = createTestSubgraph({ rootGraph: graph })
    for (const subgraph of [inner, outer, sibling])
      graph.subgraphs.set(subgraph.id, subgraph)
    outer.add(createTestSubgraphNode(inner, { parentGraph: outer }))
    graph.add(createTestSubgraphNode(outer))
    graph.add(createTestSubgraphNode(sibling))
    const loader = createTestNode(graph, [], ['CLIP', 'MODEL'], 'Loader')
    const setter = addSetGet(graph, 'SetNode', 'clip')
    const modelSetter = addSetGet(graph, 'SetNode', 'model')
    const modelGetter = addSetGet(graph, 'GetNode', 'model')
    modelGetter.connect(0, createTestNode(graph, ['MODEL'], [], 'Sampler'), 0)
    loader.connect(1, modelSetter, 0)
    const deepGetter = addSetGet(inner, 'GetNode', 'clip')
    const siblingGetter = addSetGet(sibling, 'GetNode', 'clip')
    const siblingEncoder = createTestNode(sibling, ['CLIP'], [], 'Encoder')
    loader.connect(0, setter, 0)
    deepGetter.connect(0, createTestNode(inner, ['CLIP'], [], 'Deep'), 0)
    siblingGetter.connect(0, siblingEncoder, 0)

    expect(convertSetGetNodesToNamedLinks(createHost(), graph)).toBe(true)

    expect(sibling.inputs).toEqual([])
    expect(sibling.getNodeById(siblingGetter.id)).toBe(siblingGetter)
    expect(linkInto(sibling, siblingEncoder).origin).toBe(siblingGetter.id)
    expect(graph.getNodeById(setter.id)).toBe(setter)
  })

  it('keeps the subgraph Get, its consumer link, and the parent Set node when the instance refuses the promoted input', () => {
    const subgraph = createTestSubgraph()
    const graph = subgraph.rootGraph
    graph.subgraphs.set(subgraph.id, subgraph)
    const instance = graph.add(createTestSubgraphNode(subgraph))
    assert.exists(instance)
    instance.onConnectInput = () => false
    const loader = createTestNode(graph, [], ['CLIP'], 'Loader')
    const setter = addSetGet(graph, 'SetNode', 'clip')
    const innerGetter = addSetGet(subgraph, 'GetNode', 'clip')
    const innerEncoder = createTestNode(subgraph, ['CLIP'], [], 'Encoder')
    loader.connect(0, setter, 0)
    const original = innerGetter.connect(0, innerEncoder, 0)
    innerEncoder.onConnectInput = (_slot, _type, _output, origin) =>
      origin !== innerGetter

    expect(convertSetGetNodesToNamedLinks(createHost(), graph)).toBe(false)

    expect(subgraph.inputs).toEqual([])
    expect(instance.inputs).toEqual([])
    expect(subgraph.getNodeById(innerGetter.id)).toBe(innerGetter)
    expect(inputLink(subgraph, innerEncoder.id, 0)).toBe(original)
    expect(graph.getNodeById(setter.id)).toBe(setter)
    expect(getOutputLabels(graph, { node: loader, slot: 0 })).toEqual([])
    expect(setGetSkipReason(innerGetter)).toBe('refused')
  })
})
