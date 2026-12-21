import { OPAQUE_WIDGETS_KEY, nodesMap } from '@comfyorg/comfy-multi-player'
import { reportError } from '@comfyorg/telemetry/reportError'
import { assert, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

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

const HOST_ID = 68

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

/**
 * The document's copy of the definition promotes one more input than the live
 * one, between the two the live node has, as when the Agent converted a
 * template's legacy proxy entry into a new input.
 */
function mintHostDocWithExtraInput(host: SubgraphNode, docNames: string[]) {
  const definition = host.subgraph.asSerialisable()
  const template = definition.inputs?.[0]
  if (!template) throw new Error('definition has no inputs')
  definition.inputs = docNames.map(
    (name) =>
      definition.inputs?.find((input) => input.name === name) ?? {
        ...template,
        id: `doc-only-${name}`,
        name,
        label: name,
        linkIds: [],
      },
  )
  return followedDoc(
    {
      nodes: [
        {
          id: HOST_ID,
          type: host.type,
          inputs: docNames.map((name) => ({
            name,
            type: 'INT',
            link: null,
            widget: { name },
          })),
          widgets_values: docNames.map(() => 0),
        },
      ],
      links: [],
      definitions: { subgraphs: [definition] },
    },
    { types: {} },
  )
}

function applyHostArray(
  graph: LGraph,
  minted: ReturnType<typeof mintHostDocWithExtraInput>,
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

function hostValue(host: SubgraphNode, name: string): unknown {
  return host.widgets.find((widget) => widget.name === name)?.value
}

describe('LiveGraphApplier host value array with an input only the document promotes', () => {
  it('places the live inputs by document name instead of refusing the array', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host } = buildHost()
    const minted = mintHostDocWithExtraInput(host, [
      'seed',
      'noise_seed',
      'steps',
    ])
    expect(readDocPromotedWidgets(minted.doc, String(HOST_ID))).toMatchObject({
      promotedNames: ['seed', 'noise_seed', 'steps'],
    })

    const outcome = applyHostArray(graph, minted, [42, 7, 35])

    expect(outcome).toMatchObject({ failureCount: 0 })
    expect(hostValue(host, 'seed')).toBe(42)
    expect(hostValue(host, 'steps')).toBe(35)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('counts a frame failure when a placed value is rolled back by its callback', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host } = buildHost()
    const minted = mintHostDocWithExtraInput(host, [
      'seed',
      'noise_seed',
      'steps',
    ])
    const steps = host.widgets.find((widget) => widget.name === 'steps')
    assert.exists(steps)
    steps.callback = () => {
      throw new Error('steps callback failed')
    }

    const outcome = applyHostArray(graph, minted, [42, 7, 35])

    expect(hostValue(host, 'seed')).toBe(42)
    expect(hostValue(host, 'steps')).toBe(20)
    expect(outcome).toMatchObject({ failureCount: 1 })
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'steps callback failed' }),
      expect.objectContaining({ errorType: 'agent_graph_apply_failed' }),
    )
  })

  it('still refuses an array whose length matches neither the live nor the document names', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host } = buildHost()
    const minted = mintHostDocWithExtraInput(host, [
      'seed',
      'noise_seed',
      'steps',
    ])

    applyHostArray(graph, minted, [42, 7, 35, 9])

    expect(hostValue(host, 'seed')).toBe(1)
    expect(hostValue(host, 'steps')).toBe(20)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          'carries 4 opaque widget values for 2 promoted widgets',
        ),
      }),
      expect.objectContaining({
        errorType: 'agent_graph_host_widgets_mismatch',
      }),
    )
  })
})
