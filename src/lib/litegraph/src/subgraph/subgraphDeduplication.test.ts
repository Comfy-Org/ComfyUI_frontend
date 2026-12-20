import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import { assert, describe, expect, it } from 'vitest'

import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { toRerouteId } from '@comfyorg/graph-model/rerouteId'
import { AGENT_RESERVED_BIT } from '@/lib/litegraph/src/idAllocation'
import { isUuidShapedSubgraphId } from '@/schemas/subgraphIdSchema'

import type { LGraphState } from '@/lib/litegraph/src/LGraph'
import type {
  ExportedSubgraph,
  ISerialisedGroup,
  ISerialisedNode,
  SerialisableLLink,
  SerialisableReroute,
} from '@comfyorg/graph-model/serialisation'

import {
  deduplicateSubgraphGroupIds,
  deduplicateSubgraphLinkIds,
  deduplicateSubgraphNodeIds,
  deduplicateSubgraphRerouteIds,
  normalizeSubgraphDefinitionIds,
  normalizeSubgraphDefinitions,
  topologicalSortSubgraphs,
} from './subgraphDeduplication'

type NestedExportedSubgraph = Omit<
  ExportedSubgraph,
  'definitions' | 'nodes'
> & {
  definitions?: { subgraphs?: NestedExportedSubgraph[] }
  nodes: ISerialisedNode[]
}

function makeSubgraph(
  id: string,
  nodeTypes: string[] = [],
): NestedExportedSubgraph {
  return {
    id,
    name: id,
    version: 1,
    revision: 0,
    state: { lastNodeId: 0, lastLinkId: 0, lastGroupId: 0, lastRerouteId: 0 },
    nodes: nodeTypes.map((type, i) => ({
      id: i + 1,
      type,
      pos: [0, 0] as [number, number],
      size: [100, 100] as [number, number],
      flags: {},
      order: i,
      mode: 0,
      inputs: [],
      outputs: [],
      properties: {},
    })),
    inputNode: { id: SUBGRAPH_INPUT_ID, bounding: [0, 0, 100, 100] },
    outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [0, 0, 100, 100] },
  }
}

function findSubgraph(
  subgraphs: NestedExportedSubgraph[],
  name: string,
): NestedExportedSubgraph {
  const subgraph = subgraphs.find((candidate) => candidate.name === name)
  if (!subgraph) throw new Error(`Missing subgraph fixture: ${name}`)
  return subgraph
}

describe('normalizeSubgraphDefinitionIds', () => {
  it('normalizes a legacy id at the top level and rewrites its references', () => {
    const legacy = makeSubgraph('legacy-id')
    const parent = makeSubgraph('parent', ['legacy-id'])

    const result = normalizeSubgraphDefinitionIds([legacy, parent])
    const normalizedId = result.subgraphs[0].id

    expect(result.subgraphs).toHaveLength(2)
    expect(isUuidShapedSubgraphId(normalizedId)).toBe(true)
    expect(result.subgraphs[1].nodes[0].type).toBe(normalizedId)
  })

  it('recursively normalizes a subgraph-within-subgraph definition and hoists it to the flat result', () => {
    // Regression for #16012: a nested subgraph definition (embedded in a
    // parent subgraph's own `definitions.subgraphs`, e.g. from an external
    // tool or older export) must be normalized and surfaced, not skipped
    // because normalization only looked at the top-level array.
    const nestedChild = makeSubgraph('legacy-nested-id')
    const parent = makeSubgraph('parent', ['legacy-nested-id'])
    parent.definitions = { subgraphs: [nestedChild] }
    const root = makeSubgraph('root', ['parent'])

    const result = normalizeSubgraphDefinitionIds([parent, root])

    // Both the parent and the previously-nested child are present in the
    // flat result.
    expect(result.subgraphs).toHaveLength(3)
    const normalizedParent = findSubgraph(result.subgraphs, 'parent')
    const normalizedChild = findSubgraph(result.subgraphs, 'legacy-nested-id')

    // The nested child's legacy id was normalized to a fresh UUID.
    expect(isUuidShapedSubgraphId(normalizedChild.id)).toBe(true)
    expect(normalizedChild.id).not.toBe('legacy-nested-id')

    // The parent's node referencing the nested child by its old id now
    // references the normalized UUID.
    expect(normalizedParent.nodes).toHaveLength(1)
    expect(normalizedParent.nodes[0].type).toBe(normalizedChild.id)

    // The now-redundant nested list is cleared: callers read the flat
    // top-level result, not each definition's own nested subgraphs.
    expect(normalizedParent.definitions?.subgraphs).toBeUndefined()
  })

  it('normalizes multiple levels of subgraph-within-subgraph nesting', () => {
    const grandchild = makeSubgraph('legacy-grandchild')
    const child = makeSubgraph('legacy-child', ['legacy-grandchild'])
    child.definitions = { subgraphs: [grandchild] }
    const parent = makeSubgraph('parent', ['legacy-child'])
    parent.definitions = { subgraphs: [child] }

    const result = normalizeSubgraphDefinitionIds([parent])

    expect(result.subgraphs).toHaveLength(3)
    const normalizedChild = findSubgraph(result.subgraphs, 'legacy-child')
    const normalizedGrandchild = findSubgraph(
      result.subgraphs,
      'legacy-grandchild',
    )
    const normalizedParent = findSubgraph(result.subgraphs, 'parent')

    expect(isUuidShapedSubgraphId(normalizedChild.id)).toBe(true)
    expect(isUuidShapedSubgraphId(normalizedGrandchild.id)).toBe(true)
    expect(normalizedParent.nodes).toHaveLength(1)
    expect(normalizedParent.nodes[0].type).toBe(normalizedChild.id)
    expect(normalizedChild.nodes).toHaveLength(1)
    expect(normalizedChild.nodes[0].type).toBe(normalizedGrandchild.id)
  })

  it('handles an explicit empty definitions.subgraphs list without error', () => {
    const parent = makeSubgraph('parent')
    parent.definitions = { subgraphs: [] }

    const result = normalizeSubgraphDefinitionIds([parent])

    expect(result.subgraphs).toHaveLength(1)
    expect(result.subgraphs[0].name).toBe('parent')
  })

  it('preserves every sibling when a definition nests multiple subgraphs', () => {
    const siblingA = makeSubgraph('legacy-sibling-a')
    const siblingB = makeSubgraph('legacy-sibling-b')
    const siblingC = makeSubgraph('legacy-sibling-c')
    const parent = makeSubgraph('parent', [
      'legacy-sibling-a',
      'legacy-sibling-b',
      'legacy-sibling-c',
    ])
    parent.definitions = {
      subgraphs: [siblingA, siblingB, siblingC],
    }

    const result = normalizeSubgraphDefinitionIds([parent])

    // Parent plus all three nested siblings survive flattening.
    expect(result.subgraphs).toHaveLength(4)
    const names = result.subgraphs.map((sg) => sg.name)
    expect(names).toEqual(
      expect.arrayContaining([
        'parent',
        'legacy-sibling-a',
        'legacy-sibling-b',
        'legacy-sibling-c',
      ]),
    )

    // Each sibling got its own normalized id and the parent's three nodes
    // reference all three, not just the first.
    const normalizedParent = findSubgraph(result.subgraphs, 'parent')
    const siblingIds = [
      'legacy-sibling-a',
      'legacy-sibling-b',
      'legacy-sibling-c',
    ].map((name) => findSubgraph(result.subgraphs, name).id)
    expect(new Set(siblingIds).size).toBe(3)
    expect(siblingIds).not.toContain('legacy-sibling-a')
    expect(siblingIds).not.toContain('legacy-sibling-b')
    expect(siblingIds).not.toContain('legacy-sibling-c')
    expect(normalizedParent.nodes.map((node) => node.type)).toEqual(siblingIds)
  })
})

describe('topologicalSortSubgraphs', () => {
  it('returns original order when there are no dependencies', () => {
    const a = makeSubgraph('a')
    const b = makeSubgraph('b')
    const result = topologicalSortSubgraphs([a, b])
    expect(result).toEqual([a, b])
  })

  it('sorts leaf dependencies before their parents', () => {
    const inner = makeSubgraph('inner', ['StringConcat'])
    const outer = makeSubgraph('outer', ['inner'])
    const result = topologicalSortSubgraphs([outer, inner])
    expect(result.map((s) => s.id)).toEqual(['inner', 'outer'])
  })

  it('sorts a parent that nests the same child twice after that child', () => {
    const inner = makeSubgraph('inner')
    const outer = makeSubgraph('outer', ['inner', 'inner'])

    expect(topologicalSortSubgraphs([outer, inner])).toEqual([inner, outer])
  })

  it('sorts acyclic definitions first and keeps a cycle in input order', () => {
    const a = makeSubgraph('a', ['b'])
    const b = makeSubgraph('b', ['a'])
    const inner = makeSubgraph('inner')
    const outer = makeSubgraph('outer', ['inner'])

    expect(topologicalSortSubgraphs([b, outer, a, inner])).toEqual([
      inner,
      outer,
      b,
      a,
    ])
  })

  it('handles diamond dependencies', () => {
    const shared = makeSubgraph('shared')
    const left = makeSubgraph('left', ['shared'])
    const right = makeSubgraph('right', ['shared'])
    const top = makeSubgraph('top', ['left', 'right'])
    const result = topologicalSortSubgraphs([top, left, right, shared])
    const ids = result.map((s) => s.id)
    expect(ids.indexOf('shared')).toBeLessThan(ids.indexOf('left'))
    expect(ids.indexOf('shared')).toBeLessThan(ids.indexOf('right'))
    expect(ids.indexOf('left')).toBeLessThan(ids.indexOf('top'))
    expect(ids.indexOf('right')).toBeLessThan(ids.indexOf('top'))
  })

  it('preserves original order for cyclic definitions', () => {
    const a = makeSubgraph('a', ['b'])
    const b = makeSubgraph('b', ['a'])

    expect(topologicalSortSubgraphs([b, a])).toEqual([b, a])
  })
})

function reroute(
  id: number,
  parentId?: number,
  linkIds: number[] = [],
): SerialisableReroute {
  return { id, parentId, pos: [0, 0], linkIds }
}

function chainedLink(id: number, parentId?: number): SerialisableLLink {
  return {
    id: toLinkId(id),
    origin_id: 1,
    origin_slot: 0,
    target_id: 2,
    target_slot: 0,
    type: 'INT',
    parentId: parentId === undefined ? undefined : toRerouteId(parentId),
  }
}

function freshState(lastRerouteId = 0): LGraphState {
  return {
    lastGroupId: 0,
    lastNodeId: 0,
    lastLinkId: toLinkId(0),
    lastRerouteId: toRerouteId(lastRerouteId),
  }
}

function group(id: number): ISerialisedGroup {
  return { id, title: `group-${id}`, bounding: [0, 0, 100, 100] }
}

describe('deduplicateSubgraphNodeIds', () => {
  it('preserves later node IDs when remapping wraps the sequential counter', () => {
    const first = makeSubgraph('first', ['duplicate', 'retained'])
    const second = makeSubgraph('second', ['retained'])
    second.nodes[0].id = 3
    const state = freshState()
    state.lastNodeId = Number(AGENT_RESERVED_BIT) - 1

    const result = deduplicateSubgraphNodeIds(
      [first, second],
      new Set([1]),
      state,
    )

    expect(
      result.subgraphs.map((subgraph) => subgraph.nodes?.map(({ id }) => id)),
    ).toEqual([[4, 2], [3]])
  })

  it('patches floating link endpoints when remapping a node', () => {
    const subgraph = makeSubgraph('sg', ['dummy'])
    subgraph.floatingLinks = [chainedLink(1)]
    const state = freshState()

    const result = deduplicateSubgraphNodeIds([subgraph], new Set([1]), state)

    const normalizedSubgraph = result.subgraphs[0]
    assert.exists(normalizedSubgraph)
    assert.exists(normalizedSubgraph.nodes)
    const remappedNode = normalizedSubgraph.nodes[0]
    assert.exists(remappedNode)
    const remappedNodeId = remappedNode.id
    expect(normalizedSubgraph.floatingLinks?.[0].origin_id).toBe(remappedNodeId)
  })
})

describe('deduplicateSubgraphLinkIds', () => {
  it('patches every reference to a remapped regular link', () => {
    const subgraph = makeSubgraph('sg', ['dummy'])
    const node = subgraph.nodes[0]
    node.inputs = [{ name: 'in', type: 'INT', link: 1 }]
    node.outputs = [{ name: 'out', type: 'INT', links: [1] }]
    subgraph.links = [chainedLink(1)]
    subgraph.inputs = [{ id: 'input', name: 'in', type: 'INT', linkIds: [1] }]
    subgraph.outputs = [
      { id: 'output', name: 'out', type: 'INT', linkIds: [1] },
    ]
    subgraph.reroutes = [reroute(1, undefined, [1])]
    subgraph.extra = {
      linkExtensions: [{ id: toLinkId(1), parentId: toRerouteId(1) }],
    }
    const state = freshState()

    deduplicateSubgraphLinkIds([subgraph], new Set([1]), state)

    const remappedLinkId = subgraph.links[0].id
    expect(remappedLinkId).not.toBe(1)
    expect(node.inputs[0].link).toBe(remappedLinkId)
    expect(node.outputs[0].links).toEqual([remappedLinkId])
    expect(subgraph.inputs[0].linkIds).toEqual([remappedLinkId])
    expect(subgraph.outputs[0].linkIds).toEqual([remappedLinkId])
    expect(subgraph.reroutes[0].linkIds).toEqual([remappedLinkId])
    expect(subgraph.extra.linkExtensions?.[0].id).toBe(remappedLinkId)
  })

  it('keeps already unique regular and floating links unchanged', () => {
    const subgraph = makeSubgraph('sg')
    subgraph.links = [chainedLink(1)]
    subgraph.floatingLinks = [chainedLink(2)]
    deduplicateSubgraphLinkIds([subgraph], new Set(), freshState())

    expect(subgraph.links.map((link) => link.id)).toEqual([toLinkId(1)])
    expect(subgraph.floatingLinks.map((link) => link.id)).toEqual([toLinkId(2)])
  })
})

describe('normalizeSubgraphDefinitions', () => {
  it('normalizes tuple links before deduplication and keeps object link metadata', () => {
    const subgraph = makeSubgraph('sg')
    const objectLink = {
      id: 5,
      origin_id: SUBGRAPH_INPUT_ID,
      origin_slot: 0,
      target_id: 12,
      target_slot: 1,
      type: 'IMAGE',
      parentId: 4,
      hidden: true,
      label: 'Image',
    }
    subgraph.reroutes = [reroute(4, undefined, [3])]
    const saved = {
      ...subgraph,
      links: [
        [1, SUBGRAPH_INPUT_ID, 0, 10, 0, 'IMAGE'],
        [2, SUBGRAPH_INPUT_ID, 0, 11, 0, 'IMAGE'],
        objectLink,
      ],
    }

    const [normalized] = normalizeSubgraphDefinitions(
      [saved as ExportedSubgraph],
      {
        nodeIds: new Set(),
        groupIds: new Set(),
        linkIds: new Set([2]),
        rerouteIds: new Set(),
      },
      freshState(),
    ).subgraphs

    expect(normalized.links).toEqual([
      {
        id: 1,
        origin_id: SUBGRAPH_INPUT_ID,
        origin_slot: 0,
        target_id: 10,
        target_slot: 0,
        type: 'IMAGE',
      },
      {
        id: expect.any(Number),
        origin_id: SUBGRAPH_INPUT_ID,
        origin_slot: 0,
        target_id: 11,
        target_slot: 0,
        type: 'IMAGE',
      },
      objectLink,
    ])
    expect(normalized.links?.[1].id).not.toBe(2)
    expect(saved.links[1]).toEqual([2, SUBGRAPH_INPUT_ID, 0, 11, 0, 'IMAGE'])
  })

  it('maps repeated legacy definition IDs and their references to one UUID', () => {
    const first = makeSubgraph('legacy-id')
    first.name = 'first'
    const duplicate = makeSubgraph('legacy-id')
    duplicate.name = 'duplicate'
    const parent = makeSubgraph('parent', ['legacy-id'])
    const rootNode = makeSubgraph('root', ['legacy-id']).nodes[0]

    const result = normalizeSubgraphDefinitions(
      [first, duplicate, parent],
      {
        nodeIds: new Set(),
        groupIds: new Set(),
        linkIds: new Set(),
        rerouteIds: new Set(),
      },
      freshState(),
      [rootNode],
    )
    const normalizedLegacyId = result.subgraphs[0].id

    expect(result.subgraphs).toHaveLength(2)
    expect(result.subgraphs[0].name).toBe('first')
    expect(isUuidShapedSubgraphId(normalizedLegacyId)).toBe(true)
    assert.exists(result.subgraphs[1].nodes)
    assert.exists(result.rootNodes)
    expect(result.subgraphs[1].nodes[0].type).toBe(normalizedLegacyId)
    expect(result.rootNodes[0].type).toBe(normalizedLegacyId)
  })

  it('keeps the first same-owner link across regular and floating links', () => {
    const subgraph = makeSubgraph('sg')
    subgraph.links = [chainedLink(1)]
    subgraph.floatingLinks = [chainedLink(1)]
    subgraph.inputs = [{ id: 'input', name: 'in', type: 'INT', linkIds: [1] }]

    const result = normalizeSubgraphDefinitions(
      [subgraph],
      {
        nodeIds: new Set(),
        groupIds: new Set(),
        linkIds: new Set(),
        rerouteIds: new Set(),
      },
      freshState(),
    ).subgraphs[0]

    expect(result.links).toHaveLength(1)
    expect(result.floatingLinks).toHaveLength(0)
    assert.exists(result.links)
    assert.exists(result.inputs)
    expect(result.links[0].id).toBe(toLinkId(1))
    expect(result.inputs[0].linkIds).toEqual([toLinkId(1)])
    expect(subgraph.floatingLinks).toHaveLength(1)
  })

  it('allocates beyond the former fixed limit', () => {
    const subgraph = makeSubgraph('sg', ['dummy'])
    const state = freshState()
    state.lastNodeId = 100_000_000

    const result = normalizeSubgraphDefinitions(
      [subgraph],
      {
        nodeIds: new Set([toNodeId(1)]),
        groupIds: new Set(),
        linkIds: new Set(),
        rerouteIds: new Set(),
      },
      state,
    )

    assert.exists(result.subgraphs[0].nodes)
    expect(result.subgraphs[0].nodes[0].id).toBe(100_000_001)
    expect(state.lastNodeId).toBe(100_000_001)
  })

  it('wraps colliding IDs at the safe-integer boundary', () => {
    const subgraph = makeSubgraph('sg', ['dummy'])
    subgraph.links = [chainedLink(1)]
    const state = freshState()
    state.lastLinkId = toLinkId(Number.MAX_SAFE_INTEGER)

    const result = normalizeSubgraphDefinitions(
      [subgraph],
      {
        nodeIds: new Set(),
        groupIds: new Set(),
        linkIds: new Set([1]),
        rerouteIds: new Set(),
      },
      state,
    )

    assert.exists(result.subgraphs[0].links)
    expect(result.subgraphs[0].links[0].id).toBe(toLinkId(2))
    expect(state.lastLinkId).toBe(toLinkId(2))

    const next = normalizeSubgraphDefinitions(
      [{ ...makeSubgraph('next'), links: [chainedLink(1)] }],
      {
        nodeIds: new Set(),
        groupIds: new Set(),
        linkIds: new Set([1, 2]),
        rerouteIds: new Set(),
      },
      state,
    )
    assert.exists(next.subgraphs[0].links)
    expect(next.subgraphs[0].links[0].id).toBe(toLinkId(3))
    expect(state.lastLinkId).toBe(toLinkId(3))
  })

  it('updates every root-level reference to a remapped interior node', () => {
    const subgraph = makeSubgraph('sg', ['dummy'])
    const rootNode = makeSubgraph('root', ['sg']).nodes[0]
    rootNode.properties = {
      proxyWidgets: [['1', 'seed']],
      previewExposures: [{ sourceNodeId: '1' }],
    }

    const result = normalizeSubgraphDefinitions(
      [subgraph],
      {
        nodeIds: new Set([toNodeId(1)]),
        groupIds: new Set(),
        linkIds: new Set(),
        rerouteIds: new Set(),
      },
      freshState(),
      [rootNode],
    )
    assert.exists(result.subgraphs[0].nodes)
    assert.exists(result.rootNodes)
    const remappedId = result.subgraphs[0].nodes[0].id

    expect(result.rootNodes[0].properties).toEqual({
      proxyWidgets: [[String(remappedId), 'seed']],
      previewExposures: [{ sourceNodeId: String(remappedId) }],
    })
  })
})

describe('deduplicateSubgraphGroupIds', () => {
  it('remaps ids that collide with root groups', () => {
    const subgraph = makeSubgraph('sg')
    subgraph.groups = [group(1)]
    const state = freshState()

    deduplicateSubgraphGroupIds([subgraph], new Set([1]), state)

    expect(subgraph.groups[0].id).not.toBe(1)
    expect(state.lastGroupId).toBe(subgraph.groups[0].id)
  })

  it('keeps sibling subgraph group ids unique', () => {
    const first = makeSubgraph('first')
    first.groups = [group(1)]
    const second = makeSubgraph('second')
    second.groups = [group(1)]
    const state = freshState()

    deduplicateSubgraphGroupIds([first, second], new Set(), state)

    expect(first.groups[0].id).toBe(1)
    expect(second.groups[0].id).not.toBe(1)
  })

  it('skips ids already reserved by later groups', () => {
    const subgraph = makeSubgraph('sg')
    subgraph.groups = [group(1)]
    const state = freshState()

    deduplicateSubgraphGroupIds([subgraph], new Set([1, 2]), state)

    expect([1, 2]).not.toContain(subgraph.groups[0].id)
    expect(state.lastGroupId).toBe(subgraph.groups[0].id)
  })
})
describe('deduplicateSubgraphRerouteIds', () => {
  it('remaps colliding reroute ids and patches parentId references', () => {
    const subgraph = makeSubgraph('sg')
    subgraph.reroutes = [reroute(1, undefined, [1]), reroute(2, 1, [1])]
    subgraph.links = [chainedLink(1, 2)]
    const state = freshState(1)

    deduplicateSubgraphRerouteIds([subgraph], new Set([1]), state)

    const [first, second] = subgraph.reroutes
    expect(first.id).not.toBe(1)
    expect(second.parentId).toBe(first.id)
    expect(subgraph.links[0].parentId).toBe(second.id)
    expect(Number(state.lastRerouteId)).toBeGreaterThanOrEqual(first.id)
  })

  it('remaps chained collisions created by the remap itself', () => {
    const subgraph = makeSubgraph('sg')
    subgraph.reroutes = [reroute(1), reroute(2, 1)]
    subgraph.links = [chainedLink(1, 2)]
    const state = freshState(1)

    deduplicateSubgraphRerouteIds([subgraph], new Set([1, 2]), state)

    const ids = subgraph.reroutes.map((r) => r.id)
    expect(new Set(ids).size).toBe(2)
    expect(ids).not.toContain(1)
    expect(ids).not.toContain(2)
    expect(subgraph.reroutes[1].parentId).toBe(subgraph.reroutes[0].id)
    expect(subgraph.links[0].parentId).toBe(subgraph.reroutes[1].id)
  })

  it('keeps sibling subgraphs from colliding with each other', () => {
    const first = makeSubgraph('first')
    first.reroutes = [reroute(1)]
    const second = makeSubgraph('second')
    second.reroutes = [reroute(1)]
    const state = freshState(0)

    deduplicateSubgraphRerouteIds([first, second], new Set(), state)

    expect(first.reroutes[0].id).toBe(1)
    expect(second.reroutes[0].id).not.toBe(1)
  })

  it('patches floating link parentId references', () => {
    const subgraph = makeSubgraph('sg')
    subgraph.reroutes = [reroute(1)]
    subgraph.floatingLinks = [chainedLink(1, 1)]
    const state = freshState(1)

    deduplicateSubgraphRerouteIds([subgraph], new Set([1]), state)

    expect(subgraph.floatingLinks[0].parentId).toBe(subgraph.reroutes[0].id)
  })

  it('reserves non-colliding ids and advances the shared counter', () => {
    const subgraph = makeSubgraph('sg')
    subgraph.reroutes = [reroute(7)]
    const state = freshState(0)

    deduplicateSubgraphRerouteIds([subgraph], new Set(), state)

    expect(subgraph.reroutes[0].id).toBe(7)
    expect(Number(state.lastRerouteId)).toBe(7)
  })
})
