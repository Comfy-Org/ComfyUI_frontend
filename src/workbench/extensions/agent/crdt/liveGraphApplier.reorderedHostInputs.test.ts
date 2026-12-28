import { OPAQUE_WIDGETS_KEY, nodesMap } from '@comfyorg/comfy-multi-player'
import { reportError } from '@comfyorg/telemetry/reportError'
import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { reorderSubgraphInputsByWidgetOrder } from '@/core/graph/subgraph/promotionUtils'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

import { followedDoc } from './__fixtures__/followedDoc'
import { readDocPromotedWidgets } from './agentSubgraphDefinitions'
import { LiveGraphApplier } from './liveGraphApplier'

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))

const HOST_ID = 108

function buildHost() {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({
    rootGraph: graph,
    inputs: [
      { name: 'seed', type: 'INT' },
      { name: 'steps', type: 'INT' },
    ],
  })
  const interior = new LGraphNode('Interior')
  for (const [name, value] of [
    ['seed', 1],
    ['steps', 20],
  ] as const) {
    const input = interior.addInput(name, 'INT')
    input.widget = { name }
    interior.addWidget('number', name, value, () => {})
  }
  subgraph.add(interior)
  for (const name of ['seed', 'steps']) {
    const slot = subgraph.inputNode.slots.find((s) => s.name === name)
    const target = interior.inputs.find((input) => input.name === name)
    if (!slot || !target) throw new Error(`fixture lacks ${name}`)
    slot.connect(target, interior)
  }
  const host = createTestSubgraphNode(subgraph, { id: HOST_ID })
  graph.add(host)
  return { graph, host }
}

function mintHostDoc(host: SubgraphNode) {
  return followedDoc(
    {
      nodes: [
        {
          id: HOST_ID,
          type: host.type,
          inputs: ['seed', 'steps'].map((name) => ({
            name,
            type: 'INT',
            link: null,
            widget: { name },
          })),
          widgets_values: [1, 20],
        },
      ],
      links: [],
      definitions: { subgraphs: [host.subgraph.asSerialisable()] },
    },
    { types: {} },
  )
}

function applyHostArray(
  graph: LGraph,
  minted: ReturnType<typeof mintHostDoc>,
  values: number[],
) {
  const { doc, collector } = minted
  collector.take()
  const docNode = nodesMap(doc).get(String(HOST_ID))
  if (!docNode) throw new Error('host was not seeded')
  const stored = docNode.get(OPAQUE_WIDGETS_KEY)
  const next = stored instanceof Y.Array ? Y.Array.from(values) : values
  doc.transact(() => docNode.set(OPAQUE_WIDGETS_KEY, next))
  return new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
    doc,
    collector.take(),
    { actor: 'agent:test', opIds: ['op-1'] },
  )
}

function promotedOrder(host: SubgraphNode): string[] {
  return host.inputs.filter((input) => input.widget).map((input) => input.name)
}

function hostValue(host: SubgraphNode, name: string): unknown {
  return host.widgets.find((widget) => widget.name === name)?.value
}

function reorderLive(host: SubgraphNode, names: string[]) {
  reorderSubgraphInputsByWidgetOrder(
    host,
    names.map((name) => {
      const widget = host.widgets.find((candidate) => candidate.name === name)
      if (!widget) throw new Error(`host has no widget ${name}`)
      return widget
    }),
  )
}

describe('LiveGraphApplier host value array after a local input reorder (FRONT-5235)', () => {
  it('places each stored value on the input the document names, not by position', () => {
    const { graph, host } = buildHost()
    const minted = mintHostDoc(host)
    expect(readDocPromotedWidgets(minted.doc, String(HOST_ID))).toMatchObject({
      promotedNames: ['seed', 'steps'],
    })
    reorderLive(host, ['steps', 'seed'])
    expect(promotedOrder(host)).toEqual(['steps', 'seed'])

    const outcome = applyHostArray(graph, minted, [42, 35])

    expect(outcome).toMatchObject({ failureCount: 0 })
    expect(hostValue(host, 'seed')).toBe(42)
    expect(hostValue(host, 'steps')).toBe(35)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('keeps positional placement when the orders already agree', () => {
    const { graph, host } = buildHost()
    const minted = mintHostDoc(host)

    const outcome = applyHostArray(graph, minted, [42, 35])

    expect(outcome).toMatchObject({ failureCount: 0 })
    expect(hostValue(host, 'seed')).toBe(42)
    expect(hostValue(host, 'steps')).toBe(35)
  })
})
