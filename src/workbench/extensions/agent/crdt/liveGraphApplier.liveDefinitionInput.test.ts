import { OPAQUE_WIDGETS_KEY, nodesMap } from '@comfyorg/comfy-multi-player'
import { assert, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

import { followedDoc } from './__fixtures__/followedDoc'
import { LiveGraphApplier } from './liveGraphApplier'

// FRONT-5168: a writer appends a promoted input to a definition the canvas
// already holds. https://linear.app/comfyorg/issue/FRONT-5168

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))

const HOST_ID = 68
const CFG_ID = 'f5168163-0000-4000-8000-0000000000cf'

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
    ['cfg', 8],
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
  // The definition is live before the frame arrives, as on a loaded canvas.
  graph.subgraphs.set(subgraph.id, subgraph)
  const host = createTestSubgraphNode(subgraph, { id: HOST_ID })
  graph.add(host)
  return { graph, host, interior }
}

function followHost(host: SubgraphNode) {
  const definition = host.subgraph.asSerialisable()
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
      definitions: { subgraphs: [definition] },
    },
    { types: {} },
  )
}

/** The document shape of a promoted repair plan that declares `cfg`. */
function appendCfg(
  minted: ReturnType<typeof followHost>,
  host: SubgraphNode,
  interior: LGraphNode,
  declared?: (inputs: unknown[]) => unknown[],
) {
  const { doc, collector } = minted
  collector.take()
  const definition = doc
    .getMap<Y.Map<unknown>>('definitions')
    .get(host.subgraph.id)
  assert(definition)
  const links = definition.get('links')
  const interiors = definition.get('nodes')
  assert(links instanceof Y.Map && interiors instanceof Y.Map)
  const backing = interiors.get(String(interior.id))
  const docHost = nodesMap(doc).get(String(HOST_ID))
  assert(backing instanceof Y.Map && docHost)
  const inputs = definition.get('inputs')
  assert(Array.isArray(inputs))
  const linkId = 900
  const slot = (link: number | null) => {
    const entry = new Y.Map<unknown>()
    entry.set('name', 'cfg')
    entry.set('type', 'INT')
    entry.set('widget', { name: 'cfg' })
    entry.set('link', link)
    return entry
  }
  doc.transact(() => {
    const next = [
      ...structuredClone(inputs),
      { id: CFG_ID, name: 'cfg', type: 'INT', linkIds: [linkId] },
    ]
    definition.set('inputs', declared ? declared(next) : next)
    links.set(String(linkId), {
      id: linkId,
      origin_id: -10,
      origin_slot: inputs.length,
      target_id: interior.id,
      target_slot: 2,
      type: 'INT',
    })
    const order = definition.get('link_order')
    if (Array.isArray(order))
      definition.set('link_order', [...order, String(linkId)])
    const backingInputs = backing.get('inputs')
    assert(backingInputs instanceof Y.Array)
    const cfg = backingInputs.get(2)
    if (cfg instanceof Y.Map) cfg.set('link', linkId)
    else backingInputs.push([slot(linkId)])
    const hostInputs = docHost.get('inputs')
    assert(hostInputs instanceof Y.Array)
    hostInputs.push([slot(null)])
    docHost.set(OPAQUE_WIDGETS_KEY, [1, 20, 7])
  })
  return collector.take()
}

const context = { actor: 'agent:test', opIds: ['op-1'] }

function names(host: SubgraphNode) {
  return host.subgraph.inputs.map(({ name }) => name)
}

describe('LiveGraphApplier input appended to a live definition', () => {
  it('declares the input through the graph API and promotes its value', () => {
    const { graph, host, interior } = buildHost()
    const minted = followHost(host)
    const changes = appendCfg(minted, host, interior)

    const outcome = new LiveGraphApplier({
      getGraph: () => graph,
    }).applyChanges(minted.doc, changes, context)

    expect(outcome).toMatchObject({ failureCount: 0 })
    expect(names(host)).toEqual(['seed', 'steps', 'cfg'])
    const cfg = host.subgraph.inputs.find(({ name }) => name === 'cfg')
    expect(cfg?.linkIds).toHaveLength(1)
    expect(interior.inputs.find(({ name }) => name === 'cfg')?.link).toBe(
      cfg?.linkIds[0],
    )
    expect(host.widgets.find(({ name }) => name === 'cfg')?.value).toBe(7)
  })

  it('declares nothing twice when the same frame applies again', () => {
    const { graph, host, interior } = buildHost()
    const minted = followHost(host)
    const changes = appendCfg(minted, host, interior)
    const applier = new LiveGraphApplier({ getGraph: () => graph })

    applier.applyChanges(minted.doc, changes, context)
    applier.applyChanges(minted.doc, changes, context)

    expect(names(host)).toEqual(['seed', 'steps', 'cfg'])
    expect(
      host.subgraph.inputs.find(({ name }) => name === 'cfg')?.linkIds,
    ).toHaveLength(1)
    expect(host.widgets.filter(({ name }) => name === 'cfg')).toHaveLength(1)
  })

  it('leaves the definition alone when the document does not extend the live inputs', () => {
    const { graph, host, interior } = buildHost()
    const minted = followHost(host)
    const changes = appendCfg(minted, host, interior, (inputs) =>
      inputs.filter((input) => (input as { name?: string }).name !== 'steps'),
    )

    new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
      minted.doc,
      changes,
      context,
    )

    expect(names(host)).toEqual(['seed', 'steps'])
  })

  it('leaves a rollback frame to put back only what it displaced', () => {
    const { graph, host, interior } = buildHost()
    const minted = followHost(host)
    const changes = appendCfg(minted, host, interior)

    new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
      minted.doc,
      changes,
      { ...context, rollback: true },
    )

    expect(names(host)).toEqual(['seed', 'steps'])
  })
})
