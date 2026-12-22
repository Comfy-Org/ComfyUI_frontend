import { describe, expect, it } from 'vitest'

import { describeTopologyError, validateLinkTopology } from './linkTopology'
import type { TopologyError, WorkflowGraph } from './linkTopology'

function createValidGraph(): WorkflowGraph {
  return {
    nodes: [
      { id: 1, outputs: [{ links: [7] }] },
      { id: 2, inputs: [{ link: 7 }] }
    ],
    links: [[7, 1, 0, 2, 0, '*']]
  }
}

describe('validateLinkTopology', () => {
  it('accepts a consistent graph without mutating it', () => {
    const graph = createValidGraph()
    const before = structuredClone(graph)
    expect(validateLinkTopology(graph)).toEqual([])
    expect(graph).toEqual(before)
  })

  it('reports inconsistent endpoints', () => {
    const graph = createValidGraph()
    graph.nodes![0].outputs![0].links = []
    graph.nodes![1].inputs![0].link = 8

    expect(validateLinkTopology(graph).map(({ kind }) => kind)).toEqual([
      'origin-link-not-listed',
      'target-link-mismatch'
    ])
  })

  it('validates nested subgraph definitions with their own node namespace', () => {
    const graph: WorkflowGraph = {
      ...createValidGraph(),
      definitions: {
        subgraphs: [
          {
            id: 'nested-id',
            name: 'Nested workflow',
            nodes: [{ id: 'inside', outputs: [{}] }],
            links: [[11, 'inside', 0, 'missing', 0]]
          }
        ]
      }
    }

    expect(validateLinkTopology(graph)).toMatchObject([
      {
        kind: 'missing-target-node',
        link: { graphPath: ['root', 'Nested workflow (nested-id)'], linkId: 11 }
      }
    ])
  })

  it('supports object-form links', () => {
    const validGraph = createValidGraph()
    const graph: WorkflowGraph = {
      nodes: validGraph.nodes,
      links: [
        {
          id: 7,
          origin_id: 1,
          origin_slot: 0,
          target_id: 2,
          target_slot: 0
        }
      ]
    }
    expect(validateLinkTopology(graph)).toEqual([])
  })

  it('reports missing endpoints in object-form links', () => {
    const graph = createValidGraph()
    graph.links = [
      {
        id: 7,
        origin_id: 'missing',
        origin_slot: 0,
        target_id: 2,
        target_slot: 0
      }
    ]

    expect(validateLinkTopology(graph).map(({ kind }) => kind)).toEqual([
      'missing-origin-node'
    ])
  })

  it('reports an origin slot outside the source node bounds', () => {
    const graph = createValidGraph()
    graph.links = [[7, 1, 1, 2, 0]]

    expect(validateLinkTopology(graph).map(({ kind }) => kind)).toEqual([
      'origin-slot-out-of-bounds'
    ])
  })

  it('reports a target slot outside the destination node bounds', () => {
    const graph = createValidGraph()
    graph.links = [[7, 1, 0, 2, 1]]

    expect(validateLinkTopology(graph).map(({ kind }) => kind)).toEqual([
      'target-slot-out-of-bounds'
    ])
  })

  it('reports a negative origin slot', () => {
    const graph = createValidGraph()
    graph.links = [[7, 1, -1, 2, 0]]

    expect(validateLinkTopology(graph).map(({ kind }) => kind)).toEqual([
      'origin-slot-out-of-bounds'
    ])
  })

  it('reports a negative target slot', () => {
    const graph = createValidGraph()
    graph.links = [[7, 1, 0, 2, -1]]

    expect(validateLinkTopology(graph).map(({ kind }) => kind)).toEqual([
      'target-slot-out-of-bounds'
    ])
  })

  it('reports both slots when origin and target are out of bounds', () => {
    const graph = createValidGraph()
    graph.links = [[7, 1, 5, 2, 5]]

    expect(validateLinkTopology(graph).map(({ kind }) => kind)).toEqual([
      'origin-slot-out-of-bounds',
      'target-slot-out-of-bounds'
    ])
  })

  it('ignores null link entries', () => {
    const graph = createValidGraph()
    graph.links = [null, ...graph.links!]

    expect(validateLinkTopology(graph)).toEqual([])
  })

  it.for([
    ['string endpoint for numeric node id', [7, '1', 0, '2', 0]],
    ['numeric endpoint for string node id', [7, 1, 0, 2, 0]]
  ] as const)('matches node ids across forms: %s', ([_name, link]) => {
    const graph: WorkflowGraph = {
      nodes:
        link[1] === '1'
          ? [
              { id: 1, outputs: [{ links: [7] }] },
              { id: 2, inputs: [{ link: 7 }] }
            ]
          : [
              { id: '1', outputs: [{ links: [7] }] },
              { id: '2', inputs: [{ link: 7 }] }
            ],
      links: [link]
    }

    expect(validateLinkTopology(graph)).toEqual([])
  })

  it.for<[string, WorkflowGraph]>([
    ['an empty graph', {}],
    ['links without nodes', { links: [[7, 1, 0, 2, 0]] }],
    [
      'connected nodes without inputs or outputs',
      { nodes: [{ id: 1 }, { id: 2 }], links: [[7, 1, 0, 2, 0]] }
    ]
  ])('does not throw on sparse graph: %s', ([_name, graph]) => {
    expect(() => validateLinkTopology(graph)).not.toThrow()
  })

  it('reports sparse graphs as errors rather than valid', () => {
    expect(
      validateLinkTopology({ links: [[7, 1, 0, 2, 0]] }).map((e) => e.kind)
    ).toEqual(['missing-origin-node', 'missing-target-node'])
    expect(
      validateLinkTopology({
        nodes: [{ id: 1 }, { id: 2 }],
        links: [[7, 1, 0, 2, 0]]
      }).map((e) => e.kind)
    ).toEqual(['origin-slot-out-of-bounds', 'target-slot-out-of-bounds'])
    expect(validateLinkTopology({})).toEqual([])
  })

  it('includes the subgraph id in the path of same-named sibling subgraphs', () => {
    const subgraph = (id: string): WorkflowGraph => ({
      id,
      name: 'Same name',
      nodes: [{ id: 1, outputs: [{}] }],
      links: [[3, 1, 0, 9, 0]]
    })
    const graph: WorkflowGraph = {
      definitions: { subgraphs: [subgraph('a'), subgraph('b')] }
    }

    expect(
      validateLinkTopology(graph).map(({ link }) => link.graphPath)
    ).toEqual([
      ['root', 'Same name (a)'],
      ['root', 'Same name (b)']
    ])
  })

  it('reports the full path through nested subgraphs with unnamed and id-less children', () => {
    const bad: WorkflowGraph['links'] = [[3, 1, 0, 9, 0]]
    const graph: WorkflowGraph = {
      definitions: {
        subgraphs: [
          {
            id: 'outer',
            name: 'Outer',
            definitions: {
              subgraphs: [
                {
                  id: 'child-id',
                  nodes: [{ id: 1, outputs: [{}] }],
                  links: bad
                },
                { nodes: [{ id: 1, outputs: [{}] }], links: bad }
              ]
            }
          }
        ]
      }
    }

    expect(
      validateLinkTopology(graph).map(({ link }) => link.graphPath)
    ).toEqual([
      ['root', 'Outer (outer)', 'child-id'],
      ['root', 'Outer (outer)', 'subgraph[1]']
    ])
  })
})

describe('describeTopologyError', () => {
  const link = {
    graphPath: ['root', 'Sub (s1)'],
    linkId: 7,
    originId: 1,
    originSlot: 0,
    targetId: 'b',
    targetSlot: 2
  }
  const prefix = 'root > Sub (s1): link 7 (1:0 -> b:2)'

  it.for<[TopologyError, string]>([
    [
      { kind: 'missing-origin-node', link },
      `${prefix} references a missing origin node`
    ],
    [
      { kind: 'missing-target-node', link },
      `${prefix} references a missing target node`
    ],
    [
      { kind: 'origin-slot-out-of-bounds', link, slotCount: 3 },
      `${prefix} uses an origin slot outside 3 output(s)`
    ],
    [
      { kind: 'target-slot-out-of-bounds', link, slotCount: 4 },
      `${prefix} uses a target slot outside 4 input(s)`
    ],
    [
      { kind: 'origin-link-not-listed', link },
      `${prefix} is absent from the origin output`
    ],
    [
      { kind: 'target-link-mismatch', link, actualLink: 9 },
      `${prefix} does not match target input link 9`
    ],
    [
      { kind: 'target-link-mismatch', link, actualLink: null },
      `${prefix} does not match target input link null`
    ]
  ])('formats %o', ([error, expected]) => {
    expect(describeTopologyError(error)).toBe(expected)
  })
})
