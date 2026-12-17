import { assert, describe, expect, it, vi } from 'vitest'

import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'

import { LGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'

import { getOutputLabels } from './namedOutputs'
import {
  convertUseEverywhereToNamedLinks,
  countConvertibleUseEverywhereNodes,
  useEverywhereSkipReason
} from './useEverywhereMigration'

function createHost(events: string[] = []) {
  return {
    emitBeforeChange: vi.fn(() => events.push('before')),
    emitAfterChange: vi.fn(() => events.push('after')),
    setDirty: vi.fn()
  }
}

function addRelay(graph: LGraph, types: string[]) {
  const relay = createTestNode(
    graph,
    [...types, '*'],
    [],
    'Anything Everywhere'
  )
  relay.type = 'Anything Everywhere'
  return relay
}

function record(
  graph: LGraph,
  controller: LGraphNode,
  upstream: [LGraphNode | number, number],
  downstream: [LGraphNode | number, number]
) {
  const id = (node: LGraphNode | number) =>
    typeof node === 'number' ? node : Number(node.id)
  const links = Array.isArray(graph.extra.ue_links) ? graph.extra.ue_links : []
  graph.extra.ue_links = [
    ...links,
    {
      downstream: id(downstream[0]),
      downstream_slot: downstream[1],
      upstream: String(id(upstream[0])),
      upstream_slot: upstream[1],
      controller: id(controller),
      type: 'ANY'
    }
  ]
}

function linkInto(graph: LGraph, node: LGraphNode, slot = 0) {
  const link = inputLink(graph, node.id, slot)
  assert.exists(link)
  return {
    origin: link.origin_id,
    slot: link.origin_slot,
    presentation: useLinkPresentationStore().getPresentation(
      graphScopeOf(graph),
      link.id
    )
  }
}

function checkpointGraph() {
  const graph = new LGraph()
  const loader = createTestNode(graph, [], ['MODEL', 'CLIP'], 'Loader')
  const relay = addRelay(graph, ['MODEL', 'CLIP'])
  loader.connect(0, relay, 0)
  loader.connect(1, relay, 1)
  relay.inputs[0].label = 'MODEL'
  relay.inputs[1].label = 'base clip'
  const sampler = createTestNode(graph, ['MODEL'], [], 'Sampler')
  const encoders = [0, 1].map((i) =>
    createTestNode(graph, ['CLIP'], [], `Encoder ${i}`)
  )
  return { graph, loader, relay, sampler, encoders }
}

describe('convertUseEverywhereToNamedLinks', () => {
  it('replaces a relay with named source outputs and hidden links to the recorded inputs, in one undo step', () => {
    const { graph, loader, relay, sampler, encoders } = checkpointGraph()
    record(graph, relay, [loader, 0], [sampler, 0])
    for (const encoder of encoders)
      record(graph, relay, [loader, 1], [encoder, 0])
    const events: string[] = []

    expect(countConvertibleUseEverywhereNodes(graph)).toBe(1)
    expect(convertUseEverywhereToNamedLinks(createHost(events), graph)).toBe(
      true
    )

    expect(graph.getNodeById(relay.id)).toBeNull()
    expect(getOutputLabels(graph, { node: loader, slot: 0 })).toEqual(['MODEL'])
    expect(getOutputLabels(graph, { node: loader, slot: 1 })).toEqual([
      'base clip'
    ])
    expect(linkInto(graph, sampler)).toEqual({
      origin: loader.id,
      slot: 0,
      presentation: { hidden: true, label: 'MODEL' }
    })
    for (const encoder of encoders)
      expect(linkInto(graph, encoder)).toEqual({
        origin: loader.id,
        slot: 1,
        presentation: { hidden: true, label: 'base clip' }
      })
    expect(events).toEqual(['before', 'after'])
  })

  it('skips recorded inputs wired since or gone, and replaces links Use Everywhere saved into the workflow', () => {
    const { graph, loader, relay, sampler, encoders } = checkpointGraph()
    const [rewired, temporary] = encoders
    const other = createTestNode(graph, [], ['CLIP'], 'Other')
    other.connect(0, rewired, 0)
    const saved = loader.connect(1, temporary, 0)
    assert.exists(saved)
    graph.extra.links_added_by_ue = [Number(saved.id)]
    record(graph, relay, [loader, 0], [sampler, 0])
    record(graph, relay, [loader, 1], [rewired, 0])
    record(graph, relay, [loader, 1], [temporary, 0])
    record(graph, relay, [loader, 1], [999, 0])

    convertUseEverywhereToNamedLinks(createHost(), graph)

    expect(graph.getNodeById(relay.id)).toBeNull()
    expect(linkInto(graph, rewired)).toEqual({
      origin: other.id,
      slot: 0,
      presentation: undefined
    })
    expect(linkInto(graph, temporary).presentation).toEqual({
      hidden: true,
      label: 'base clip'
    })
  })

  it('stops a node broadcasting its own output and keeps the node', () => {
    const graph = new LGraph()
    const seed = createTestNode(graph, [], ['INT'], 'Seed')
    seed.properties.ue_convert = true
    const samplers = [0, 1].map((i) =>
      createTestNode(graph, ['INT'], [], `Sampler ${i}`)
    )
    for (const sampler of samplers) record(graph, seed, [seed, 0], [sampler, 0])

    convertUseEverywhereToNamedLinks(createHost(), graph)

    expect(graph.getNodeById(seed.id)).toBe(seed)
    expect(seed.properties.ue_convert).toBeUndefined()
    for (const sampler of samplers)
      expect(linkInto(graph, sampler)).toEqual({
        origin: seed.id,
        slot: 0,
        presentation: { hidden: true, label: 'output_0' }
      })
  })

  it('converts only the scope broadcasters', () => {
    const { graph, loader, relay, sampler } = checkpointGraph()
    const other = addRelay(graph, ['CLIP'])
    loader.connect(1, other, 0)
    record(graph, relay, [loader, 0], [sampler, 0])

    expect(countConvertibleUseEverywhereNodes(graph, [relay])).toBe(1)
    convertUseEverywhereToNamedLinks(createHost(), graph, [relay])

    expect(graph.getNodeById(relay.id)).toBeNull()
    expect(graph.getNodeById(other.id)).toBe(other)
  })

  it.for([
    {
      relay: 'a bypassed relay',
      reason: 'inactive',
      setup: ({ relay }: Setup) => {
        relay.mode = LGraphEventMode.BYPASS
      }
    },
    {
      relay: 'a relay in a graph Use Everywhere never resolved',
      reason: 'unrecorded',
      setup: ({ graph }: Setup) => {
        delete graph.extra.ue_links
      }
    },
    {
      relay: 'a relay rewired to another source since the record',
      reason: 'stale',
      setup: ({ graph, relay }: Setup) => {
        createTestNode(graph, [], ['MODEL'], 'Other').connect(0, relay, 0)
      }
    },
    {
      relay: 'a relay sending to a subgraph output',
      reason: 'subgraphBoundary',
      setup: ({ graph, relay, loader }: Setup) => {
        record(graph, relay, [loader, 0], [-20, 0])
      }
    },
    {
      relay: 'a relay fed by a Reroute node',
      reason: 'unnamable',
      setup: ({ loader }: Setup) => {
        loader.type = 'Reroute'
      }
    }
  ] as const)('leaves $relay in place', ({ setup, reason }) => {
    const { graph, loader, relay, sampler } = checkpointGraph()
    record(graph, relay, [loader, 0], [sampler, 0])
    setup({ graph, relay, loader })
    const events: string[] = []

    expect(countConvertibleUseEverywhereNodes(graph)).toBe(0)
    expect(convertUseEverywhereToNamedLinks(createHost(events), graph)).toBe(
      false
    )

    expect(graph.getNodeById(relay.id)).toBe(relay)
    expect(inputLink(graph, sampler.id, 0)).toBeUndefined()
    expect(useEverywhereSkipReason(relay)).toBe(reason)
    expect(events).toEqual([])
  })
})

interface Setup {
  graph: LGraph
  relay: LGraphNode
  loader: LGraphNode
}
