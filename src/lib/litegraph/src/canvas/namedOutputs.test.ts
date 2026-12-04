import { assert, describe, expect, it, vi } from 'vitest'

import { LGraph } from '@/lib/litegraph/src/litegraph'
import type { LLink } from '@/lib/litegraph/src/litegraph'
import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { inputLink, outputLinkIds } from '@/lib/litegraph/src/node/slotLinks'
import {
  createTestSubgraphData,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { useOutputNameStore } from '@/stores/outputNameStore'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'

import {
  connectWithHiddenLink,
  getInputTargetPicker,
  getNamedOutputPicker,
  setOutputName
} from './namedOutputs'
import type { SlotPickerEntry } from './namedOutputs'

function createHost(events: string[] = []) {
  return {
    emitBeforeChange: vi.fn(() => events.push('before')),
    emitAfterChange: vi.fn(() => events.push('after')),
    setDirty: vi.fn()
  }
}

function labels(entries: SlotPickerEntry[]): unknown[] {
  return entries.map(({ label, children }) =>
    children ? { [label]: labels(children) } : label
  )
}

describe('named outputs', () => {
  it('connects an input to a named output with one hidden link carrying the name, in one undo step', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'], 'Loader')
    const target = createTestNode(graph, ['MODEL'], [], 'Sampler')
    const events: string[] = []
    const scope = graphScopeOf(graph)
    setOutputName(
      createHost(),
      graph,
      { nodeId: source.id, slot: 0 },
      ' model '
    )

    const connected = connectWithHiddenLink(
      createHost(events),
      graph,
      { nodeId: source.id, slot: 0 },
      { nodeId: target.id, slot: 0 }
    )

    const link = inputLink(graph, target.id, 0)
    assert.exists(link)
    expect(connected).toBe(true)
    expect(link.origin_id).toBe(source.id)
    expect(link.type).toBe('MODEL')
    expect(useLinkPresentationStore().getPresentation(scope, link.id)).toEqual({
      hidden: true,
      label: 'model'
    })
    expect(events).toEqual(['before', 'after'])
  })

  it('renames the hidden links of an output when the output is renamed', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'])
    const a = createTestNode(graph, ['MODEL'])
    const b = createTestNode(graph, ['MODEL'])
    const host = createHost()
    const output = { nodeId: source.id, slot: 0 }
    connectWithHiddenLink(host, graph, output, { nodeId: a.id, slot: 0 })
    connectWithHiddenLink(host, graph, output, { nodeId: b.id, slot: 0 })

    setOutputName(host, graph, output, 'backbone')

    const scope = graphScopeOf(graph)
    expect(
      outputLinkIds(graph, source.id, 0).map(
        (id) => useLinkPresentationStore().getPresentation(scope, id)?.label
      )
    ).toEqual(['backbone', 'backbone'])
  })

  it('groups same-name outputs by node and offers only type-compatible outputs', () => {
    const graph = new LGraph()
    const first = createTestNode(graph, [], ['MODEL'], 'Loader A')
    const second = createTestNode(graph, [], ['MODEL'], 'Loader B')
    const any = createTestNode(graph, [], ['*'], 'Anything')
    const clip = createTestNode(graph, [], ['CLIP'], 'Clip')
    const target = createTestNode(graph, ['MODEL,LATENT'], [], 'Sampler')
    const host = createHost()
    for (const node of [first, second])
      setOutputName(host, graph, { nodeId: node.id, slot: 0 }, 'model')
    setOutputName(host, graph, { nodeId: any.id, slot: 0 }, 'wild')
    setOutputName(host, graph, { nodeId: clip.id, slot: 0 }, 'text')

    const picker = getNamedOutputPicker(
      graph,
      { nodeId: target.id, slot: 0 },
      () => {}
    )

    expect(labels(picker)).toEqual([
      { model: [`Loader A #${first.id}`, `Loader B #${second.id}`] },
      `wild (Anything #${any.id})`
    ])
  })

  it('offers only unconnected, type-compatible inputs as targets of an output', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'], 'Loader')
    const target = createTestNode(graph, ['MODEL', 'CLIP', 'MODEL'], [], 'T')
    connectWithHiddenLink(
      createHost(),
      graph,
      { nodeId: source.id, slot: 0 },
      { nodeId: target.id, slot: 2 }
    )

    const picker = getInputTargetPicker(
      graph,
      { nodeId: source.id, slot: 0 },
      () => {}
    )

    expect(labels(picker)).toEqual([{ [`T #${target.id}`]: ['input_0'] }])
  })

  it.for([0.4, 1])(
    'keeps an output name with no links through schema %s',
    (version) => {
      const graph = new LGraph()
      const source = createTestNode(graph, [], ['MODEL'])
      setOutputName(
        createHost(),
        graph,
        { nodeId: source.id, slot: 0 },
        'backbone'
      )

      const restored = new LGraph()
      restored.configure(
        structuredClone(
          version === 0.4 ? graph.serialize() : graph.asSerialisable()
        )
      )

      expect(
        useOutputNameStore().getName(graphScopeOf(restored), source.id, 0)
      ).toBe('backbone')
    }
  )

  describe('inside nested subgraphs', () => {
    function createNestedGraphs(innerInstances = 1) {
      const root = new LGraph()
      const outer = root.createSubgraph(
        createTestSubgraphData({ name: 'Outer' })
      )
      const inner = root.createSubgraph(
        createTestSubgraphData({ name: 'Inner' })
      )
      const outerHost = createTestSubgraphNode(outer, { parentGraph: root })
      root.add(outerHost)
      const innerHosts = Array.from({ length: innerInstances }, () => {
        const innerHost = createTestSubgraphNode(inner, { parentGraph: outer })
        outer.add(innerHost)
        return innerHost
      })
      const loader = createTestNode(root, [], ['MODEL'], 'Loader')
      const sampler = createTestNode(inner, ['MODEL'], [], 'Sampler')
      setOutputName(createHost(), root, { nodeId: loader.id, slot: 0 }, 'model')
      return { root, outer, inner, outerHost, innerHosts, loader, sampler }
    }

    it('connects to a root output through one hidden named input per level, in one undo step', () => {
      const { root, outer, inner, outerHost, innerHosts, loader, sampler } =
        createNestedGraphs()
      const events: string[] = []
      const picker = getNamedOutputPicker(
        inner,
        { nodeId: sampler.id, slot: 0 },
        (output, outputGraph) =>
          connectWithHiddenLink(
            createHost(events),
            inner,
            output,
            { nodeId: sampler.id, slot: 0 },
            outputGraph
          )
      )

      expect(picker).toHaveLength(1)
      picker[0].action?.()

      const presentation = (graph: LGraph, link: LLink | undefined) =>
        link &&
        useLinkPresentationStore().getPresentation(graphScopeOf(graph), link.id)
      const innerLink = inputLink(inner, sampler.id, 0)
      const outerLink = inputLink(outer, innerHosts[0].id, 0)
      const rootLink = inputLink(root, outerHost.id, 0)
      expect(
        [inner.inputs, outer.inputs].map((inputs) =>
          inputs.map(({ name, type }) => ({ name, type }))
        )
      ).toEqual([
        [{ name: 'model', type: 'MODEL' }],
        [{ name: 'model', type: 'MODEL' }]
      ])
      expect(rootLink?.origin_id).toBe(loader.id)
      expect([
        presentation(inner, innerLink),
        presentation(outer, outerLink),
        presentation(root, rootLink)
      ]).toEqual(Array(3).fill({ hidden: true, label: 'model' }))
      expect(events).toEqual(['before', 'after'])
    })

    it('renames the hidden links at every level when the root output is renamed', () => {
      const { root, outer, inner, outerHost, innerHosts, loader, sampler } =
        createNestedGraphs()
      connectWithHiddenLink(
        createHost(),
        inner,
        { nodeId: loader.id, slot: 0 },
        { nodeId: sampler.id, slot: 0 },
        root
      )

      setOutputName(
        createHost(),
        root,
        { nodeId: loader.id, slot: 0 },
        'backbone'
      )

      const label = (graph: LGraph, link: LLink | undefined) =>
        link &&
        useLinkPresentationStore().getPresentation(graphScopeOf(graph), link.id)
          ?.label
      expect([
        label(inner, inputLink(inner, sampler.id, 0)),
        label(outer, inputLink(outer, innerHosts[0].id, 0)),
        label(root, inputLink(root, outerHost.id, 0))
      ]).toEqual(['backbone', 'backbone', 'backbone'])
    })

    it('keeps the input connected and adds no subgraph inputs when an enclosing level refuses', () => {
      const { root, outer, inner, loader, sampler } = createNestedGraphs()
      const local = createTestNode(inner, [], ['MODEL'], 'Local')
      local.connect(0, sampler, 0)
      loader.onConnectOutput = () => false

      const connected = connectWithHiddenLink(
        createHost(),
        inner,
        { nodeId: loader.id, slot: 0 },
        { nodeId: sampler.id, slot: 0 },
        root
      )

      expect(connected).toBe(false)
      expect(inputLink(inner, sampler.id, 0)?.origin_id).toBe(local.id)
      expect([inner.inputs, outer.inputs]).toEqual([[], []])
    })

    it('offers no enclosing-graph outputs when a subgraph has several instances', () => {
      const { inner, sampler } = createNestedGraphs(2)

      const picker = getNamedOutputPicker(
        inner,
        { nodeId: sampler.id, slot: 0 },
        () => {}
      )

      expect(picker).toEqual([])
    })
  })
})
