import {
  applyOps,
  mint,
  NODE_INCARNATION_KEY,
  nodesMap,
  OPAQUE_WIDGETS_KEY,
  WIDGET_FORM_KEY,
} from '@comfyorg/comfy-multi-player'
import type { WidgetCatalog, WorkflowNode } from '@comfyorg/comfy-multi-player'
import type {
  ExportedSubgraph,
  ISerialisedNode,
  SerialisableLLink,
} from '@comfyorg/graph-model/serialisation'
import { assert, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { createTestSubgraphData } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

import {
  DocHistory,
  docAddsInteriorThroughHost,
  docFeedsInteriorInputFromIo,
  docHoldsInteriorNode,
  docRoutesInteriorThroughHost,
  readInteriorInputNames,
  readSubgraphDefinitionIds,
  readSubgraphDefinitions,
  readBoundaryDeclarations,
  readInteriorNodeStampEntries,
  readInteriorNodeStamps,
  readSubgraphInteriorTypes,
  resolveBoundaryInput,
} from './agentSubgraphDefinitions'

const CATALOG: WidgetCatalog = {
  types: {
    dummy: { widget_order: [] },
    'widget-node': { widget_order: ['seed', 'steps'] },
  },
}

function interiorNode(
  id: number,
  type = 'dummy',
  extra: Partial<ISerialisedNode> = {},
): ISerialisedNode {
  return {
    id,
    type,
    pos: [0, 0],
    size: [100, 80],
    flags: {},
    order: 0,
    mode: 0,
    inputs: [],
    outputs: [],
    ...extra,
  }
}

function interiorLink(
  id: number,
  origin: number,
  target: number,
): SerialisableLLink {
  return {
    id,
    origin_id: origin,
    origin_slot: 0,
    target_id: target,
    target_slot: 0,
    type: 'IMAGE',
  }
}

function seed(...definitions: ExportedSubgraph[]): Y.Doc {
  return mint(
    {
      nodes: [],
      links: [],
      definitions: { subgraphs: definitions },
    },
    CATALOG,
  )
}

function storedDefinition(doc: Y.Doc, id: string): Y.Map<unknown> {
  const definition = doc.getMap<unknown>('definitions').get(id)
  assert.instanceOf(definition, Y.Map)
  return definition
}

function storedNode(definition: Y.Map<unknown>, id: number): Y.Map<unknown> {
  const nodes = definition.get('nodes')
  assert.instanceOf(nodes, Y.Map)
  const node = nodes.get(String(id))
  assert.instanceOf(node, Y.Map)
  return node
}

function nestedDefinitionChain(depth: number): Record<string, unknown> {
  let current: Record<string, unknown> = { id: `nested-${depth}` }
  for (let index = depth - 1; index >= 0; index--) {
    current = {
      id: `nested-${index}`,
      definitions: { subgraphs: [current] },
    }
  }
  return current
}

describe('readSubgraphDefinitions', () => {
  it('returns nothing for a document without definitions', () => {
    expect(readSubgraphDefinitions(new Y.Doc()).definitions).toEqual([])
    expect(readSubgraphDefinitions(seed()).definitions).toEqual([])
  })

  it('does not create the definitions root on a document that lacks it', () => {
    const doc = new Y.Doc()

    readSubgraphDefinitions(doc)

    // `Y.Doc.getMap` defines the shared type as a side effect; a reader must
    // leave the document's shape alone.
    expect(doc.share.has('definitions')).toBe(false)
  })

  it('ignores a definitions root with the wrong shared type', () => {
    const doc = new Y.Doc()
    doc.getArray('definitions')

    expect(readSubgraphDefinitionIds(doc)).toEqual([])
    expect(readSubgraphDefinitions(doc).definitions).toEqual([])
  })

  it('projects a definition back to the shape it was minted from', () => {
    const definition = createTestSubgraphData({
      nodes: [interiorNode(3), interiorNode(1)],
      links: [interiorLink(9, 3, 1), interiorLink(4, 1, 3)],
    })

    const [projected] = readSubgraphDefinitions(seed(definition)).definitions

    expect(projected).toEqual(definition)
  })

  it('does not copy a declared widget form onto a projected interior node', () => {
    const declared = Object.assign(interiorNode(1), {
      widgets_values: { output: '42' },
      widgets_values_form: { order: ['output'] },
    })
    const definition = createTestSubgraphData({ nodes: [declared] })

    const [projected] = readSubgraphDefinitions(seed(definition)).definitions

    expect(projected.nodes).toEqual([
      expect.objectContaining({ widgets_values_named: { output: '42' } }),
    ])
    expect(projected.nodes?.[0]).not.toHaveProperty('__widgets_form')
  })

  it('does not project an excluded definition body', () => {
    const excluded = createTestSubgraphData({ nodes: [interiorNode(1)] })
    const included = createTestSubgraphData({ nodes: [interiorNode(2)] })
    const doc = seed(excluded, included)
    const body = new Y.Text('expensive body')
    storedDefinition(doc, excluded.id).set('name', body)
    const toJSON = vi.spyOn(body, 'toJSON')

    expect(
      readSubgraphDefinitions(doc, new Set([excluded.id])).definitions,
    ).toEqual([included])
    expect(toJSON).not.toHaveBeenCalled()
  })

  it('does not project an excluded nested definition body', () => {
    const excluded = createTestSubgraphData({ nodes: [interiorNode(1)] })
    const included = createTestSubgraphData({ nodes: [interiorNode(2)] })
    const outer = createTestSubgraphData({
      definitions: { subgraphs: [excluded, included] },
    })
    const doc = seed(outer)
    const nestedDefinitions = storedDefinition(doc, outer.id).get('definitions')
    assert.instanceOf(nestedDefinitions, Y.Map)
    const nestedSubgraphs = nestedDefinitions.get('subgraphs')
    assert.instanceOf(nestedSubgraphs, Y.Map)
    const storedExcluded = nestedSubgraphs.get(excluded.id)
    assert.instanceOf(storedExcluded, Y.Map)
    const body = new Y.Text('expensive nested body')
    storedExcluded.set('name', body)
    const toJSON = vi.spyOn(body, 'toJSON')

    expect(
      readSubgraphDefinitions(doc, new Set([excluded.id])).definitions,
    ).toEqual([{ ...outer, definitions: { subgraphs: [included] } }])
    expect(toJSON).not.toHaveBeenCalled()
  })

  it('keeps interior nodes and links in mint order, not key order', () => {
    const definition = createTestSubgraphData({
      nodes: [interiorNode(10), interiorNode(2), interiorNode(7)],
      links: [
        interiorLink(30, 10, 2),
        interiorLink(5, 2, 7),
        interiorLink(12, 7, 10),
      ],
    })

    const [projected] = readSubgraphDefinitions(seed(definition)).definitions

    expect(projected.nodes?.map((node) => node.id)).toEqual([10, 2, 7])
    expect(projected.links?.map((link) => link.id)).toEqual([30, 5, 12])
  })

  it('emits catalogued widget values by name and opaque ones positionally', () => {
    const definition = createTestSubgraphData({
      nodes: [
        interiorNode(1, 'widget-node', { widgets_values: [42, 20] }),
        interiorNode(2, 'unknown-node', { widgets_values: ['a', 'b'] }),
      ],
    })

    const [projected] = readSubgraphDefinitions(seed(definition)).definitions

    expect(projected.nodes?.[0]).toMatchObject({
      widgets_values_named: { seed: 42, steps: 20 },
    })
    expect(projected.nodes?.[0]).not.toHaveProperty('widgets_values')
    expect(projected.nodes?.[1]).toMatchObject({ widgets_values: ['a', 'b'] })
    expect(projected.nodes?.[1]).not.toHaveProperty('widgets_values_named')
  })

  it('sanitizes named widgets recursively without changing stored values', () => {
    const definition = createTestSubgraphData({
      nodes: [interiorNode(1, 'widget-node', { widgets_values: [42, 20] })],
    })
    const doc = seed(definition)
    const stored = storedDefinition(doc, definition.id)
    const widgets = storedNode(stored, 1).get('widgets')
    assert.instanceOf(widgets, Y.Map)
    const nested: Record<string, unknown> = { safe: 'kept' }
    Object.defineProperty(nested, '__proto__', {
      value: { polluted: 'nested' },
      enumerable: true,
    })
    widgets.set('seed', { values: [nested] })
    widgets.set('__proto__', { polluted: 'named-widget' })
    widgets.set('__custom_widget', 'public-widget-value')
    const before = Y.encodeStateAsUpdate(doc)

    const [projected] = readSubgraphDefinitions(doc).definitions
    const named = projected.nodes?.[0]?.widgets_values_named

    expect(named).toEqual({
      seed: { values: [{ safe: 'kept' }] },
      steps: 20,
      __custom_widget: 'public-widget-value',
    })
    expect(Object.getPrototypeOf(named)).toBe(Object.prototype)
    expect(named).not.toHaveProperty('polluted')
    expect(Object.keys(named ?? {})).not.toContain('__proto__')
    expect(Object.keys(nested)).toContain('__proto__')
    expect(widgets.get('__proto__')).toEqual({ polluted: 'named-widget' })
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before)
  })

  it('drops document bookkeeping from interior nodes while preserving opaque widget values', () => {
    const definition = createTestSubgraphData({
      nodes: [interiorNode(1)],
    })
    const doc = seed(definition)
    const node = storedNode(storedDefinition(doc, definition.id), 1)
    expect(node.has(NODE_INCARNATION_KEY)).toBe(true)
    node.set(OPAQUE_WIDGETS_KEY, [29])
    node.set(WIDGET_FORM_KEY, { kind: 'positional' })

    const [projected] = readSubgraphDefinitions(doc).definitions

    expect(projected.nodes?.[0]).not.toHaveProperty(NODE_INCARNATION_KEY)
    expect(projected.nodes?.[0]).not.toHaveProperty(OPAQUE_WIDGETS_KEY)
    expect(projected.nodes?.[0]).not.toHaveProperty(WIDGET_FORM_KEY)
    expect(projected.nodes?.[0].widgets_values).toEqual([29])
  })

  it('drops define_subgraph bookkeeping from the projected definition', () => {
    const definition = createTestSubgraphData({
      nodes: [interiorNode(1)],
    })
    const doc = seed(definition)
    const stored = storedDefinition(doc, definition.id)
    stored.set('__definition_digest', 'cmp-owned-digest')

    const [projected] = readSubgraphDefinitions(doc).definitions

    expect(projected).toEqual(definition)
    expect(projected).not.toHaveProperty('__definition_digest')
    expect(stored.get('__definition_digest')).toBe('cmp-owned-digest')
  })

  it('drops define_subgraph bookkeeping from nested definitions recursively', () => {
    const deepest = createTestSubgraphData({
      nodes: [interiorNode(1)],
    })
    const inner = createTestSubgraphData({
      nodes: [interiorNode(2, deepest.id)],
      definitions: { subgraphs: [deepest] },
    })
    const outer = createTestSubgraphData({
      nodes: [interiorNode(3, inner.id)],
      definitions: { subgraphs: [inner] },
    })
    const doc = seed(outer)
    const stored = storedDefinition(doc, outer.id)
    const sourceDefinitions = {
      subgraphs: [
        {
          ...inner,
          __definition_digest: 'inner-digest',
          definitions: {
            subgraphs: [{ ...deepest, __definition_digest: 'deepest-digest' }],
          },
        },
      ],
    }
    stored.set('definitions', sourceDefinitions)

    const [projected] = readSubgraphDefinitions(doc).definitions

    expect(projected).toEqual(outer)
    expect(projected.definitions?.subgraphs?.[0]).not.toHaveProperty(
      '__definition_digest',
    )
    expect(
      projected.definitions?.subgraphs?.[0]?.definitions?.subgraphs?.[0],
    ).not.toHaveProperty('__definition_digest')
    expect(stored.get('definitions')).toEqual(sourceDefinitions)
  })

  it('drops unknown private bookkeeping from every definition depth', () => {
    const inner = createTestSubgraphData({ nodes: [interiorNode(1)] })
    const outer = createTestSubgraphData({
      nodes: [interiorNode(2, inner.id)],
      definitions: { subgraphs: [inner] },
    })
    const doc = seed(outer)
    const stored = storedDefinition(doc, outer.id)
    stored.set('__future_cmp_register', 'outer-private')
    stored.set('definitions', {
      subgraphs: [{ ...inner, __future_cmp_register: 'inner-private' }],
    })

    const [projected] = readSubgraphDefinitions(doc).definitions

    expect(projected).not.toHaveProperty('__future_cmp_register')
    expect(projected.definitions?.subgraphs?.[0]).not.toHaveProperty(
      '__future_cmp_register',
    )
  })

  it('drops unsafe keys inside nested definitions without mutating the source', () => {
    const inner = createTestSubgraphData({ nodes: [interiorNode(1)] })
    const outer = createTestSubgraphData({
      nodes: [interiorNode(2, inner.id)],
      definitions: { subgraphs: [inner] },
    })
    const properties: Record<string, unknown> = { safe: 'kept' }
    Object.defineProperty(properties, '__proto__', {
      value: { polluted: true },
      enumerable: true,
    })
    const sourceDefinitions = {
      subgraphs: [
        {
          ...inner,
          nodes: [{ ...interiorNode(1), properties }],
        },
      ],
    }
    const doc = seed(outer)
    const stored = storedDefinition(doc, outer.id)
    stored.set('definitions', sourceDefinitions)

    const [projected] = readSubgraphDefinitions(doc).definitions
    const projectedProperties =
      projected.definitions?.subgraphs?.[0]?.nodes?.[0]?.properties

    expect(projectedProperties).toEqual({ safe: 'kept' })
    expect(Object.keys(properties)).toContain('__proto__')
    expect(stored.get('definitions')).toEqual(sourceDefinitions)
  })

  it('passes nested definitions through untouched', () => {
    const inner = createTestSubgraphData({ nodes: [interiorNode(1)] })
    const outer = createTestSubgraphData({
      nodes: [interiorNode(2, inner.id)],
      definitions: { subgraphs: [inner] },
    })

    const [projected] = readSubgraphDefinitions(seed(outer)).definitions

    expect(projected.definitions).toEqual({ subgraphs: [inner] })
  })

  it('preserves nested order and sanitizes digests after snapshot decode without writing', () => {
    const first = createTestSubgraphData({
      id: '00000000-0000-4000-8000-000000000002',
    })
    const second = createTestSubgraphData({
      id: '00000000-0000-4000-8000-000000000001',
    })
    const outer = createTestSubgraphData({
      id: '00000000-0000-4000-8000-000000000003',
      definitions: { subgraphs: [first, second] },
    })
    const doc = seed(outer)
    const storedOuter = storedDefinition(doc, outer.id)
    storedOuter.set('__definition_digest', 'outer-digest')
    const nested = seed(second, first).getMap<Y.Map<unknown>>('definitions')
    const storedFirst = nested.get(first.id)
    assert.exists(storedFirst)
    storedFirst.set('__definition_digest', 'first-digest')
    storedFirst.set('__future_cmp_register', 'first-private')
    storedOuter.set(
      'definitions',
      new Y.Map<unknown>([
        ['subgraphs', nested.clone()],
        ['subgraph_order', [first.id, second.id]],
      ]),
    )
    const follower = new Y.Doc()
    Y.applyUpdate(follower, Y.encodeStateAsUpdate(doc))
    const before = Y.encodeStateAsUpdate(follower)

    expect(readSubgraphDefinitions(follower).definitions).toEqual([outer])
    expect(readSubgraphDefinitionIds(follower)).toEqual([
      outer.id,
      first.id,
      second.id,
    ])
    expect(Y.encodeStateAsUpdate(follower)).toEqual(before)
  })

  it('projects top-level and nested definition ids without reading bodies', () => {
    const inner = createTestSubgraphData({ nodes: [interiorNode(1)] })
    const outer = createTestSubgraphData({
      nodes: [interiorNode(2, inner.id)],
      definitions: { subgraphs: [inner] },
    })

    expect(readSubgraphDefinitionIds(seed(outer))).toEqual([outer.id, inner.id])
  })

  it('normalizes shared-text definition ids like the full reader', () => {
    const definition = createTestSubgraphData()
    const doc = seed(definition)
    const stored = storedDefinition(doc, definition.id)
    const id = new Y.Text()
    stored.set('id', id)
    id.insert(0, definition.id)

    expect(readSubgraphDefinitionIds(doc)).toEqual([definition.id])
  })

  it('ignores inherited definition ids like the full reader', () => {
    const inheritedId = '00000000-0000-4000-8000-000000000099'
    const definition = createTestSubgraphData()
    const doc = seed(definition)
    const stored = storedDefinition(doc, definition.id)
    const inherited = Object.setPrototypeOf({}, { id: inheritedId })
    stored.set('definitions', { subgraphs: [inherited] })

    expect(readSubgraphDefinitionIds(doc)).toEqual([definition.id])
  })

  it('scans deeply nested definition ids without recursive stack growth', () => {
    const depth = 12_000
    const definition = createTestSubgraphData()
    const doc = seed(definition)
    const stored = storedDefinition(doc, definition.id)
    stored.set('definitions', {
      subgraphs: [nestedDefinitionChain(depth)],
    })

    const ids = readSubgraphDefinitionIds(doc)

    expect(ids).toHaveLength(depth + 2)
    expect(ids[0]).toBe(definition.id)
    expect(ids[1]).toBe('nested-0')
    expect(ids.at(-1)).toBe(`nested-${depth}`)
  })

  it('skips definition and node entries that are not records', () => {
    const definition = createTestSubgraphData({
      nodes: [interiorNode(1)],
    })
    const doc = seed(definition)
    doc.transact(() => {
      const definitions = doc.getMap<unknown>('definitions')
      definitions.set('not-a-definition', 'nope')
      const stored = storedDefinition(doc, definition.id)
      const nodes = stored.get('nodes')
      assert.instanceOf(nodes, Y.Map)
      nodes.set('99', 'nope')
      const order = stored.get('node_order')
      if (!Array.isArray(order)) throw new Error('Missing node order')
      stored.set('node_order', [...order, '99'])
    })

    const projected = readSubgraphDefinitions(doc).definitions

    expect(projected).toHaveLength(1)
    expect(projected[0]?.nodes?.map((node) => node.id)).toEqual([1])
  })

  it.for<[string, (definition: Y.Map<unknown>) => void]>([
    ['inputs', (stored) => stored.set('inputs', 'invalid')],
    [
      'input entry',
      (stored) => {
        const inputs = new Y.Array<unknown>()
        stored.set('inputs', inputs)
        inputs.push([null])
      },
    ],
    ['nodes', (stored) => stored.set('nodes', 'invalid')],
    ['links', (stored) => stored.set('links', 'invalid')],
    ['definitions', (stored) => stored.set('definitions', 'invalid')],
    [
      'nested map definition',
      (stored) => {
        const definitions = new Y.Map<unknown>()
        const subgraphs = new Y.Map<unknown>()
        stored.set('definitions', definitions)
        definitions.set('subgraphs', subgraphs)
        definitions.set('subgraph_order', ['invalid'])
        subgraphs.set('invalid', null)
      },
    ],
    [
      'nested definition',
      (stored) => {
        const definitions = new Y.Map<unknown>()
        const subgraphs = new Y.Array<unknown>()
        stored.set('definitions', definitions)
        definitions.set('subgraphs', subgraphs)
        subgraphs.push([null])
      },
    ],
  ])(
    'returns a definition with invalid %s as malformed',
    ([_label, mutate]) => {
      const definition = createTestSubgraphData()
      const doc = seed(definition)
      const stored = storedDefinition(doc, definition.id)
      mutate(stored)

      expect(readSubgraphDefinitions(doc)).toEqual({
        definitions: [],
        malformed: [{ id: definition.id, issues: expect.any(String) }],
      })
    },
  )

  describe('tuple-form definition links', () => {
    function withStoredLinks(
      definition: ExportedSubgraph,
      links: Array<[string, unknown]>,
    ): Y.Doc {
      const doc = seed(definition)
      doc.transact(() => {
        const stored = storedDefinition(doc, definition.id)
        const map = new Y.Map<unknown>()
        for (const [id, link] of links) map.set(id, link)
        stored.set('links', map)
        stored.set(
          'link_order',
          links.map(([id]) => id),
        )
      })
      return doc
    }

    it('reads a stored tuple link as the object form', () => {
      const definition = createTestSubgraphData({
        nodes: [interiorNode(1), interiorNode(2)],
      })
      const doc = withStoredLinks(definition, [['7', [7, 1, 0, 2, 0, 'IMAGE']]])

      const { definitions, malformed } = readSubgraphDefinitions(doc)

      expect(malformed).toEqual([])
      expect(definitions[0]?.links).toEqual([interiorLink(7, 1, 2)])
    })

    it('reads tuple and object links side by side in mint order', () => {
      const definition = createTestSubgraphData({
        nodes: [interiorNode(1), interiorNode(2)],
      })
      const doc = withStoredLinks(definition, [
        ['8', interiorLink(8, 2, 1)],
        ['7', [7, 1, 0, 2, 0, 'IMAGE']],
      ])

      const { definitions, malformed } = readSubgraphDefinitions(doc)

      expect(malformed).toEqual([])
      expect(definitions[0]?.links).toEqual([
        interiorLink(8, 2, 1),
        interiorLink(7, 1, 2),
      ])
    })

    it('reads tuple links inside a nested definition', () => {
      const inner = createTestSubgraphData({
        nodes: [interiorNode(1), interiorNode(2)],
      })
      const outer = createTestSubgraphData({
        nodes: [interiorNode(3, inner.id)],
      })
      const doc = seed(outer)
      doc.transact(() => {
        storedDefinition(doc, outer.id).set('definitions', {
          subgraphs: [{ ...inner, links: [[7, 1, 0, 2, 0, 'IMAGE']] }],
        })
      })

      const { definitions, malformed } = readSubgraphDefinitions(doc)

      expect(malformed).toEqual([])
      expect(definitions[0]?.definitions?.subgraphs?.[0]?.links).toEqual([
        interiorLink(7, 1, 2),
      ])
    })

    it.for<[string, unknown[]]>([
      ['too short', [7, 1, 0]],
      ['missing its type', [7, 1, 0, 2, 0]],
      ['carrying a non-numeric slot', [7, 1, 'out', 2, 0, 'IMAGE']],
      ['too long', [7, 1, 0, 2, 0, 'IMAGE', 'extra']],
    ])('still reports a link array %s as malformed', ([, link]) => {
      const definition = createTestSubgraphData()
      const doc = withStoredLinks(definition, [['7', link]])

      expect(readSubgraphDefinitions(doc)).toEqual({
        definitions: [],
        malformed: [{ id: definition.id, issues: expect.any(String) }],
      })
    })
  })

  it('reads a node named twice in the order register once', () => {
    const definition = createTestSubgraphData({
      nodes: [interiorNode(1), interiorNode(2)],
      links: [interiorLink(5, 1, 2)],
    })
    const doc = seed(definition)
    const stored = storedDefinition(doc, definition.id)
    stored.set('node_order', ['2', '1', '2', '1'])
    stored.set('link_order', ['5', '5'])

    const [projected] = readSubgraphDefinitions(doc).definitions

    expect(projected.nodes?.map((node) => node.id)).toEqual([2, 1])
    expect(projected.links?.map((link) => link.id)).toEqual([5])
  })

  it('skips a node whose widgets entry is not a map, as the package does', () => {
    const definition = createTestSubgraphData({
      nodes: [interiorNode(1), interiorNode(2)],
    })
    const doc = seed(definition)
    doc.transact(() => {
      storedNode(storedDefinition(doc, definition.id), 1).set('widgets', 'nope')
    })

    const [projected] = readSubgraphDefinitions(doc).definitions

    expect(projected.nodes?.map((node) => node.id)).toEqual([2])
  })

  it('reads shared types the package never mints instead of throwing', () => {
    // Nothing in this reader may throw: it runs as a bare argument inside the
    // follower's frame reconcile, so one unreadable value would stall every
    // node on the canvas. `structuredClone` throws on any Y type; a doc host
    // folding in a raw update can put any of them into a value slot.
    const definition = createTestSubgraphData({
      nodes: [interiorNode(1)],
    })
    const doc = seed(definition)
    doc.transact(() => {
      const stored = storedDefinition(doc, definition.id)
      const node = storedNode(stored, 1)
      const text = new Y.Text()
      node.set('title', text)
      text.insert(0, 'from text')
      const fragment = new Y.XmlFragment()
      stored.set('extra', fragment)
      fragment.insert(0, [new Y.XmlText('markup')])
      stored.set('sub', new Y.Doc())
    })

    const [projected] = readSubgraphDefinitions(doc).definitions

    expect(projected.nodes?.[0]?.title).toBe('from text')
    expect(projected.extra).toBe('markup')
    expect(projected).toHaveProperty('sub', {})
  })

  it('drops a `__proto__` key instead of assigning through it', () => {
    const definition = createTestSubgraphData({
      nodes: [interiorNode(1)],
    })
    const doc = seed(definition)
    doc.transact(() => {
      const stored = storedDefinition(doc, definition.id)
      stored.set('__proto__', { polluted: true })
      const node = storedNode(stored, 1)
      node.set('__proto__', { polluted: true })
    })

    const [projected] = readSubgraphDefinitions(doc).definitions

    expect(Object.getPrototypeOf(projected)).toBe(Object.prototype)
    expect(Object.getPrototypeOf(projected.nodes?.[0])).toBe(Object.prototype)
    expect(projected).not.toHaveProperty('polluted')
    expect(projected.nodes?.[0]).not.toHaveProperty('polluted')
    expect(Object.keys(projected)).not.toContain('__proto__')
    expect(Object.keys(projected.nodes?.[0] ?? {})).not.toContain('__proto__')
  })
})

function seedHosts(hostCount: number) {
  const definition = createTestSubgraphData({
    nodes: [
      interiorNode(1),
      interiorNode(2, 'dummy', {
        inputs: [{ name: 'image', type: 'IMAGE', link: 5 }],
      }),
    ],
    links: [interiorLink(5, 1, 2)],
  })
  const hosts: WorkflowNode[] = Array.from(
    { length: hostCount },
    (_, index) => ({ id: 10 + index, type: definition.id }),
  )
  const doc = mint(
    { nodes: hosts, links: [], definitions: { subgraphs: [definition] } },
    CATALOG,
  )
  return { definition, doc }
}

function outcomesOf(result: ReturnType<typeof applyOps>) {
  return result.outcomes.map((outcome) => outcome.outcome)
}

describe('docRoutesInteriorThroughHost', () => {
  it('routes through the sole legacy host, and the applier accepts that route', () => {
    const { definition, doc } = seedHosts(1)

    expect(
      docRoutesInteriorThroughHost(doc, '10', definition.id, '2', ['5']),
    ).toBe(true)

    const result = applyOps(
      doc,
      [
        {
          op: 'delete_node',
          path: ['10'],
          node_id: 2,
          removed_links: [5],
          op_id: 'a'.repeat(32),
          actor: 'human:test:tab',
          base_version: 1,
          stamp: [1, 'human:test:tab'],
        },
      ],
      CATALOG,
    )

    expect(outcomesOf(result)).toEqual(['applied'])
    expect([
      ...(readSubgraphInteriorTypes(doc).get(definition.id)?.keys() ?? []),
    ]).toEqual(['1'])
  })

  it('refuses a definition instantiated more than once', () => {
    const { definition, doc } = seedHosts(2)

    expect(docRoutesInteriorThroughHost(doc, '10', definition.id, '2')).toBe(
      false,
    )
  })

  it('refuses a host the document does not hold as that definition', () => {
    const { definition, doc } = seedHosts(1)

    expect(docRoutesInteriorThroughHost(doc, '11', definition.id, '2')).toBe(
      false,
    )
    expect(
      docRoutesInteriorThroughHost(doc, '10', 'another-definition', '2'),
    ).toBe(false)
  })

  it('counts a node typed by the definition name as another instance', () => {
    const { definition, doc } = seedHosts(1)
    const named = new Y.Map<unknown>()
    named.set('id', 20)
    named.set('type', definition.name)
    doc.getMap<unknown>('nodes').set('20', named)

    expect(docRoutesInteriorThroughHost(doc, '10', definition.id, '2')).toBe(
      false,
    )
  })

  it('refuses an interior node the document does not hold under that id', () => {
    const { definition, doc } = seedHosts(1)

    expect(docRoutesInteriorThroughHost(doc, '10', definition.id, '7')).toBe(
      false,
    )
  })

  it('refuses an interior id that a root node also uses', () => {
    const { definition, doc } = seedHosts(1)
    const clash = new Y.Map<unknown>()
    clash.set('id', 2)
    clash.set('type', 'dummy')
    doc.getMap<unknown>('nodes').set('2', clash)

    expect(docRoutesInteriorThroughHost(doc, '10', definition.id, '2')).toBe(
      false,
    )
  })

  it('refuses a document with a non-map root entry the applier cannot count', () => {
    const { definition, doc } = seedHosts(1)
    doc.getMap<unknown>('nodes').set('30', 'not-a-node')

    expect(docRoutesInteriorThroughHost(doc, '10', definition.id, '2')).toBe(
      false,
    )
  })

  it('routes a delete naming a link id the document never received, and the applier accepts it', () => {
    const { definition, doc } = seedHosts(1)

    expect(
      docRoutesInteriorThroughHost(doc, '10', definition.id, '2', ['5', '9']),
    ).toBe(true)

    const result = applyOps(
      doc,
      [
        {
          op: 'delete_node',
          path: ['10'],
          node_id: 2,
          removed_links: [5, 9],
          op_id: 'c'.repeat(32),
          actor: 'human:test:tab',
          base_version: 1,
          stamp: [1, 'human:test:tab'],
        },
      ],
      CATALOG,
    )

    expect(outcomesOf(result)).toEqual(['applied'])
  })

  it('refuses a link id another definition holds', () => {
    const { definition } = seedHosts(1)
    const other = createTestSubgraphData({
      nodes: [interiorNode(3), interiorNode(4)],
      links: [interiorLink(9, 3, 4)],
    })
    const doc = mint(
      {
        nodes: [{ id: 10, type: definition.id }],
        links: [],
        definitions: { subgraphs: [definition, other] },
      },
      CATALOG,
    )

    expect(
      docRoutesInteriorThroughHost(doc, '10', definition.id, '2', ['9']),
    ).toBe(false)
  })

  it('refuses an interior link id that a root link also uses', () => {
    const { definition, doc } = seedHosts(1)
    doc.getMap<unknown>('links').set('5', new Y.Map<unknown>())

    expect(
      docRoutesInteriorThroughHost(doc, '10', definition.id, '2', ['5']),
    ).toBe(false)
  })

  it('refuses a host with a non-legacy incarnation', () => {
    const { definition, doc } = seedHosts(1)
    const host = doc.getMap<unknown>('nodes').get('10')
    assert.instanceOf(host, Y.Map)
    host.set(NODE_INCARNATION_KEY, 'life-2')

    expect(docRoutesInteriorThroughHost(doc, '10', definition.id, '2')).toBe(
      false,
    )
  })
})

describe('docAddsInteriorThroughHost', () => {
  it('adds through the sole legacy host, and the applier accepts that route', () => {
    const { definition, doc } = seedHosts(1)

    expect(
      docAddsInteriorThroughHost(doc, {
        hostId: '10',
        definitionId: definition.id,
        interiorNodeId: '7',
      }),
    ).toBe(true)

    const result = applyOps(
      doc,
      [
        {
          op: 'add_node',
          path: ['10'],
          node_id: 7,
          class_type: 'dummy',
          pos: [0, 0],
          node: { id: 7, type: 'dummy', pos: [0, 0], inputs: [], outputs: [] },
          op_id: 'b'.repeat(32),
          actor: 'human:test:tab',
          base_version: 1,
          stamp: [1, 'human:test:tab'],
        },
      ],
      CATALOG,
    )

    expect(outcomesOf(result)).toEqual(['applied'])
    expect([
      ...(readSubgraphInteriorTypes(doc).get(definition.id)?.keys() ?? []),
    ]).toEqual(['1', '2', '7'])
    expect(doc.getMap<unknown>('nodes').has('7')).toBe(false)
  })

  it('refuses a definition instantiated more than once', () => {
    const { definition, doc } = seedHosts(2)

    expect(
      docAddsInteriorThroughHost(doc, {
        hostId: '10',
        definitionId: definition.id,
        interiorNodeId: '7',
      }),
    ).toBe(false)
  })

  it('refuses a host the document does not hold as that definition', () => {
    const { definition, doc } = seedHosts(1)

    expect(
      docAddsInteriorThroughHost(doc, {
        hostId: '11',
        definitionId: definition.id,
        interiorNodeId: '7',
      }),
    ).toBe(false)
    expect(
      docAddsInteriorThroughHost(doc, {
        hostId: '10',
        definitionId: 'another-definition',
        interiorNodeId: '7',
      }),
    ).toBe(false)
  })

  it('refuses an id the definition already holds', () => {
    const { definition, doc } = seedHosts(1)

    expect(
      docAddsInteriorThroughHost(doc, {
        hostId: '10',
        definitionId: definition.id,
        interiorNodeId: '2',
      }),
    ).toBe(false)
  })

  it('refuses an id a root node already uses', () => {
    const { definition, doc } = seedHosts(1)

    expect(
      docAddsInteriorThroughHost(doc, {
        hostId: '10',
        definitionId: definition.id,
        interiorNodeId: '10',
      }),
    ).toBe(false)
  })

  it('refuses an id another definition already holds', () => {
    const { definition, doc } = seedHosts(1)
    const other = createTestSubgraphData({ nodes: [interiorNode(7)] })
    const withOther = mint(
      {
        nodes: [{ id: 10, type: definition.id }],
        links: [],
        definitions: { subgraphs: [definition, other] },
      },
      CATALOG,
    )

    expect(
      docAddsInteriorThroughHost(doc, {
        hostId: '10',
        definitionId: definition.id,
        interiorNodeId: '7',
      }),
    ).toBe(true)
    expect(
      docAddsInteriorThroughHost(withOther, {
        hostId: '10',
        definitionId: definition.id,
        interiorNodeId: '7',
      }),
    ).toBe(false)
  })

  it('refuses a host with a non-legacy incarnation', () => {
    const { definition, doc } = seedHosts(1)
    const host = doc.getMap<unknown>('nodes').get('10')
    assert.instanceOf(host, Y.Map)
    host.set(NODE_INCARNATION_KEY, 'life-2')

    expect(
      docAddsInteriorThroughHost(doc, {
        hostId: '10',
        definitionId: definition.id,
        interiorNodeId: '7',
      }),
    ).toBe(false)
  })
})

describe('interior node reads', () => {
  it('reads an interior node and its input names from its definition only', () => {
    const { definition, doc } = seedHosts(1)

    expect(docHoldsInteriorNode(doc, definition.id, '2')).toBe(true)
    expect(docHoldsInteriorNode(doc, definition.id, '10')).toBe(false)
    expect(docHoldsInteriorNode(doc, 'another-definition', '2')).toBe(false)
    expect(readInteriorInputNames(doc, definition.id, '2')).toEqual(['image'])
    expect(readInteriorInputNames(doc, definition.id, '1')).toEqual([])
    expect(readInteriorInputNames(doc, definition.id, '7')).toBeNull()
  })

  it('tells an input fed from the subgraph input node from one fed by an interior node', () => {
    const definition = createTestSubgraphData({
      nodes: [
        interiorNode(1),
        interiorNode(2, 'dummy', {
          inputs: [
            { name: 'image', type: 'IMAGE', link: 5 },
            { name: 'mask', type: 'IMAGE', link: 6 },
          ],
        }),
      ],
      links: [
        interiorLink(5, 1, 2),
        { ...interiorLink(6, -10, 2), target_slot: 1 },
      ],
    })
    const doc = mint(
      {
        nodes: [{ id: 10, type: definition.id }],
        links: [],
        definitions: { subgraphs: [definition] },
      },
      CATALOG,
    )

    expect(docFeedsInteriorInputFromIo(doc, definition.id, '2', 1)).toBe(true)
    expect(docFeedsInteriorInputFromIo(doc, definition.id, '2', 0)).toBe(false)
    expect(docFeedsInteriorInputFromIo(doc, 'another-definition', '2', 1)).toBe(
      false,
    )
  })

  it('accepts an interior connect routed through the sole host at the document slot', () => {
    const { definition, doc } = seedHosts(1)
    const stamp = (n: number) => ({
      actor: 'human:test:tab',
      base_version: 1,
      stamp: [n, 'human:test:tab'] as [number, string],
    })

    const result = applyOps(
      doc,
      [
        {
          op: 'add_node',
          path: ['10'],
          node_id: 7,
          class_type: 'dummy',
          pos: [0, 0],
          node: {
            id: 7,
            type: 'dummy',
            pos: [0, 0],
            inputs: [],
            outputs: [{ name: 'image', type: 'IMAGE', links: [] }],
          },
          op_id: 'd'.repeat(32),
          ...stamp(1),
        },
        {
          op: 'connect',
          path: ['10'],
          link_id: 8,
          from_node: 7,
          from_slot: 0,
          to_node: 2,
          to_slot: 0,
          link_type: 'IMAGE',
          op_id: 'e'.repeat(32),
          ...stamp(2),
        },
      ],
      CATALOG,
    )

    expect(outcomesOf(result)).toEqual(['applied', 'applied'])
    const links = storedDefinition(doc, definition.id).get('links')
    assert.instanceOf(links, Y.Map)
    expect(links.get('8')).toEqual(
      expect.objectContaining({ origin_id: 7, target_id: 2, target_slot: 0 }),
    )
    expect(doc.getMap<unknown>('links').has('8')).toBe(false)
  })
})

describe('readInteriorNodeStamps', () => {
  it.for([
    { label: 'the latest first', order: ['60', '61'] },
    { label: 'the latest last', order: ['61', '60'] },
  ])(
    'keeps the latest stamp across instance paths visited with $label',
    ({ order: [first, second] }) => {
      const doc = new Y.Doc()
      const instance = (id: string) => {
        const node = new Y.Map<unknown>()
        nodesMap(doc).set(id, node)
        node.set('type', 'definition-e')
      }
      instance('60')
      instance('61')
      const stamps = doc.getMap<unknown>('__stamps')
      const key = (path: string) => JSON.stringify(['node', [path], '50'])
      stamps.set(key(first), [0, 'peer', 'old'])
      stamps.set(key(second), [0, 'peer', 'old'])
      stamps.set(key('60'), [40, 'peer', 'op-60'])
      stamps.set(key('61'), [20, 'peer', 'op-61'])
      expect(
        readInteriorNodeStamps(doc).get('definition-e')?.get('50'),
      ).toEqual([40, 'peer', 'op-60'])
    },
  )

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26122#discussion_r5065264207
  const stampDoc = (
    order: readonly string[],
    stampFor: Record<string, unknown>,
  ) => {
    const doc = new Y.Doc()
    for (const id of ['60', '61']) {
      const node = new Y.Map<unknown>()
      nodesMap(doc).set(id, node)
      node.set('type', 'definition-e')
    }
    const stamps = doc.getMap<unknown>('__stamps')
    for (const path of order)
      stamps.set(JSON.stringify(['node', [path], '50']), stampFor[path])
    return doc
  }
  const reopened = (doc: Y.Doc) => {
    const copy = new Y.Doc()
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc))
    return copy
  }
  const picked = (doc: Y.Doc) =>
    readInteriorNodeStamps(doc).get('definition-e')?.get('50')
  const OLDER: unknown = [20, 'peer', 'op-61']
  const orders = [
    { label: 'the malformed path first', order: ['60', '61'] },
    { label: 'the malformed path last', order: ['61', '60'] },
  ]

  it.for(
    [
      { counter: 'fractional', stamp: [40.5, 'peer', 'op-60'] },
      { counter: 'negative', stamp: [-40, 'peer', 'op-60'] },
      { counter: 'unsafe', stamp: [2 ** 60, 'peer', 'op-60'] },
      { counter: 'NaN', stamp: [Number.NaN, 'peer', 'op-60'] },
      { counter: 'string', stamp: ['40', 'peer', 'op-60'] },
    ].flatMap((malformed) =>
      orders.map((order) => ({ ...malformed, ...order })),
    ),
  )(
    'keeps an older well-formed stamp over a newer $counter counter visited with $label',
    ({ stamp, order }) => {
      const doc = stampDoc(order, { '60': stamp, '61': OLDER })
      expect(picked(doc)).toEqual(OLDER)
      expect(picked(reopened(doc))).toEqual(OLDER)
    },
  )

  it('picks the same of two malformed stamps in either visit order', () => {
    const stampFor = { '60': [40.5, 'peer', 'a'], '61': [-1, 'peer', 'b'] }
    const [first, second] = orders.map(({ order }) =>
      picked(stampDoc(order, stampFor)),
    )
    expect(first).toEqual(second)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26122#discussion_r5065264203
  it.for([
    {
      label: 'whose root instance is gone',
      change: (doc: Y.Doc) => nodesMap(doc).delete('60'),
    },
    {
      label: 'written before its root instance was added again',
      change: (doc: Y.Doc) =>
        doc
          .getMap<unknown>('__stamps')
          .set(JSON.stringify(['node', '60']), [45, 'peer', 'readd-60']),
    },
  ])('keeps apart a stamp $label', ({ change }) => {
    const doc = stampDoc(['60', '61'], {
      '60': [40, 'peer', 'op-60'],
      '61': OLDER,
    })
    change(doc)
    const entries = readInteriorNodeStampEntries(doc)
    expect(entries.byDefinition.get('definition-e')?.get('50')?.stamp).toEqual(
      OLDER,
    )
    expect(entries.unattributed.get('50')?.stamp).toEqual([40, 'peer', 'op-60'])
  })

  it('attributes a stamp written in the batch that added its root instance', () => {
    const doc = stampDoc(['60', '61'], {
      '60': [40, 'peer', 'op-60'],
      '61': OLDER,
    })
    doc
      .getMap<unknown>('__stamps')
      .set(JSON.stringify(['node', '60']), [40, 'peer', 'add-60'])
    expect(picked(doc)).toEqual([40, 'peer', 'op-60'])
  })
})

describe('resolveBoundaryInput', () => {
  const first = { id: 'a', name: 'value', type: 'INT' }
  const second = { ...first, id: 'b' }
  const resolve = ({
    doc,
    definitionId,
    index,
    slots,
  }: {
    doc: Y.Doc
    definitionId: string
    index: number
    slots: readonly { id: string | undefined; name: string; type: unknown }[]
  }) =>
    resolveBoundaryInput({
      declarations: readBoundaryDeclarations(doc),
      definitionId,
      index,
      slots,
    })

  function nestedInputs(inputs: unknown[]) {
    const inner = createTestSubgraphData()
    const outer = createTestSubgraphData({
      definitions: { subgraphs: [inner] },
    })
    const doc = seed(outer)
    const definitions = storedDefinition(doc, outer.id).get('definitions')
    assert.instanceOf(definitions, Y.Map)
    const subgraphs = definitions.get('subgraphs')
    assert.instanceOf(subgraphs, Y.Map)
    const nested = subgraphs.get(inner.id)
    assert.instanceOf(nested, Y.Map)
    nested.set('inputs', inputs)
    return { doc, inner, outer, nested }
  }

  it('finds the second nested input after reorder and refuses its surviving sibling', () => {
    const { doc, inner } = nestedInputs([first, second])
    expect(
      resolve({
        doc,
        definitionId: inner.id,
        index: 1,
        slots: [second, first],
      }),
    ).toBe(second)
    expect(
      resolve({ doc, definitionId: inner.id, index: 1, slots: [first] }),
    ).toBeUndefined()
    expect(
      resolve({
        doc,
        definitionId: inner.id,
        index: 1,
        slots: [{ ...second, type: 'STRING' }, first],
      }),
    ).toBeUndefined()
  })

  it('keeps empty names distinct from missing declarations and rejects ambiguous replacements', () => {
    const definition = createTestSubgraphData()
    const doc = seed(definition)
    const empty = { ...first, name: '' }
    storedDefinition(doc, definition.id).set('inputs', [{}, empty, second])
    expect(
      resolve({ doc, definitionId: definition.id, index: 0, slots: [empty] }),
    ).toBeUndefined()
    expect(
      resolve({ doc, definitionId: definition.id, index: 1, slots: [empty] }),
    ).toBe(empty)
    expect(
      resolve({ doc, definitionId: definition.id, index: 3, slots: [empty] }),
    ).toBeUndefined()
    const fresh = [
      { ...first, id: 'c' },
      { ...first, id: 'd' },
    ]
    expect(
      resolve({ doc, definitionId: definition.id, index: 2, slots: fresh }),
    ).toBeUndefined()
    expect(
      resolve({
        doc,
        definitionId: definition.id,
        index: 2,
        slots: [first, fresh[0]],
      }),
    ).toBe(fresh[0])
  })

  it('never lets a live input owned by another declaration take a name fallback', () => {
    const definition = createTestSubgraphData()
    const doc = seed(definition)
    const x = { id: 'a', name: 'x', type: 'INT' }
    const y = { id: 'b', name: 'y', type: 'INT' }
    storedDefinition(doc, definition.id).set('inputs', [x, y])
    const renamed = { ...x, name: 'y' }
    expect(
      resolve({ doc, definitionId: definition.id, index: 0, slots: [renamed] }),
    ).toBe(renamed)
    expect(
      resolve({ doc, definitionId: definition.id, index: 1, slots: [renamed] }),
    ).toBeUndefined()
    const recreated = { id: 'c', name: 'y', type: 'INT' }
    expect(
      resolve({
        doc,
        definitionId: definition.id,
        index: 1,
        slots: [renamed, recreated],
      }),
    ).toBe(recreated)
  })

  it('restores an old workflow whose declarations carry no IDs by unique name', () => {
    const definition = createTestSubgraphData()
    const doc = seed(definition)
    storedDefinition(doc, definition.id).set('inputs', [
      { name: 'x', type: 'INT' },
      { name: 'y', type: 'INT' },
    ])
    const live = [
      { id: undefined, name: 'x', type: 'INT' },
      { id: undefined, name: 'y', type: 'INT' },
    ]
    expect(
      resolve({ doc, definitionId: definition.id, index: 1, slots: live }),
    ).toBe(live[1])
    expect(
      resolve({
        doc,
        definitionId: definition.id,
        index: 0,
        slots: [live[1], live[0]],
      }),
    ).toBe(live[0])
  })

  it('refuses a name fallback when two declarations share the name', () => {
    const definition = createTestSubgraphData()
    const doc = seed(definition)
    storedDefinition(doc, definition.id).set('inputs', [first, second])
    const fresh = { ...first, id: 'c' }
    expect(
      resolve({ doc, definitionId: definition.id, index: 0, slots: [fresh] }),
    ).toBeUndefined()
    expect(
      resolve({ doc, definitionId: definition.id, index: 1, slots: [fresh] }),
    ).toBeUndefined()
  })

  it('refuses a declaration whose ID another declaration repeats', () => {
    const definition = createTestSubgraphData()
    const doc = seed(definition)
    const x = { id: 'a', name: 'x', type: 'INT' }
    storedDefinition(doc, definition.id).set('inputs', [x, { ...x, name: 'y' }])
    expect(
      resolve({ doc, definitionId: definition.id, index: 0, slots: [x] }),
    ).toBeUndefined()
  })

  it('reads definition and declaration fields stored as shared types', () => {
    const definition = createTestSubgraphData()
    const doc = seed(definition)
    const stored = storedDefinition(doc, definition.id)
    const declaration = new Y.Map<unknown>()
    const inputs = new Y.Array<unknown>()
    doc.transact(() => {
      stored.set('id', new Y.Text(definition.id))
      inputs.push([declaration])
      stored.set('inputs', inputs)
      declaration.set('id', new Y.Text('a'))
      declaration.set('name', new Y.Text('value'))
      declaration.set('type', new Y.Text('INT'))
    })
    expect(
      resolve({ doc, definitionId: definition.id, index: 0, slots: [first] }),
    ).toBe(first)
    const renamed = { ...first, id: 'c' }
    expect(
      resolve({ doc, definitionId: definition.id, index: 0, slots: [renamed] }),
    ).toBe(renamed)
  })

  it('accepts any live type for a sparse declaration without one', () => {
    const definition = createTestSubgraphData()
    const doc = seed(definition)
    storedDefinition(doc, definition.id).set('inputs', [
      { id: 'a', name: 'value' },
    ])
    const live = { ...first, type: 'STRING' }
    expect(
      resolve({ doc, definitionId: definition.id, index: 0, slots: [live] }),
    ).toBe(live)
    expect(
      resolve({
        doc,
        definitionId: definition.id,
        index: 0,
        slots: [{ ...live, id: 'c' }],
      }),
    ).toEqual({
      ...live,
      id: 'c',
    })
    storedDefinition(doc, definition.id).set('inputs', [
      { id: 'a', name: 'value', type: 7 },
    ])
    expect(
      resolve({ doc, definitionId: definition.id, index: 0, slots: [live] }),
    ).toBeUndefined()
  })

  it('resolves a nested definition carried twice only while both copies agree', () => {
    const { doc, inner } = nestedInputs([first, second])
    doc.getMap<unknown>('definitions').set('not-a-definition', 'opaque')
    const topLevel = new Y.Map<unknown>()
    doc.transact(() => {
      doc.getMap<unknown>('definitions').set(`${inner.id}-copy`, topLevel)
      topLevel.set('id', inner.id)
      topLevel.set('inputs', [first, second])
    })
    expect(
      resolve({ doc, definitionId: inner.id, index: 1, slots: [second] }),
    ).toBe(second)
    topLevel.set('inputs', [second, first])
    expect(
      resolve({ doc, definitionId: inner.id, index: 1, slots: [second] }),
    ).toBeUndefined()
  })

  it('compares duplicated definition copies whose types JSON cannot encode', () => {
    const odd = { ...first, type: 1n }
    const { doc, inner } = nestedInputs([odd])
    const topLevel = new Y.Map<unknown>()
    doc.transact(() => {
      doc.getMap<unknown>('definitions').set(`${inner.id}-copy`, topLevel)
      topLevel.set('id', inner.id)
      topLevel.set('inputs', [odd])
    })
    expect(
      resolve({ doc, definitionId: inner.id, index: 0, slots: [first] }),
    ).toBeUndefined()
  })
})

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26122#discussion_r5065264206
describe('DocHistory.presenceEndingWrite', () => {
  const ACTOR = 'human:test:tab'
  const envelope = (opId: string, counter = 9) => ({
    op_id: opId.repeat(32),
    actor: ACTOR,
    base_version: counter,
    stamp: [counter, ACTOR] as [number, string],
  })
  const remove = (opId: string) => ({
    op: 'delete_node' as const,
    node_id: 50,
    removed_links: [],
    ...envelope(opId),
  })
  const add = (id: number, opId: string, counter = 9) => ({
    op: 'add_node' as const,
    node_id: id,
    class_type: 'dummy',
    pos: [0, 0],
    node: { id, type: 'dummy', pos: [0, 0], widgets_values: [] },
    ...envelope(opId, counter),
  })
  const KEY = JSON.stringify(['node', '50'])
  const read = (doc: Y.Doc) => {
    const last = doc.getMap<unknown>('__stamps')._map.get(KEY)?.id
    const added = nodesMap(doc)._map.get('60')?.id
    const ended = new DocHistory(doc).presenceEndingWrite(
      nodesMap(doc),
      '50',
      [KEY],
      last,
    )
    return { last, added, ended }
  }

  // The node is added by an op that is not the document's first, which is
  // what lets the history tell that op from the mint.
  const added50 = () => {
    const doc = mint({ nodes: [], links: [] }, CATALOG)
    applyOps(doc, [add(70, '7', 1)], CATALOG)
    applyOps(doc, [add(50, '5', 2)], CATALOG)
    return doc
  }

  it.for([
    {
      label: 'a later',
      ids: ['1', '2', '3'],
      repeat: 'no-op',
      lastAfterAdd: true,
    },
    {
      label: 'an earlier',
      ids: ['2', '3', '1'],
      repeat: 'lww-dropped',
      lastAfterAdd: false,
    },
  ])(
    'places a deletion repeated with $label op id where the first one ran',
    ({ ids: [first, middle, again], repeat, lastAfterAdd }) => {
      const doc = added50()
      const prior = Y.encodeStateAsUpdate(doc)
      const vector = Y.encodeStateVector(doc)
      const result = applyOps(
        doc,
        [remove(first), add(60, middle), remove(again)],
        CATALOG,
      )
      expect(outcomesOf(result)).toEqual(['applied', 'applied', repeat])
      const { last, added, ended } = read(doc)
      assert(last && added && ended)
      expect(ended.clock).toBeLessThan(added.clock)
      expect(last.clock > added.clock).toBe(lastAfterAdd)
      const batch = Y.encodeStateAsUpdate(doc, vector)
      // A replica gets the batch before or after the history, or twice.
      const replicas = [
        [Y.encodeStateAsUpdate(doc)],
        [prior, batch],
        [batch, prior],
        [prior, batch, batch, prior],
      ].map((updates) => {
        const copy = new Y.Doc()
        updates.forEach((update) => Y.applyUpdate(copy, update))
        return read(copy)
      })
      expect(replicas).toEqual(replicas.map(() => read(doc)))
      const replayed = applyOps(
        doc,
        [remove(first), add(60, middle), remove(again)],
        CATALOG,
      )
      expect(outcomesOf(replayed)).toEqual(['no-op', 'no-op', 'no-op'])
      expect(read(doc)).toEqual({ last, added, ended })
    },
  )

  it("does not take an addition's own stamp for the deletion", () => {
    const doc = added50()
    applyOps(doc, [add(60, '2'), remove('3')], CATALOG)
    const { added, ended } = read(doc)
    assert(added && ended)
    expect(ended.clock).toBeGreaterThan(added.clock)
  })

  it('takes the first op for the deletion of a minted node when nothing deletes it later', () => {
    const doc = mint({ nodes: [{ id: 50, type: 'dummy' }], links: [] }, CATALOG)
    applyOps(doc, [remove('1'), add(60, '2')], CATALOG)
    const { added, ended } = read(doc)
    assert(added && ended)
    expect(ended.clock).toBeLessThan(added.clock)
  })

  it('cannot tell a minted node deleted twice from one the first op added', () => {
    const doc = mint({ nodes: [{ id: 50, type: 'dummy' }], links: [] }, CATALOG)
    applyOps(doc, [remove('1'), add(60, '2'), remove('3')], CATALOG)
    expect(read(doc).ended).toBeUndefined()
  })
})

describe('readInteriorNodeStamps', () => {
  function stampedTwoInstances(
    first: [number, string, string],
    second: [number, string, string],
  ): Y.Doc {
    const doc = new Y.Doc()
    doc.transact(() => {
      for (const host of ['1', '2'])
        nodesMap(doc).set(host, new Y.Map<unknown>([['type', 'definition']]))
      const stamps = doc.getMap<unknown>('__stamps')
      stamps.set(JSON.stringify(['node', ['1'], '5']), first)
      stamps.set(JSON.stringify(['node', ['2'], '5']), second)
    })
    return doc
  }

  it.for([
    { order: 'latest first', first: 40, second: 20 },
    { order: 'latest last', first: 20, second: 40 },
  ])(
    'keeps the latest stamp across instance paths ($order)',
    ({ first, second }) => {
      const doc = stampedTwoInstances(
        [first, 'actor', `op-${first}`],
        [second, 'actor', `op-${second}`],
      )
      expect(readInteriorNodeStamps(doc).get('definition')?.get('5')).toEqual([
        40,
        'actor',
        'op-40',
      ])
    },
  )

  it.for([-1, 1.5, Number.NaN])(
    'does not let an out-of-domain counter %s shadow a valid stamp',
    (counter) => {
      const doc = stampedTwoInstances(
        [counter, 'actor', 'op-bad'],
        [20, 'actor', 'op-20'],
      )
      expect(readInteriorNodeStamps(doc).get('definition')?.get('5')).toEqual([
        20,
        'actor',
        'op-20',
      ])
    },
  )
})
