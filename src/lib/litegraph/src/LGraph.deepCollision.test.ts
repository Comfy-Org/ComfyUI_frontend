import { beforeEach, describe, expect, it } from 'vitest'

import { parseProxyWidgets } from '@/core/schemas/promotionSchema'
import type {
  ExportedSubgraph,
  ISerialisedGroup,
  ISerialisedGraph,
  ISerialisedNode,
  SerialisableGraph,
  SerialisableLLink,
  SerialisableReroute,
} from '@comfyorg/graph-model/serialisation'
import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { Subgraph } from '@/lib/litegraph/src/litegraph'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { registerTestSubgraphNodeTypes } from './subgraph/__fixtures__/subgraphHelpers'

const ROOT_ID = 'cc000000-0000-4000-8000-000000000000'
const DEF_A = '11111111-1111-4111-8111-111111111111'
const DEF_B = '22222222-2222-4222-8222-222222222222'
const DEF_C = '33333333-3333-4333-8333-333333333333'

const COLLIDING_NODE_IDS = [7, 8]
const COLLIDING_ENTITY_ID = 1

class DummyNode extends LGraphNode {
  constructor() {
    super('dummy')
    this.addInput('in', 'number')
    this.addOutput('out', 'number')
    this.addWidget('number', 'seed', 0, () => {})
    this.addWidget('string', 'prompt', '', () => {})
  }
}

function sourceNode(scope: string): ISerialisedNode {
  return {
    id: 7,
    type: 'dummy',
    title: `${scope}#7`,
    pos: [0, 0],
    size: [100, 60],
    flags: {},
    order: 0,
    mode: 0,
    inputs: [{ name: 'in', type: 'number', link: null }],
    outputs: [{ name: 'out', type: 'number', links: [COLLIDING_ENTITY_ID] }],
    properties: {},
  }
}

function targetNode(scope: string): ISerialisedNode {
  return {
    id: 8,
    type: 'dummy',
    title: `${scope}#8`,
    pos: [300, 0],
    size: [100, 60],
    flags: {},
    order: 1,
    mode: 0,
    inputs: [{ name: 'in', type: 'number', link: COLLIDING_ENTITY_ID }],
    outputs: [{ name: 'out', type: 'number', links: [] }],
    properties: {},
  }
}

function instanceNode(
  id: number,
  definitionId: string,
  scope: string,
): ISerialisedNode {
  return {
    id,
    type: definitionId,
    title: `${scope}#${id}`,
    pos: [600, 0],
    size: [200, 100],
    flags: {},
    order: 2,
    mode: 0,
    properties: { proxyWidgets: [['7', 'seed']] },
  }
}

function collidingLink(): SerialisableLLink {
  return {
    id: COLLIDING_ENTITY_ID,
    origin_id: 7,
    origin_slot: 0,
    target_id: 8,
    target_slot: 0,
    type: 'number',
    parentId: COLLIDING_ENTITY_ID,
  }
}

function collidingReroute(): SerialisableReroute {
  return {
    id: COLLIDING_ENTITY_ID,
    pos: [200, 30],
    linkIds: [COLLIDING_ENTITY_ID],
  }
}

function collidingGroup(scope: string): ISerialisedGroup {
  return {
    id: COLLIDING_ENTITY_ID,
    title: `${scope} group`,
    bounding: [0, 0, 800, 200],
    color: '#3f789e',
    flags: {},
  }
}

function definition(
  id: string,
  scope: string,
  nestedDefinitionId?: string,
): ExportedSubgraph {
  const nodes = [sourceNode(scope), targetNode(scope)]
  if (nestedDefinitionId) {
    nodes.push(instanceNode(9, nestedDefinitionId, scope))
  }

  return {
    id,
    version: 1,
    revision: 0,
    state: {
      lastNodeId: 9,
      lastLinkId: COLLIDING_ENTITY_ID,
      lastGroupId: COLLIDING_ENTITY_ID,
      lastRerouteId: COLLIDING_ENTITY_ID,
    },
    name: scope,
    config: {},
    inputNode: { id: SUBGRAPH_INPUT_ID, bounding: [10, 100, 150, 126] },
    outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [900, 100, 140, 126] },
    inputs: [],
    outputs: [],
    widgets: [{ id: 7, name: 'seed' }],
    nodes,
    links: [collidingLink()],
    reroutes: [collidingReroute()],
    groups: [collidingGroup(scope)],
    extra: {},
  }
}

function collidingWorkflow(): SerialisableGraph {
  return {
    id: ROOT_ID,
    version: 1,
    revision: 0,
    state: {
      lastNodeId: 103,
      lastLinkId: COLLIDING_ENTITY_ID,
      lastGroupId: COLLIDING_ENTITY_ID,
      lastRerouteId: COLLIDING_ENTITY_ID,
    },
    nodes: [
      sourceNode('root'),
      targetNode('root'),
      instanceNode(101, DEF_A, 'root'),
      instanceNode(102, DEF_A, 'root'),
      instanceNode(103, DEF_B, 'root'),
    ],
    links: [collidingLink()],
    reroutes: [collidingReroute()],
    groups: [collidingGroup('root')],
    definitions: {
      subgraphs: [
        definition(DEF_A, 'A', DEF_C),
        definition(DEF_B, 'B', DEF_C),
        definition(DEF_C, 'C'),
      ],
    },
    extra: {},
  }
}

function load(data: SerialisableGraph | ISerialisedGraph): LGraph {
  const graph = new LGraph()
  registerTestSubgraphNodeTypes(graph)
  graph.configure(data)
  return graph
}

function reloadAsOnlyLiveClaimantOfRootId(
  previous: LGraph,
  data: ISerialisedGraph,
): LGraph {
  previous.clear()
  return load(structuredClone(data))
}

function configureColliding(): LGraph {
  return load(collidingWorkflow())
}

function scopesOf(graph: LGraph): { name: string; graph: LGraph | Subgraph }[] {
  return [
    { name: 'root', graph },
    { name: 'A', graph: graph.subgraphs.get(DEF_A)! },
    { name: 'B', graph: graph.subgraphs.get(DEF_B)! },
    { name: 'C', graph: graph.subgraphs.get(DEF_C)! },
  ]
}

beforeEach(() => {
  LiteGraph.registerNodeType('dummy', DummyNode)
})

describe('LGraph.configure with simultaneous cross-scope ID collisions', () => {
  it('gives every node a globally unique id across root and all three definitions', () => {
    const graph = configureColliding()
    const scopes = scopesOf(graph)

    const allIds = scopes.flatMap((scope) =>
      scope.graph.nodes.map((node) => node.id),
    )
    expect(allIds).toHaveLength(13)
    expect(new Set(allIds).size).toBe(allIds.length)

    const rootIds = graph.nodes.map((node) => Number(node.id))
    expect(
      rootIds,
      'root keeps the ids it declared; only the definitions are reminted',
    ).toEqual(expect.arrayContaining(COLLIDING_NODE_IDS))

    for (const definitionId of [DEF_A, DEF_B, DEF_C]) {
      const definitionIds = graph.subgraphs
        .get(definitionId)!
        .nodes.map((node) => Number(node.id))
      for (const claimed of COLLIDING_NODE_IDS) {
        expect(definitionIds).not.toContain(claimed)
      }
    }
  })

  it('repoints links, promoted widgets and proxyWidgets at the entity each collided id became', () => {
    const graph = configureColliding()

    for (const { name, graph: scope } of scopesOf(graph)) {
      const links = [...scope.links.values()]
      expect(links).toHaveLength(1)

      const [link] = links
      expect(scope.getNodeById(link.origin_id)?.title).toBe(`${name}#7`)
      expect(scope.getNodeById(link.target_id)?.title).toBe(`${name}#8`)
    }

    for (const definitionId of [DEF_A, DEF_B, DEF_C]) {
      const subgraph = graph.subgraphs.get(definitionId)!
      const [promoted] = subgraph.widgets
      expect(subgraph.getNodeById(toNodeId(promoted.id))?.title).toBe(
        `${subgraph.name}#7`,
      )
    }

    for (const host of graph.nodes) {
      const definitionId = host.type
      const subgraph = graph.subgraphs.get(definitionId)
      if (!subgraph) continue

      const proxyWidgets = parseProxyWidgets(host.properties.proxyWidgets)
      expect(proxyWidgets).toHaveLength(1)
      for (const entry of proxyWidgets) {
        expect(
          subgraph.getNodeById(toNodeId(entry[0]))?.title,
          "host proxyWidgets follow their own definition's remap, not another definition's",
        ).toBe(`${subgraph.name}#7`)
      }
    }
  })

  it('remints link, reroute and group ids so no id collides across scopes, because all scopes share the root graph store', () => {
    const graph = configureColliding()
    const scopes = scopesOf(graph)

    const linkIds = scopes.map(({ graph: scope }) => [...scope.links.keys()])
    const rerouteIds = scopes.map(({ graph: scope }) => [
      ...scope.reroutes.keys(),
    ])
    const groupIds = scopes.map(({ graph: scope }) =>
      scope.groups.map((group) => group.id),
    )

    for (const ids of [...linkIds, ...rerouteIds, ...groupIds]) {
      expect(ids).toHaveLength(1)
    }
    expect(new Set(linkIds.flat()).size).toBe(scopes.length)
    expect(new Set(rerouteIds.flat()).size).toBe(scopes.length)
    expect(new Set(groupIds.flat()).size).toBe(scopes.length)

    for (const { graph: scope } of scopes) {
      const [linkId] = [...scope.links.keys()]
      const [rerouteId] = [...scope.reroutes.keys()]
      const reroute = scope.reroutes.get(rerouteId)!
      expect(
        [...reroute.linkIds],
        "reroute stays attached to its own scope's link instead of being dropped as broken",
      ).toEqual([linkId])
    }
  })

  it('normalisation is value-idempotent: the second save reproduces every id, reference and entity of the first', () => {
    const graph = configureColliding()
    const first = graph.serialize()
    const second = reloadAsOnlyLiveClaimantOfRootId(graph, first).serialize()

    expect(second).toEqual(first)
  })

  it('normalisation is NOT byte-stable on the first re-save: root `extra` key order flips, then settles', () => {
    const graph1 = configureColliding()
    const first = graph1.serialize()
    const graph2 = reloadAsOnlyLiveClaimantOfRootId(graph1, first)
    const second = graph2.serialize()
    const third = reloadAsOnlyLiveClaimantOfRootId(graph2, second).serialize()

    expect(JSON.stringify(second)).not.toEqual(JSON.stringify(first))

    expect(first.extra).toBeDefined()
    expect(second.extra).toBeDefined()
    expect(Object.keys(first.extra ?? {})).toEqual([
      'linkExtensions',
      'reroutes',
    ])
    expect(
      Object.keys(second.extra ?? {}),
      'configure deletes extra.linkExtensions, so serialize re-appends it after extra.reroutes',
    ).toEqual(['reroutes', 'linkExtensions'])

    const withoutExtra = (data: ISerialisedGraph) =>
      JSON.stringify({ ...data, extra: {} })
    expect(withoutExtra(second)).toEqual(withoutExtra(first))

    expect(JSON.stringify(third), 'the second save is a fixed point').toEqual(
      JSON.stringify(second),
    )
  })
})
