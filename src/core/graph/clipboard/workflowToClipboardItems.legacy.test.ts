import type {
  ExportedSubgraph,
  ISerialisedGraph,
} from '@comfyorg/graph-model/serialisation'
import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'

import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { createUuidv4 } from '@/utils/uuid'

import { normalizeLegacyGroupIds } from './legacyClipboardNulls'
import { workflowToClipboardItems } from './workflowToClipboardItems'

describe('workflowToClipboardItems with legacy saved workflows', () => {
  it('accepts legacy null slot_index and null optional node fields', () => {
    const legacyNode = (id: number) => ({
      id,
      type: 'Test',
      pos: [0, 0],
      size: [140, 80],
      flags: {},
      order: 0,
      mode: 0,
      properties: {},
      widgets_values: null,
      color: null,
      inputs: [{ name: 'model', type: 'MODEL', link: null, slot_index: null }],
      outputs: [
        { name: 'MODEL', type: 'MODEL', links: null, slot_index: null },
        { name: 'CLIP', type: 'CLIP', links: [], slot_index: 1 },
      ],
    })
    const child = fromAny<ExportedSubgraph, unknown>({
      id: createUuidv4(),
      revision: 0,
      version: 1,
      state: {
        lastGroupId: 0,
        lastNodeId: 0,
        lastLinkId: 0,
        lastRerouteId: 0,
      },
      name: 'Legacy subgraph',
      inputNode: { id: SUBGRAPH_INPUT_ID, bounding: [0, 0, 75, 100] },
      outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [0, 0, 75, 100] },
      groups: [],
      nodes: [legacyNode(3)],
      inputs: [
        {
          id: createUuidv4(),
          name: 'model',
          type: 'MODEL',
          slot_index: null,
        },
      ],
    })
    const workflow = fromAny<ISerialisedGraph, unknown>({
      id: createUuidv4(),
      version: 0.4,
      nodes: [legacyNode(1), legacyNode(2)],
      groups: [],
      links: [],
      definitions: { subgraphs: [child] },
    })
    const before = structuredClone(workflow)

    const items = workflowToClipboardItems(workflow)

    const node = items.nodes?.[0]
    expect(node?.outputs?.map((output) => output.slot_index)).toEqual([
      undefined,
      1,
    ])
    expect(node?.inputs?.[0]).not.toHaveProperty('slot_index')
    expect(node).not.toHaveProperty('color')
    expect(items.subgraphs?.[0]?.nodes?.[0]?.outputs?.[0]).not.toHaveProperty(
      'slot_index',
    )
    expect(items.subgraphs?.[0]?.inputs?.[0]).not.toHaveProperty('slot_index')
    expect(workflow).toEqual(before)
  })

  it('drops legacy links with null id or slots and defaults a null type', () => {
    const node = (id: number) => ({
      id,
      type: 'Test',
      pos: [0, 0],
      size: [140, 80],
      flags: {},
      order: 0,
      mode: 0,
      properties: {},
    })
    const workflow = fromAny<ISerialisedGraph, unknown>({
      id: createUuidv4(),
      version: 0.4,
      nodes: [node(1), node(2)],
      groups: [],
      links: [
        [null, 1, null, 2, null, null],
        [3, null, 0, 2, 0, 'MODEL'],
        [4, 1, null, 2, 0, 'MODEL'],
        [5, 1, 0, null, 0, 'MODEL'],
        [6, 1, 0, 2, null, 'MODEL'],
        [7, 1, 0, 2, 0, null],
        [8, 1, 0, 2, 1, 'MODEL'],
      ],
    })

    const items = workflowToClipboardItems(workflow)

    expect(items.links?.map(({ id, type }) => [id, type])).toEqual([
      [7, '*'],
      [8, 'MODEL'],
    ])
  })

  it('accepts legacy string group ids in the root graph and subgraphs', () => {
    const child = fromAny<ExportedSubgraph, unknown>({
      id: createUuidv4(),
      revision: 0,
      version: 1,
      state: {
        lastGroupId: 0,
        lastNodeId: 0,
        lastLinkId: 0,
        lastRerouteId: 0,
      },
      name: 'Legacy subgraph',
      inputNode: { id: SUBGRAPH_INPUT_ID, bounding: [0, 0, 75, 100] },
      outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [0, 0, 75, 100] },
      groups: [
        legacyGroup('4'),
        legacyGroup('group-a'),
        legacyGroup('group-b'),
        legacyGroup(7),
        legacyGroup('7'),
        legacyGroup(undefined),
      ],
      nodes: [],
    })
    const workflow = fromAny<ISerialisedGraph, unknown>({
      id: createUuidv4(),
      version: 0.4,
      nodes: [],
      groups: [legacyGroup('2'), legacyGroup('b')],
      links: [],
      definitions: { subgraphs: [child] },
    })

    const items = workflowToClipboardItems(workflow)

    expect(items.groups?.map(({ id }) => id)).toEqual([2, 1])
    expect(items.subgraphs?.[0]?.groups?.map(({ id }) => id)).toEqual([
      4, 1, 2, 7, 3, 5,
    ])

    const [created] = new LGraph().createSubgraphs(items.subgraphs ?? [])
    expect(created.groups).toHaveLength(6)
  })

  it('allocates the lowest unused group ids next to a max safe integer id', () => {
    const groups = [
      legacyGroup(Number.MAX_SAFE_INTEGER),
      legacyGroup('a'),
      legacyGroup('b'),
    ]

    normalizeLegacyGroupIds(groups)

    expect(groups.map(({ id }) => id)).toEqual([Number.MAX_SAFE_INTEGER, 1, 2])
  })
})

function legacyGroup(id: unknown) {
  return { id, title: 'Group', bounding: [0, 0, 100, 100] }
}
