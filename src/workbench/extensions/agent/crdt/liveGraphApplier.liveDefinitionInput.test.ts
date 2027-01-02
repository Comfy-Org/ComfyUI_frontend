import {
  OPAQUE_WIDGETS_KEY,
  applyOps,
  nodesMap,
} from '@comfyorg/comfy-multi-player'
import type { WidgetCatalog } from '@comfyorg/comfy-multi-player'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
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
  { afterCatchUp = false }: { afterCatchUp?: boolean } = {},
) {
  const { doc, collector } = minted
  // `afterCatchUp` keeps the catch-up frame collected, as when both arrive
  // before the graph loads and one take() sees them together.
  if (!afterCatchUp) collector.take()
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

/** An interior class whose only widget input is promotable. */
class GuidanceNode extends LGraphNode {
  constructor() {
    super('guidance')
    const cfg = this.addInput('cfg', 'INT')
    cfg.widget = { name: 'cfg' }
    this.addWidget('number', 'cfg', 8, () => {})
    this.serialize_widgets = true
  }
}

const GUIDANCE_ID = 77
const GUIDANCE_CATALOG: WidgetCatalog = {
  types: { guidance: { widget_order: ['cfg'] } },
}

beforeEach(() => {
  LiteGraph.registerNodeType('guidance', GuidanceNode)
})

function definitionOf(doc: Y.Doc, host: SubgraphNode) {
  const definition = doc
    .getMap<Y.Map<unknown>>('definitions')
    .get(host.subgraph.id)
  assert(definition)
  return definition
}

/**
 * One writer frame that adds interior node `guidance` and promotes its `cfg`
 * widget: the node, its declaration, the boundary link and the host value.
 */
function addAndPromoteGuidance(
  minted: ReturnType<typeof followHost>,
  host: SubgraphNode,
) {
  const { doc, collector } = minted
  collector.take()
  const definition = definitionOf(doc, host)
  const links = definition.get('links')
  const interiors = definition.get('nodes')
  const docHost = nodesMap(doc).get(String(HOST_ID))
  const inputs = definition.get('inputs')
  assert(links instanceof Y.Map && interiors instanceof Y.Map && docHost)
  assert(Array.isArray(inputs))
  const linkId = 901
  doc.transact(() => {
    const result = applyOps(
      doc,
      [
        {
          op_id: 'op-add-guidance',
          actor: 'agent:test',
          base_version: 1,
          stamp: [1, 'agent:test'],
          op: 'add_node',
          path: [String(HOST_ID)],
          node_id: GUIDANCE_ID,
          class_type: 'guidance',
          pos: [0, 200],
          node: {
            id: GUIDANCE_ID,
            type: 'guidance',
            pos: [0, 200],
            inputs: [
              {
                name: 'cfg',
                type: 'INT',
                link: null,
                widget: { name: 'cfg' },
              },
            ],
            outputs: [],
            widgets_values: [8],
          },
        },
      ],
      GUIDANCE_CATALOG,
    )
    expect(result.outcomes).toEqual([
      { op_id: 'op-add-guidance', outcome: 'applied' },
    ])
    definition.set('inputs', [
      ...structuredClone(inputs),
      { id: CFG_ID, name: 'cfg', type: 'INT', linkIds: [linkId] },
    ])
    links.set(String(linkId), {
      id: linkId,
      origin_id: -10,
      origin_slot: inputs.length,
      target_id: GUIDANCE_ID,
      target_slot: 0,
      type: 'INT',
    })
    const order = definition.get('link_order')
    if (Array.isArray(order))
      definition.set('link_order', [...order, String(linkId)])
    const added = interiors.get(String(GUIDANCE_ID))
    assert(added instanceof Y.Map)
    const addedInputs = added.get('inputs')
    assert(addedInputs instanceof Y.Array)
    const cfg = addedInputs.get(0)
    assert(cfg instanceof Y.Map)
    cfg.set('link', linkId)
    const hostInputs = docHost.get('inputs')
    assert(hostInputs instanceof Y.Array)
    const slot = new Y.Map<unknown>()
    slot.set('name', 'cfg')
    slot.set('type', 'INT')
    slot.set('widget', { name: 'cfg' })
    slot.set('link', null)
    hostInputs.push([slot])
    docHost.set(OPAQUE_WIDGETS_KEY, [1, 20, 7])
  })
  return collector.take()
}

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

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26126#discussion_r5065927757
  it('does not restore a trailing input removed locally when a remote frame renames the definition', () => {
    const { graph, host } = buildHost()
    const minted = followHost(host)
    minted.collector.take()
    const steps = host.subgraph.inputs.find(({ name }) => name === 'steps')
    assert(steps)
    host.subgraph.removeInput(steps)
    expect(names(host)).toEqual(['seed'])
    minted.doc.transact(() =>
      definitionOf(minted.doc, host).set('name', 'Renamed sampler'),
    )

    const outcome = new LiveGraphApplier({
      getGraph: () => graph,
    }).applyChanges(minted.doc, minted.collector.take(), context)

    expect(outcome).toMatchObject({ failureCount: 0 })
    expect(host.subgraph.name).toBe('Renamed sampler')
    expect(names(host)).toEqual(['seed'])
    expect(host.widgets.map(({ name }) => name)).toEqual(['seed'])
  })

  it('does not restore a trailing input removed locally when the catch-up frame lands', () => {
    const { graph, host } = buildHost()
    const minted = followHost(host)
    const steps = host.subgraph.inputs.find(({ name }) => name === 'steps')
    assert(steps)
    host.subgraph.removeInput(steps)

    new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
      minted.doc,
      minted.collector.take(),
      context,
    )

    expect(names(host)).toEqual(['seed'])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26126#discussion_r5065927761
  it('promotes a widget on an interior node the same frame creates without reporting a failure', () => {
    const { graph, host } = buildHost()
    const minted = followHost(host)
    const changes = addAndPromoteGuidance(minted, host)

    const outcome = new LiveGraphApplier({
      getGraph: () => graph,
    }).applyChanges(minted.doc, changes, context)

    expect(outcome).toMatchObject({ failureCount: 0 })
    expect(names(host)).toEqual(['seed', 'steps', 'cfg'])
    const built = host.subgraph.nodes.filter(({ type }) => type === 'guidance')
    expect(built).toHaveLength(1)
    const [guidance] = built
    const cfg = host.subgraph.inputs.find(({ name }) => name === 'cfg')
    expect(cfg?.linkIds).toHaveLength(1)
    expect(guidance.inputs[0]?.link).toBe(cfg?.linkIds[0])
    expect(host.widgets.find(({ name }) => name === 'cfg')?.value).toBe(7)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26126#discussion_r5066579264
  describe('when the catch-up frame and an append both arrive before the graph loads', () => {
    it('adds the appended input once the graph takes both frames together', () => {
      const { graph, host, interior } = buildHost()
      const minted = followHost(host)
      const changes = appendCfg(minted, host, interior, undefined, {
        afterCatchUp: true,
      })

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

    it('treats the catch-up frame alone as no append', () => {
      const { graph, host } = buildHost()
      const minted = followHost(host)
      const changes = minted.collector.peek()

      expect(changes.definitionInputAppends?.size ?? 0).toBe(0)
      new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
        minted.doc,
        minted.collector.take(),
        context,
      )
      expect(names(host)).toEqual(['seed', 'steps'])
    })

    it('appends nothing when a later frame demotes a declared input', () => {
      const { graph, host } = buildHost()
      const minted = followHost(host)
      const definition = definitionOf(minted.doc, host)
      const inputs = definition.get('inputs')
      assert(Array.isArray(inputs))
      minted.doc.transact(() =>
        definition.set(
          'inputs',
          structuredClone(inputs).filter(
            (input: { name?: string }) => input.name !== 'steps',
          ),
        ),
      )
      const changes = minted.collector.take()

      expect(changes.definitionInputAppends?.size ?? 0).toBe(0)
      new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
        minted.doc,
        changes,
        context,
      )
      expect(names(host)).toEqual(['seed', 'steps'])
    })

    it('does not restore a trailing input removed locally', () => {
      const { graph, host, interior } = buildHost()
      const minted = followHost(host)
      const steps = host.subgraph.inputs.find(({ name }) => name === 'steps')
      assert(steps)
      host.subgraph.removeInput(steps)
      const changes = appendCfg(minted, host, interior, undefined, {
        afterCatchUp: true,
      })

      new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
        minted.doc,
        changes,
        context,
      )

      expect(names(host)).toEqual(['seed'])
    })
  })
})
