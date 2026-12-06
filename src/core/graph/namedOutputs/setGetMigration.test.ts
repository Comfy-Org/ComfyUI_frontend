import { assert, describe, expect, it, vi } from 'vitest'

import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'

import { LGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'

import { getOutputLabels } from './namedOutputs'
import { convertSetGetNodesToNamedLinks } from './setGetMigration'

function createHost(events: string[] = []) {
  return {
    emitBeforeChange: vi.fn(() => events.push('before')),
    emitAfterChange: vi.fn(() => events.push('after')),
    setDirty: vi.fn()
  }
}

function addSetGet(graph: LGraph, type: 'SetNode' | 'GetNode', name: string) {
  const node = createTestNode(
    graph,
    type === 'SetNode' ? ['*'] : [],
    ['*'],
    `${type} ${name}`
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
      link.id
    )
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
      createTestNode(graph, ['CLIP'], [], `Encode ${i}`)
    )
    loader.connect(1, setter, 0)
    getterA.connect(0, first, 0)
    getterB.connect(0, second, 0)
    setter.connect(0, direct, 0)
    const events: string[] = []

    expect(convertSetGetNodesToNamedLinks(createHost(events), graph)).toBe(true)

    expect(
      [setter, getterA, getterB].map(({ id }) => graph.getNodeById(id))
    ).toEqual([null, null, null])
    expect(getOutputLabels(graph, { node: loader, slot: 1 })).toEqual([
      'clip_one'
    ])
    for (const encoder of [first, second])
      expect(linkInto(graph, encoder)).toEqual({
        origin: loader.id,
        presentation: { hidden: true, label: 'clip_one' }
      })
    expect(linkInto(graph, direct)).toEqual({
      origin: loader.id,
      presentation: undefined
    })
    expect(inputLink(graph, first.id, 0)?.origin_slot).toBe(1)
    expect(events).toEqual(['before', 'after'])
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

    expect(convertSetGetNodesToNamedLinks(createHost(events), graph)).toBe(
      false
    )

    expect(
      [orphan, twiceA, twiceB, unfed].every(
        ({ id }) => graph.getNodeById(id) !== null
      )
    ).toBe(true)
    expect(getOutputLabels(graph, { node: loader, slot: 0 })).toEqual([])
    expect(events).toEqual([])
  })

  it.for([
    { order: 'upstream Set first', upstreamFirst: true },
    { order: 'downstream Set first', upstreamFirst: false }
  ])(
    'connects a chained Set/Get consumer to the real source ($order)',
    ({ upstreamFirst }) => {
      const graph = new LGraph()
      const loader = createTestNode(graph, [], ['CLIP'], 'Loader')
      const [setA, setB] = upstreamFirst
        ? [addSetGet(graph, 'SetNode', 'a'), addSetGet(graph, 'SetNode', 'b')]
        : [
            addSetGet(graph, 'SetNode', 'b'),
            addSetGet(graph, 'SetNode', 'a')
          ].reverse()
      const getB = addSetGet(graph, 'GetNode', 'b')
      const encoder = createTestNode(graph, ['CLIP'], [], 'Encoder')
      loader.connect(0, setA, 0)
      setA.connect(0, setB, 0)
      getB.connect(0, encoder, 0)

      expect(convertSetGetNodesToNamedLinks(createHost(), graph)).toBe(true)

      expect([setA, setB, getB].map(({ id }) => graph.getNodeById(id))).toEqual(
        [null, null, null]
      )
      expect(linkInto(graph, encoder)).toEqual({
        origin: loader.id,
        presentation: { hidden: true, label: 'b' }
      })
    }
  )

  it.for([
    {
      refusal: 'a source type the consumer refuses',
      outputType: 'MODEL',
      refuse: () => {}
    },
    {
      refusal: 'a consumer callback that refuses the link',
      outputType: 'CLIP',
      refuse: (encoder: LGraphNode) => {
        encoder.onConnectInput = () => false
      }
    }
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
        [setter, getter].every(({ id }) => graph.getNodeById(id) !== null)
      ).toBe(true)
      expect(linkInto(graph, encoder).origin).toBe(getter.id)
    }
  )

  it('reads a parent Set node inside a subgraph through a new subgraph input fed by a hidden named link', () => {
    const subgraph = createTestSubgraph()
    const graph = subgraph.rootGraph
    graph.subgraphs.set(subgraph.id, subgraph)
    const instance = graph.add(createTestSubgraphNode(subgraph))
    assert.exists(instance)
    const loader = createTestNode(graph, [], ['CLIP'], 'Loader')
    const setter = addSetGet(graph, 'SetNode', 'clip')
    const innerGetter = addSetGet(subgraph, 'GetNode', 'clip')
    const innerEncoder = createTestNode(subgraph, ['CLIP'], [], 'Encoder')
    loader.connect(0, setter, 0)
    innerGetter.connect(0, innerEncoder, 0)
    const events: string[] = []

    expect(convertSetGetNodesToNamedLinks(createHost(events), graph)).toBe(true)

    expect([
      graph.getNodeById(setter.id),
      subgraph.getNodeById(innerGetter.id)
    ]).toEqual([null, null])
    expect(subgraph.inputs.map(({ name, type }) => ({ name, type }))).toEqual([
      { name: 'clip', type: 'CLIP' }
    ])
    expect(linkInto(subgraph, innerEncoder).origin).toBe(subgraph.inputNode.id)
    expect(linkInto(graph, instance)).toEqual({
      origin: loader.id,
      presentation: { hidden: true, label: 'clip' }
    })
    expect(getOutputLabels(graph, { node: loader, slot: 0 })).toEqual(['clip'])
    expect(events).toEqual(['before', 'after'])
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
      inner.getNodeById(innerGetter.id) === innerGetter
    ]).toEqual([true, true])
    expect(inner.inputs).toEqual([])
    expect(linkInto(inner, innerEncoder).origin).toBe(innerGetter.id)
    expect(linkInto(graph, sampler)).toEqual({
      origin: loader.id,
      presentation: { hidden: true, label: 'model' }
    })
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
})
