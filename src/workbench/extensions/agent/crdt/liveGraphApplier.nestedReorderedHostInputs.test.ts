import { OPAQUE_WIDGETS_KEY } from '@comfyorg/comfy-multi-player'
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
import {
  definitionsObserverRoot,
  readDocInteriorHostPromotedNames,
} from './agentSubgraphDefinitions'
import { LiveGraphApplier } from './liveGraphApplier'

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))

const OUTER_HOST_ID = 108
const INNER_LIVE_ID = 5
/** The document's id for the nested host; differs from its live id. */
const INNER_DOC_ID = 17

function buildNestedHost() {
  const graph = new LGraph()
  const inner = createTestSubgraph({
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
  inner.add(interior)
  for (const name of ['seed', 'steps']) {
    const slot = inner.inputNode.slots.find((s) => s.name === name)
    const target = interior.inputs.find((input) => input.name === name)
    if (!slot || !target) throw new Error(`fixture lacks ${name}`)
    slot.connect(target, interior)
  }
  const outer = createTestSubgraph({ rootGraph: graph })
  const nested = createTestSubgraphNode(inner, {
    id: INNER_LIVE_ID,
    parentGraph: outer,
  })
  outer.add(nested)
  graph.subgraphs.set(inner.id, inner)
  graph.subgraphs.set(outer.id, outer)
  const host = createTestSubgraphNode(outer, { id: OUTER_HOST_ID })
  graph.add(host)
  return { graph, inner, outer, nested, host }
}

function mintDoc(
  inner: ReturnType<typeof buildNestedHost>['inner'],
  outer: ReturnType<typeof buildNestedHost>['outer'],
  host: SubgraphNode,
) {
  const outerDefinition = outer.asSerialisable()
  outerDefinition.nodes = (outerDefinition.nodes ?? []).map((node) =>
    node.id === INNER_LIVE_ID ? { ...node, id: INNER_DOC_ID } : node,
  )
  return followedDoc(
    {
      nodes: [
        {
          id: OUTER_HOST_ID,
          type: host.type,
          inputs: [],
          widgets_values: [],
        },
      ],
      links: [],
      definitions: {
        subgraphs: [inner.asSerialisable(), outerDefinition],
      },
    },
    { types: {} },
  )
}

function docInteriorNode(doc: Y.Doc, definitionId: string, nodeId: string) {
  const definition = definitionsObserverRoot(doc).get(definitionId)
  const nodes = definition instanceof Y.Map ? definition.get('nodes') : null
  const node = nodes instanceof Y.Map ? nodes.get(nodeId) : null
  if (!(node instanceof Y.Map)) throw new Error('nested host was not seeded')
  return node as Y.Map<unknown>
}

function applyNestedArray(
  graph: LGraph,
  outerId: string,
  minted: ReturnType<typeof mintDoc>,
  values: number[],
) {
  const { doc, collector } = minted
  collector.take()
  const docNode = docInteriorNode(doc, outerId, String(INNER_DOC_ID))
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

describe('LiveGraphApplier nested host value array after a local input reorder', () => {
  it('pairs by the document names when the nested host has a different document id', () => {
    const { graph, inner, outer, nested, host } = buildNestedHost()
    const minted = mintDoc(inner, outer, host)
    expect(
      readDocInteriorHostPromotedNames(
        minted.doc,
        outer.id,
        String(INNER_DOC_ID),
      ),
    ).toMatchObject({ type: nested.type, promotedNames: ['seed', 'steps'] })
    reorderLive(nested, ['steps', 'seed'])
    expect(promotedOrder(nested)).toEqual(['steps', 'seed'])

    const outcome = applyNestedArray(graph, outer.id, minted, [42, 35])

    expect(outcome).toMatchObject({ failureCount: 0 })
    expect(hostValue(nested, 'seed')).toBe(42)
    expect(hostValue(nested, 'steps')).toBe(35)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('keeps positional placement when the orders already agree', () => {
    const { graph, inner, outer, nested, host } = buildNestedHost()
    const minted = mintDoc(inner, outer, host)

    const outcome = applyNestedArray(graph, outer.id, minted, [42, 35])

    expect(outcome).toMatchObject({ failureCount: 0 })
    expect(hostValue(nested, 'seed')).toBe(42)
    expect(hostValue(nested, 'steps')).toBe(35)
  })
})
