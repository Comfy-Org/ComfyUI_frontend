import { describe, expect, it } from 'vitest'

import { describeTopologyError, validateLinkTopology } from './linkTopology'
import type { TopologyError, WorkflowGraph } from './linkTopology'

function createValidGraph(): WorkflowGraph {
  return {
    nodes: [
      { id: 1, outputs: [{ links: [7] }] },
      { id: 2, inputs: [{ link: 7 }] },
    ],
    links: [[7, 1, 0, 2, 0, '*']],
  }
}

function errorKinds(graph: WorkflowGraph): TopologyError['kind'][] {
  return validateLinkTopology(graph).map(toKind)
}

function toKind({ kind }: TopologyError): TopologyError['kind'] {
  return kind
}

function toGraphPath({ link }: TopologyError): readonly string[] {
  return link.graphPath
}

function createSubgraph(id: string): WorkflowGraph {
  return {
    id,
    name: 'Same name',
    nodes: [{ id: 1, outputs: [{}] }],
    links: [[3, 1, 0, 9, 0]],
  }
}

describe('validateLinkTopology', () => {
  it('accepts a consistent graph without mutating it', () => {
    const graph = createValidGraph()
    const before = structuredClone(graph)
    expect(validateLinkTopology(graph)).toEqual([])
    expect(graph).toEqual(before)
  })

  it('reports inconsistent endpoints without repairing them', () => {
    const graph: WorkflowGraph = {
      nodes: [
        { id: 1, outputs: [{ links: [] }] },
        { id: 2, inputs: [{ link: 8 }] },
      ],
      links: [[7, 1, 0, 2, 0, '*']],
    }
    const before = structuredClone(graph)

    expect(validateLinkTopology(graph)).toMatchObject([
      { kind: 'origin-link-not-listed' },
      { kind: 'target-link-mismatch', actualLink: 8 },
    ])
    expect(graph).toEqual(before)
  })

  it('resolves subgraph link endpoints in the subgraph namespace only', () => {
    const graph: WorkflowGraph = {
      nodes: [{ id: 2, inputs: [{ link: 11 }] }],
      definitions: {
        subgraphs: [
          {
            id: 'nested-id',
            name: 'Nested workflow',
            nodes: [{ id: 'inside', outputs: [{ links: [11] }] }],
            links: [[11, 'inside', 0, 2, 0]],
          },
        ],
      },
    }

    expect(validateLinkTopology(graph)).toMatchObject([
      {
        kind: 'missing-target-node',
        link: {
          graphPath: ['root', 'Nested workflow (nested-id)'],
          linkId: 11,
        },
      },
    ])
  })

  it('resolves virtual subgraph input and output endpoints', () => {
    const graph: WorkflowGraph = {
      definitions: {
        subgraphs: [
          {
            id: 'sg',
            inputs: [{ linkIds: [1] }],
            outputs: [{ linkIds: [2] }],
            nodes: [
              { id: 5, inputs: [{ link: 1 }], outputs: [{ links: [2] }] },
            ],
            links: [
              [1, -10, 0, 5, 0],
              [2, 5, 0, -20, 0],
            ],
          },
        ],
      },
    }

    expect(validateLinkTopology(graph)).toEqual([])
  })

  it('checks virtual subgraph endpoints against the subgraph slots', () => {
    const graph: WorkflowGraph = {
      definitions: {
        subgraphs: [
          {
            id: 'sg',
            inputs: [{}],
            outputs: [{}],
            nodes: [
              { id: 5, inputs: [{ link: 1 }], outputs: [{ links: [2] }] },
            ],
            links: [
              [1, -10, 3, 5, 0],
              [2, 5, 0, -20, 2],
            ],
          },
        ],
      },
    }

    expect(validateLinkTopology(graph)).toMatchObject([
      { kind: 'origin-slot-out-of-bounds', slotCount: 1 },
      { kind: 'target-slot-out-of-bounds', slotCount: 1 },
    ])
  })

  it('prefers the virtual input endpoint over a regular node with the same id', () => {
    const graph: WorkflowGraph = {
      definitions: {
        subgraphs: [
          {
            id: 'sg',
            inputs: [],
            nodes: [
              { id: -10, outputs: [{ links: [1] }] },
              { id: 5, inputs: [{ link: 1 }] },
            ],
            links: [[1, -10, 0, 5, 0]],
          },
        ],
      },
    }

    expect(validateLinkTopology(graph)).toMatchObject([
      { kind: 'origin-slot-out-of-bounds', slotCount: 0 },
    ])
  })

  it('does not treat -10 or -20 as virtual endpoints at the root graph', () => {
    const graph: WorkflowGraph = {
      nodes: [{ id: 5, inputs: [{ link: 1 }] }],
      links: [[1, -10, 0, 5, 0]],
    }

    expect(errorKinds(graph)).toEqual(['missing-origin-node'])
  })

  it('supports object-form links on distinct nonzero slots', () => {
    const graph: WorkflowGraph = {
      nodes: [
        { id: 1, outputs: [{}, { links: [7] }] },
        { id: 2, inputs: [{}, {}, { link: 7 }] },
      ],
      links: [
        {
          id: 7,
          origin_id: 1,
          origin_slot: 1,
          target_id: 2,
          target_slot: 2,
        },
      ],
    }
    expect(validateLinkTopology(graph)).toEqual([])
  })

  it('reports missing endpoints in object-form links', () => {
    const graph: WorkflowGraph = {
      ...createValidGraph(),
      links: [
        {
          id: 7,
          origin_id: 'missing',
          origin_slot: 0,
          target_id: 2,
          target_slot: 0,
        },
      ],
    }

    expect(errorKinds(graph)).toEqual(['missing-origin-node'])
  })

  it.for<
    [
      string,
      number,
      number,
      { kind: TopologyError['kind']; slotCount: number }[],
    ]
  >([
    [
      'upper origin bound',
      2,
      0,
      [{ kind: 'origin-slot-out-of-bounds', slotCount: 2 }],
    ],
    [
      'upper target bound',
      0,
      3,
      [{ kind: 'target-slot-out-of-bounds', slotCount: 3 }],
    ],
    [
      'negative origin',
      -1,
      0,
      [{ kind: 'origin-slot-out-of-bounds', slotCount: 2 }],
    ],
    [
      'negative target',
      0,
      -1,
      [{ kind: 'target-slot-out-of-bounds', slotCount: 3 }],
    ],
    [
      'both slots',
      5,
      5,
      [
        { kind: 'origin-slot-out-of-bounds', slotCount: 2 },
        { kind: 'target-slot-out-of-bounds', slotCount: 3 },
      ],
    ],
  ])('reports slot bounds: %s', ([_name, originSlot, targetSlot, expected]) => {
    const graph: WorkflowGraph = {
      nodes: [
        { id: 1, outputs: [{ links: [7] }, {}] },
        { id: 2, inputs: [{ link: 7 }, {}, {}] },
      ],
      links: [[7, 1, originSlot, 2, targetSlot]],
    }

    expect(validateLinkTopology(graph)).toMatchObject(expected)
  })

  it('ignores null link entries', () => {
    const graph = createValidGraph()
    graph.links = [null, ...graph.links!]

    expect(validateLinkTopology(graph)).toEqual([])
  })

  it.for<[string, WorkflowGraph]>([
    [
      'string endpoint for numeric node id',
      {
        nodes: [
          { id: 1, outputs: [{ links: [7] }] },
          { id: 2, inputs: [{ link: 7 }] },
        ],
        links: [[7, '1', 0, '2', 0]],
      },
    ],
    [
      'numeric endpoint for string node id',
      {
        nodes: [
          { id: '1', outputs: [{ links: [7] }] },
          { id: '2', inputs: [{ link: 7 }] },
        ],
        links: [[7, 1, 0, 2, 0]],
      },
    ],
  ])('matches node ids across forms: %s', ([_name, graph]) => {
    expect(validateLinkTopology(graph)).toEqual([])
  })

  it.for<[string, WorkflowGraph, string[]]>([
    ['an empty graph', {}, []],
    [
      'links without nodes',
      { links: [[7, 1, 0, 2, 0]] },
      ['missing-origin-node', 'missing-target-node'],
    ],
    [
      'connected nodes without inputs or outputs',
      { nodes: [{ id: 1 }, { id: 2 }], links: [[7, 1, 0, 2, 0]] },
      ['origin-slot-out-of-bounds', 'target-slot-out-of-bounds'],
    ],
  ])('handles sparse graph: %s', ([_name, graph, kinds]) => {
    expect(errorKinds(graph)).toEqual(kinds)
  })

  it('includes the subgraph id in the path of same-named sibling subgraphs', () => {
    const graph: WorkflowGraph = {
      definitions: { subgraphs: [createSubgraph('a'), createSubgraph('b')] },
    }

    expect(validateLinkTopology(graph).map(toGraphPath)).toEqual([
      ['root', 'Same name (a)'],
      ['root', 'Same name (b)'],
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
                  links: bad,
                },
                { nodes: [{ id: 1, outputs: [{}] }], links: bad },
              ],
            },
          },
        ],
      },
    }

    expect(validateLinkTopology(graph).map(toGraphPath)).toEqual([
      ['root', 'Outer (outer)', 'child-id'],
      ['root', 'Outer (outer)', 'subgraph[1]'],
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
    targetSlot: 2,
  }
  const prefix = 'root > Sub (s1): link 7 (1:0 -> b:2)'

  it.for<[TopologyError, string]>([
    [
      { kind: 'missing-origin-node', link },
      `${prefix} references a missing origin node`,
    ],
    [
      { kind: 'missing-target-node', link },
      `${prefix} references a missing target node`,
    ],
    [
      { kind: 'origin-slot-out-of-bounds', link, slotCount: 3 },
      `${prefix} uses an origin slot outside 3 output(s)`,
    ],
    [
      { kind: 'target-slot-out-of-bounds', link, slotCount: 4 },
      `${prefix} uses a target slot outside 4 input(s)`,
    ],
    [
      { kind: 'origin-link-not-listed', link },
      `${prefix} is absent from the origin output`,
    ],
    [
      { kind: 'target-link-mismatch', link, actualLink: 9 },
      `${prefix} does not match target input link 9`,
    ],
    [
      { kind: 'target-link-mismatch', link, actualLink: null },
      `${prefix} does not match target input link null`,
    ],
  ])('formats %o', ([error, expected]) => {
    expect(describeTopologyError(error)).toBe(expected)
  })
})
