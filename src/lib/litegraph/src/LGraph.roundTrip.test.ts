import { fromAny } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, test } from 'vitest'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { ISerialisedGraph } from '@/lib/litegraph/src/litegraph'

import floatingLink from './__fixtures__/assets/floatingLink.json' with { type: 'json' }
import linkedNodes from './__fixtures__/assets/linkedNodes.json' with { type: 'json' }
import reroutesComplex from './__fixtures__/assets/reroutesComplex.json' with { type: 'json' }

const FIXTURE_NODE_TYPES = {
  VAEDecode: {
    inputs: [
      ['samples', 'LATENT'],
      ['vae', 'VAE'],
    ],
    outputs: [['IMAGE', 'IMAGE']],
    widgets: [],
  },
  SaveImage: {
    inputs: [['images', 'IMAGE']],
    outputs: [],
    widgets: [['filename_prefix', 'ComfyUI']],
  },
  InvertMask: {
    inputs: [['mask', 'MASK']],
    outputs: [['MASK', 'MASK']],
    widgets: [],
  },
} as const satisfies Record<
  string,
  {
    inputs: readonly (readonly [string, string])[]
    outputs: readonly (readonly [string, string])[]
    widgets: readonly (readonly [string, string])[]
  }
>

beforeEach(() => {
  for (const [type, shape] of Object.entries(FIXTURE_NODE_TYPES)) {
    class FixtureNode extends LGraphNode {
      constructor(title?: string) {
        super(title ?? type)
        this.serialize_widgets = true
        for (const [name, slotType] of shape.inputs)
          this.addInput(name, slotType)
        for (const [name, slotType] of shape.outputs)
          this.addOutput(name, slotType)
        for (const [name, value] of shape.widgets)
          this.addWidget('text', name, value, () => {})
      }
    }
    LiteGraph.registerNodeType(type, FixtureNode)
  }
})

interface RoundTripFixture {
  name: string
  graph: ISerialisedGraph
}

const fixtures: RoundTripFixture[] = [
  {
    name: 'linked nodes',
    graph: fromAny<ISerialisedGraph, unknown>(linkedNodes),
  },
  {
    name: 'floating link',
    graph: fromAny<ISerialisedGraph, unknown>(floatingLink),
  },
  {
    name: 'complex reroutes',
    graph: fromAny<ISerialisedGraph, unknown>(reroutesComplex),
  },
]

function roundTrip(source: ISerialisedGraph) {
  const loaded = new LGraph(structuredClone(source))
  expect(
    loaded.nodes.filter((n) => n.has_errors),
    'an unregistered node type makes serialize echo its input, so no node assertion could fail',
  ).toEqual([])
  const serialized = loaded.serialize()
  loaded.clear()
  return serialized
}

function nodeKeys(graph: Pick<ISerialisedGraph, 'nodes'>) {
  return graph.nodes
    .map((node) =>
      JSON.stringify({
        id: node.id,
        type: node.type,
        inputs: (node.inputs ?? []).map((i) => [
          i.name,
          i.type,
          i.link ?? null,
        ]),
        outputs: (node.outputs ?? []).map((o) => [
          o.name,
          o.type,
          [...(o.links ?? [])].sort(ascending),
        ]),
        widgets_values: node.widgets_values?.length
          ? node.widgets_values
          : null,
      }),
    )
    .sort()
}

function ascending(a: number | string, b: number | string) {
  return String(a).localeCompare(String(b), undefined, { numeric: true })
}

function rerouteKeys(graph: Pick<ISerialisedGraph, 'extra'>) {
  return (graph.extra?.reroutes ?? [])
    .map((reroute) =>
      JSON.stringify({
        id: reroute.id,
        parentId: reroute.parentId ?? null,
        pos: reroute.pos,
        linkIds: [...reroute.linkIds].sort(ascending),
        floating: reroute.floating ?? null,
      }),
    )
    .sort()
}

function linkExtensionKeys(graph: Pick<ISerialisedGraph, 'extra'>) {
  return (graph.extra?.linkExtensions ?? [])
    .map((ext) =>
      JSON.stringify({ id: ext.id, parentId: ext.parentId ?? null }),
    )
    .sort()
}

function expectPreserved<T>(before: T[], after: T[]) {
  expect(
    before.length,
    'an empty fixture collection would pass whether or not the code works',
  ).toBeGreaterThan(0)
  expect(after).toEqual(before)
}

function linkKeys(graph: Pick<ISerialisedGraph, 'links'>) {
  return graph.links.map((link) => JSON.stringify(link)).sort()
}

function floatingLinkKeys(graph: Pick<ISerialisedGraph, 'floatingLinks'>) {
  return [...(graph.floatingLinks ?? [])].sort((a, b) => ascending(a.id, b.id))
}

function groupKeys(graph: Pick<ISerialisedGraph, 'groups'>) {
  return graph.groups
    .map(({ id, title, bounding }) => JSON.stringify({ id, title, bounding }))
    .sort()
}

function addGroupsToGrouplessFixture(
  graph: ISerialisedGraph,
): ISerialisedGraph {
  return {
    ...structuredClone(graph),
    groups: [
      { id: 1, title: 'first', bounding: [0, 0, 140, 90] },
      { id: 2, title: 'second', bounding: [200, 40, 180, 120] },
    ],
  }
}

describe('LGraph round trip preserves the input', () => {
  for (const { name, graph } of fixtures) {
    describe(name, () => {
      test('keeps every node, whole', () => {
        const before = nodeKeys(graph)
        const after = nodeKeys(roundTrip(graph))

        expectPreserved(before, after)
      })

      test.skipIf(linkKeys(graph).length === 0)(
        'keeps every link, with its endpoints',
        () => {
          expectPreserved(linkKeys(graph), linkKeys(roundTrip(graph)))
        },
      )

      test.skipIf(floatingLinkKeys(graph).length === 0)(
        'keeps every floating link, with its endpoints',
        () => {
          expectPreserved(
            floatingLinkKeys(graph),
            floatingLinkKeys(roundTrip(graph)),
          )
        },
      )

      test.skipIf(rerouteKeys(graph).length === 0)(
        'keeps every reroute, with its parent, position and links',
        () => {
          expectPreserved(rerouteKeys(graph), rerouteKeys(roundTrip(graph)))
        },
      )

      test.skipIf(
        linkExtensionKeys(graph).length === 0 ||
          rerouteKeys(graph).length === 0,
      )(
        'keeps the reroute-to-link association, which schema 0.4 rebuilds into extra.linkExtensions rather than the link',
        () => {
          expectPreserved(
            linkExtensionKeys(graph),
            linkExtensionKeys(roundTrip(graph)),
          )
        },
      )

      test('does not mutate the workflow it was given', () => {
        const untouched = structuredClone(graph)
        const subject = structuredClone(graph)

        new LGraph(subject).serialize()

        expect(subject).toStrictEqual(untouched)
      })

      test('is stable when saved twice', () => {
        const once = roundTrip(graph)
        const twice = new LGraph(structuredClone(once)).serialize()

        expect(twice).toEqual(once)
      })

      test('keeps every group, by identity and bounds', () => {
        const grouped = addGroupsToGrouplessFixture(graph)

        expectPreserved(groupKeys(grouped), groupKeys(roundTrip(grouped)))
      })
    })
  }
})
