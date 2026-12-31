import { nodesMap } from '@comfyorg/comfy-multi-player'
import { assert, describe, expect, it, vi } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

import { followedDoc } from './__fixtures__/followedDoc'
import { LiveGraphApplier } from './liveGraphApplier'

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))

const HOST_ID = 57
const CONTEXT = { actor: 'agent:test', opIds: ['op-1'] }
const LEGACY = [
  ['3', 'seed'],
  ['3', 'control_after_generate'],
  ['3', 'steps'],
]

function openTab() {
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
  for (const [index, name] of ['seed', 'steps'].entries()) {
    const target = interior.inputs.find((input) => input.name === name)
    assert.exists(target)
    subgraph.inputNode.slots[index].connect(target, interior)
  }
  const host = createTestSubgraphNode(subgraph, { id: HOST_ID })
  graph.add(host)
  host.properties.proxyWidgets = structuredClone(LEGACY)
  return { graph, host }
}

// https://github.com/Comfy-Org/comfy-multi-player/issues/316: the document
// re-lays a legacy host in declared order and drops `proxyWidgets`. An open
// tab must drop it too, or its next save re-pairs values by stale entries.
describe('LiveGraphApplier when the document drops legacy proxyWidgets', () => {
  it('removes proxyWidgets from the live host and keeps the quarantine', () => {
    const { graph, host } = openTab()
    const { doc, collector } = followedDoc(
      {
        nodes: [
          {
            id: HOST_ID,
            type: host.type,
            properties: { proxyWidgets: LEGACY },
            widgets_values: [42, 'fixed', 35],
          },
        ],
        links: [],
        definitions: { subgraphs: [host.subgraph.asSerialisable()] },
      },
      { types: {} },
    )
    collector.take()
    const docNode = nodesMap(doc).get(String(HOST_ID))
    assert.exists(docNode, 'host was not seeded')
    const quarantine = [
      {
        originalEntry: ['3', 'control_after_generate'],
        reason: 'missingSubgraphInput',
        attemptedAtVersion: 1,
        hostValue: 'fixed',
      },
    ]

    doc.transact(() =>
      docNode.set('properties', { proxyWidgetErrorQuarantine: quarantine }),
    )
    new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
      doc,
      collector.take(),
      CONTEXT,
    )

    const saved = host.serialize().properties
    expect(saved).not.toHaveProperty('proxyWidgets')
    expect(saved?.proxyWidgetErrorQuarantine).toEqual(quarantine)
  })

  it('keeps proxyWidgets while the document still carries them', () => {
    const { graph, host } = openTab()
    const { doc, collector } = followedDoc(
      {
        nodes: [
          {
            id: HOST_ID,
            type: host.type,
            properties: { proxyWidgets: LEGACY },
            widgets_values: [42, 'fixed', 35],
          },
        ],
        links: [],
        definitions: { subgraphs: [host.subgraph.asSerialisable()] },
      },
      { types: {} },
    )
    collector.take()
    const docNode = nodesMap(doc).get(String(HOST_ID))
    assert.exists(docNode, 'host was not seeded')

    doc.transact(() =>
      docNode.set('properties', { proxyWidgets: LEGACY, note: 'kept' }),
    )
    new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
      doc,
      collector.take(),
      CONTEXT,
    )

    expect(host.serialize().properties?.proxyWidgets).toEqual(LEGACY)
  })
})
